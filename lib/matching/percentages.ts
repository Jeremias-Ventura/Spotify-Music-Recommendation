import type { PoolEntry } from "./rank";
import type { Features } from "./traits";
import { soundKey, type RawTags } from "./tags";
import { plain } from "./text";
import type { Option, SongTraits } from "../types";

/**
 * How well each filter describes the song, from 1 to 99. Energy, moods and sounds come from
 * what was measured. Genres can't be measured, so theirs says how sure the sources are.
 */
export type SongFacts = {
  name?: string;
  features?: Features;
  sung?: boolean;
  tags?: RawTags;
  /** The genres Spotify lists for the artist. */
  listed?: string[];
};

const percent = (share: number) => Math.min(99, Math.max(1, Math.round(share * 100)));
const known = (n?: number): n is number => typeof n === "number" && n >= 0 && n <= 1;
/** 1 at no distance, falling off smoothly. */
const near = (distance: number, spread: number) => Math.exp(-0.5 * (distance / spread) ** 2);

/** The middle of each level, set so that neighbours meet exactly where ./traits divides them. */
const LEVELS: Record<string, [from: number, to: number]> = { mellow: [0, 0.2], moderate: [0.5, 0.5], energetic: [0.8, 0.8], intense: [0.9, 1] };

/** Where moods sit by how positive and how energetic music is, a common way to map feelings. Others can't be placed this way. */
const MOODS: Record<string, [valence: number, energy: number]> = {
  tense: [0.15, 0.8], angry: [0.2, 0.95], aggressive: [0.3, 0.95], dark: [0.12, 0.55],
  melancholic: [0.2, 0.3], sad: [0.12, 0.25], somber: [0.12, 0.2],
  chill: [0.6, 0.35], relaxing: [0.6, 0.2], calm: [0.55, 0.15], peaceful: [0.6, 0.12], serene: [0.65, 0.12],
  uplifting: [0.8, 0.8], euphoric: [0.85, 0.92], bright: [0.88, 0.62], happy: [0.9, 0.65], joyful: [0.9, 0.7],
};
const MOOD_SPREAD = 0.27;
/** Listeners tagged the song with it. */
const TAGGED = 0.88;

const RAP = /\b(?:rap|hip hop|trap|drill|grime)\b/;
/** Rapping measures far lower than talking does. */
const RAP_SPEECH = 0.4;
const LIKELY_RAP = 0.72;

/** How sure each source makes us, at least and at most. More votes move it up. */
const SOURCES = [["recording", 0.75, 0.95], ["release_group", 0.55, 0.72], ["artist", 0.42, 0.52]] as const;
const LISTED = 0.48;
/** Close artists playing it too adds up to this much, or is all there is for related genres. */
const SUPPORT = 0.15;
const RELATED = 0.65;
const CLOSEST = 14;

function measured({ id }: Option, { features = {}, sung, listed = [], tags }: SongFacts, genres: Option[]): number | undefined {
  const { energy, valence, acousticness, instrumentalness, danceability, speechiness } = features;
  if (LEVELS[id]) {
    if (!known(energy)) return undefined;
    const [from, to] = LEVELS[id];
    return near(Math.max(from - energy, energy - to, 0), 0.18);
  }
  if (MOODS[id]) {
    if (!known(energy) || !known(valence)) return undefined;
    return near(Math.hypot(valence - MOODS[id][0], energy - MOODS[id][1]), MOOD_SPREAD);
  }
  switch (id) {
    case "acoustic": return known(acousticness) ? acousticness : undefined;
    case "produced": return known(acousticness) ? 1 - acousticness : undefined;
    case "danceable": return known(danceability) ? danceability : undefined;
    case "instrumental": return sung ? 0.03 : sung === false ? 0.97 : known(instrumentalness) ? instrumentalness : undefined;
    case "with vocals": return sung ? 0.97 : sung === false ? 0.03 : known(instrumentalness) ? 1 - instrumentalness : undefined;
    case "rap leaning": {
      const names = [...listed, ...genres.filter((g) => g.evidence !== "related").map((g) => g.label), ...(tags?.recording ?? []).map((t) => t.tag)];
      const likely = names.some((name) => RAP.test(plain(name).replace(/-/g, " "))) ? LIKELY_RAP : 0;
      return known(speechiness) || likely ? Math.max(likely, (speechiness ?? 0) / RAP_SPEECH) : undefined;
    }
  }
}

/** The closest artists with known genres, best match first. */
function closestArtists(pool: PoolEntry[], self = "") {
  const artists = new Map<string, { fit: number; genres: Set<string> }>();
  for (const { artist, fit = 0.5, traits } of pool) {
    if (!traits.options.genre.length || plain(artist) === plain(self)) continue;
    const known = artists.get(plain(artist)) ?? { fit: 0, genres: new Set<string>() };
    known.fit = Math.max(known.fit, fit);
    traits.options.genre.forEach((g) => known.genres.add(soundKey(g.label)));
    artists.set(plain(artist), known);
  }
  return [...artists.values()].sort((a, b) => b.fit - a.fit).slice(0, CLOSEST);
}

export function matchTraits(traits: SongTraits, facts: SongFacts, pool: PoolEntry[]): SongTraits {
  const closest = closestArtists(pool, facts.name);
  const all = closest.reduce((sum, a) => sum + a.fit, 0);
  const support = (key: string) => (all ? closest.reduce((sum, a) => sum + (a.genres.has(key) ? a.fit : 0), 0) / all : 0);
  const listed = new Set((facts.listed ?? []).map(soundKey));

  function sureness({ label, evidence }: Option): number {
    const key = soundKey(label);
    if (evidence === "related") return RELATED * support(key);
    let sure = listed.has(key) || evidence === "artist" ? LISTED : evidence === "album" ? 0.55 : evidence === "recording" ? 0.75 : 0;
    for (const [level, least, most] of SOURCES) {
      const genres = (facts.tags?.[level] ?? []).filter((t) => t.genre_mbid && t.count > 0);
      const found = genres.find((t) => soundKey(t.tag) === key);
      if (found) sure = Math.max(sure, least + (most - least) * (found.count / Math.max(...genres.map((t) => t.count))));
    }
    return Math.min(0.97, sure + SUPPORT * support(key) * (sure < 0.75 ? 1 : 0.2));
  }

  const { genre } = traits.options;
  const number = (option: Option): Option => {
    const share = measured(option, facts, genre);
    const tagged = option.evidence === "recording" ? TAGGED : undefined;
    const best = tagged === undefined ? share : Math.max(tagged, share ?? 0);
    return best === undefined ? option : { ...option, match: percent(best) };
  };
  const best = (options: Option[]) => [...options].sort((a, b) => (b.match ?? 0) - (a.match ?? 0));
  return {
    ...traits,
    options: {
      genre: best(genre.map((option) => ({ ...option, match: percent(sureness(option)) }))),
      vibe: best(traits.options.vibe.map(number)),
      // A scale reads best in order.
      energy: traits.options.energy.map(number),
      sound: best(traits.options.sound.map(number)),
    },
  };
}
