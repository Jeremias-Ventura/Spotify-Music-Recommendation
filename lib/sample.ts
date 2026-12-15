import { AppError } from "./errors";
import type { Album, AlbumDiscovery, Discovery, Filters, Result, Song, SoundChoice, Traits } from "./types";

/**
 * Made-up responses for building the interface (USE_SAMPLE_DATA=true).
 * Each sample song or album leads to a different state.
 */

const link = (title: string, artist: string) =>
  `https://open.spotify.com/search/${encodeURIComponent(`${title} ${artist}`)}`;

const song = (id: string, title: string, note: string): Song => ({
  id,
  title,
  artist: note,
  album: "Sample album",
  cover: null,
  year: 2018,
  spotifyUrl: link(title, note),
});

const SONGS: Song[] = [
  song("sample-ok", "Good match", "Plenty of results"),
  song("sample-close", "Mostly close", "Few strong results"),
  song("sample-gem", "Hidden gem", "Little known, so no sound is suggested"),
  song("sample-no-sounds", "No sounds", "Found, but nothing to choose from"),
  song("sample-no-data", "No data", "Nothing known about it"),
  song("sample-busy", "Service busy", "Fails when you discover"),
  song("sample-quota", "Limit reached", "Fails when you discover"),
];

const MUSIC: [title: string, artist: string, album: string, year: number][] = [
  ["Space Song", "Beach House", "Depression Cherry", 2015],
  ["Apocalypse", "Cigarettes After Sex", "Cigarettes After Sex", 2017],
  ["Dreams Tonite", "Alvvays", "Antisocialites", 2017],
  ["Jealous", "Eyedress", "Let's Skip to the Wedding", 2020],
  ["Lovers Rock", "TV Girl", "French Exit", 2014],
  ["Chamber of Reflection", "Mac DeMarco", "Salad Days", 2014],
  ["Dark Red", "Steve Lacy", "Steve Lacy's Demo", 2017],
  ["Only in My Dreams", "The Marías", "Superclean Vol. II", 2018],
  ["Bags", "Clairo", "Immunity", 2019],
  ["Eleven Weeks", "Vansire", "The Modern Western World", 2018],
  ["Mrs Magic", "Strawberry Guy", "Taking My Time to Be", 2019],
  ["I Can't Handle Change", "ROAR", "I Can't Handle Change", 2010],
];

const SOUNDS: SoundChoice[] = [
  { name: "dream pop", like: ["Beach House", "Cigarettes After Sex"] },
  { name: "bedroom pop", like: ["Clairo", "The Marías"] },
  { name: "shoegaze", like: ["Slowdive", "Alvvays"] },
  { name: "neo-psychedelia", like: ["Crumb"] },
  { name: "indie pop", like: ["TV Girl", "Mac DeMarco"] },
  { name: "electronic", like: [] },
];
const SUGGESTED = ["dream pop", "bedroom pop"];

/** Places in the results held for the original artist. */
const SAME_ARTIST = [2, 7];
const NEARBY: SoundChoice[] = [
  { name: "latin indie", like: ["Daniela Spalla", "Daniel, Me Estás Matando"] },
  { name: "latin r&b", like: ["LATIN MAFIA", "Nsqk"] },
  { name: "reggaeton", like: ["Feid", "Rels B"] },
  { name: "latin", like: ["Natalia Lafourcade", "Kenia Os"] },
];

function find(id: string): Song {
  const match = SONGS.find((s) => s.id === id);
  if (!match) throw new AppError("bad_request", "That is not a sample song.");
  return match;
}

/** Any text returns every sample song, except "nothing", which returns none. */
export function sampleSearch(query: string): Song[] {
  return query.trim().toLowerCase() === "nothing" ? [] : SONGS;
}

export function sampleTraits(id: string): Traits {
  const { year } = find(id);
  if (id === "sample-no-data") return { status: "no_data", sounds: [], suggested: [], year: null };
  if (id === "sample-no-sounds") return { status: "limited", sounds: [], suggested: [], year };
  if (id === "sample-gem") return { status: "limited", sounds: NEARBY, suggested: [], year };
  return { status: "ok", sounds: SOUNDS, suggested: SUGGESTED, year };
}

export function sampleDiscover(id: string, filters: Filters): Discovery {
  const original = find(id);
  if (id === "sample-no-data") return { status: "no_data", results: [] };
  if (id === "sample-busy") {
    throw new AppError("busy", "The music data service is busy. Try again in a moment.");
  }
  if (id === "sample-quota") {
    throw new AppError("quota_exceeded", "Spotify's request limit has been reached. Try again later.");
  }

  const strongCount = { "sample-close": 2, "sample-no-sounds": 0, "sample-gem": 0 }[id] ?? 9;
  const shared = filters.sounds[0] ?? "dream pop";
  const results = MUSIC.map(([theirTitle, theirArtist, album, year], i): Result => {
    const same = SAME_ARTIST.includes(i);
    const title = same ? `Another song ${SAME_ARTIST.indexOf(i) + 1}` : theirTitle;
    const artist = same ? original.artist : theirArtist;
    const strong = i < strongCount;
    const gem = id === "sample-gem";
    const reasons = strong ? [`Shares ${shared}`] : gem && filters.sounds[0] ? [`Matches ${shared}`] : [];
    if (strong && filters.era === "same") reasons.push("Same era");
    if (strong && filters.reach === "deeper") reasons.push("Deeper cut");
    reasons.push(same ? "Same artist" : gem ? "From a similar artist" : "Played by the same listeners");
    return {
      id: `sample-result-${i + 1}`,
      title,
      artist,
      album,
      cover: null,
      year,
      spotifyUrl: link(title, artist),
      match: strong ? "strong" : "close",
      reasons,
    };
  });
  return { status: strongCount < 5 ? "limited" : "ok", results };
}

const SONG_COUNTS = [9, 10, 14, 11, 12, 8];

/** The sample songs again, as albums. Each one leads to the same state. */
export function sampleAlbumSearch(query: string): Album[] {
  return sampleSearch(query).map(({ album: _album, ...rest }, i) => ({ ...rest, songCount: SONG_COUNTS[i % SONG_COUNTS.length] }));
}

export function sampleAlbumDiscover(id: string, filters: Filters): AlbumDiscovery {
  const { status, results } = sampleDiscover(id, filters);
  return {
    status,
    results: results.map(({ album, ...rest }, i) => {
      const title = SAME_ARTIST.includes(i) ? `Another album ${SAME_ARTIST.indexOf(i) + 1}` : album;
      return { ...rest, title, spotifyUrl: link(title, rest.artist), songCount: SONG_COUNTS[i % SONG_COUNTS.length] };
    }),
  };
}
