import { categories, emptyFilters, hasFilters, type Option, type SongTraits } from "../types";
import { plain } from "./text";
import { soundKey, type RawTags } from "./tags";

export type Features = Partial<Record<
  "energy" | "valence" | "acousticness" | "instrumentalness" | "danceability" | "speechiness" | "tempo", number
>>;
export type Evidence = { tags?: RawTags; features?: Features; compilation?: boolean; artistMbid?: string;
  /** The genres Spotify lists for the artist. */
  listed?: string[];
  /** Whether it has words, when lyrics say so. They are more reliable than a measurement. */
  sung?: boolean };

const broadGenres = new Set(["pop", "rock", "indie", "electronic", "hip hop", "rap", "latin", "r&b", "soul"]);
const moods = [
  "Dark", "Bright", "Melancholic", "Uplifting", "Dreamy", "Nostalgic", "Tense", "Playful", "Serene",
  "Atmospheric", "Mysterious", "Bittersweet", "Introspective", "Euphoric", "Romantic", "Intimate",
  "Sensual", "Aggressive", "Rebellious", "Chill", "Relaxing", "Happy", "Sad", "Hopeful", "Peaceful",
  "Angry", "Eerie", "Somber", "Moody", "Warm", "Ethereal", "Hypnotic", "Haunting", "Calm", "Joyful",
];
const normalize = (v: string) => plain(v).trim().replace(/[\s-]+/g, " ");
const moodTags = new Map(moods.map(label => [normalize(label), label]));
for (const [tag, label] of Object.entries({
  melancholy: "Melancholic", nostalgia: "Nostalgic", sombre: "Somber", euphoria: "Euphoric",
  "laid back": "Chill", "chill out": "Chill", introspection: "Introspective", romance: "Romantic",
})) moodTags.set(tag, label);

function valid(n: number | undefined): n is number {
  return typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1;
}

/** True of most songs, so they are offered but never suggested, and on their own they say nothing. */
const COMMON = new Set(["produced", "with vocals"]);
export const saysSomething = (options: SongTraits["options"]) => categories.some(c => options[c].some(o => !COMMON.has(o.id)));

export function mapTraits({ tags = {}, features = {}, compilation, artistMbid, listed = [], sung }: Evidence): SongTraits {
  const options: SongTraits["options"] = { genre: [], vibe: [], energy: [], sound: [] };
  const add = (list: Option[], label: string, evidence: Option["evidence"], id = normalize(label)) => {
    if (!list.some(o => o.id === id)) list.push({ id, label, evidence });
  };
  const sorted = (level: keyof RawTags) => (tags[level] ?? [])
    .filter(t => t.count > 0 && t.tag?.trim())
    .sort((a, b) => b.count - a.count ||
      Number(broadGenres.has(normalize(a.tag))) - Number(broadGenres.has(normalize(b.tag))) ||
      a.tag.localeCompare(b.tag));

  for (const [level, scope] of [["recording","recording"], ["release_group","album"], ["artist","artist"]] as const) {
    if (level === "release_group" && compilation) continue;
    if (level === "artist" && options.genre.length) break;
    for (const tag of sorted(level)) {
      if (level === "artist" && tag.artist_mbid && tag.artist_mbid !== artistMbid) continue;
      if (tag.genre_mbid) add(options.genre, tag.tag, scope, tag.genre_mbid);
    }
  }
  for (const name of listed) {
    if (!options.genre.some(o => soundKey(o.label) === soundKey(name))) add(options.genre, name, "artist");
  }
  const descriptors = new Set<string>();
  for (const t of sorted("recording")) {
    if (t.genre_mbid) continue;
    const key = normalize(t.tag);
    descriptors.add(key);
    const label = moodTags.get(key);
    if (label) add(options.vibe, label, "recording");
  }
  const { energy, valence, acousticness, instrumentalness, danceability, speechiness } = features;
  const heavy = options.vibe.some(o => ["dark","melancholic","sad"].includes(o.id));
  if (valid(valence) && valence >= .75 && !heavy) add(options.vibe, "Bright", "feature");
  // How positive and how energetic a song is only say something about its mood together.
  if (valid(valence) && valid(energy) && !heavy) {
    const mood = valence >= .6 && energy >= .6 ? "Uplifting" : valence >= .4 && energy < .5 ? "Chill"
      : valence < .4 && energy < .5 ? "Melancholic" : valence < .35 && energy >= .6 ? "Tense" : null;
    if (mood) add(options.vibe, mood, "feature");
  }
  if (valid(energy)) {
    add(options.energy, energy < .35 ? "Mellow" : energy < .65 ? "Moderate" : energy < .85 ? "Energetic" : "Intense", "feature");
  }
  const acoustic = descriptors.has("acoustic");
  if (acoustic || (valid(acousticness) && acousticness >= .75)) add(options.sound, "Acoustic", acoustic ? "recording" : "feature");
  const instrumental = sung === false || (!sung && (descriptors.has("instrumental") || (valid(instrumentalness) && instrumentalness >= .8)));
  const vocal = descriptors.has("vocal led");
  const rap = descriptors.has("rapped vocals");
  if (instrumental && !vocal && !rap) add(options.sound, "Instrumental", descriptors.has("instrumental") ? "recording" : "feature");
  if (!instrumental && vocal) add(options.sound, "Vocal-led", "recording");
  const wordy = valid(speechiness) && speechiness >= .33;
  if (!instrumental && (rap || wordy)) add(options.sound, "Rap-leaning", rap ? "recording" : "feature");
  if (valid(danceability) && danceability >= .7) add(options.sound, "Danceable", "feature");
  if (!acoustic && valid(acousticness) && acousticness <= .2) add(options.sound, "Produced", "feature");
  if (!instrumental && (sung || (valid(instrumentalness) && instrumentalness <= .1))) add(options.sound, "With vocals", "feature");

  const suggested = emptyFilters();
  let count = 0;
  for (const c of categories) {
    // "Pop" fits so many songs that suggesting it would bring back generic hits.
    const specific = c === "genre" && options[c].some(o => o.evidence === "recording")
      ? options[c].filter(o => !broadGenres.has(normalize(o.label))) : [];
    const telling = specific.find(o => o.evidence === "recording") ?? specific[0];
    const pick = telling ?? options[c].find(o => o.evidence === "recording" || (o.evidence === "feature" && c !== "vibe" && !COMMON.has(o.id)));
    if (pick && count < 2) {
      suggested[c].push(pick.id);
      count++;
    }
  }
  const any = saysSomething(options);
  return { options, suggested, status: !any ? "no_data" : hasFilters(suggested) ? "ok" : "limited" };
}
