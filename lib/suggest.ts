import { soundKey } from "./tags";
import type { Sound, SoundChoice } from "./types";

/** An artist like the original. close: how alike, from 0 to 1. listed: those of its sounds that Spotify gives it. */
export type Neighbor = { name: string; close: number; popularity: number; sounds: string[]; listed?: string[] };

/** What is known about the song itself. listed: its artist's genres on Spotify. */
type Own = { listed: string[]; tags: Sound[] };

const SHOWN = 8;
const SUGGESTED = 2;
const NAMED = 2;
/** With nothing listed for the song, a sound needs this many artists behind it. */
const ENOUGH_ARTISTS = 2;

/** Compared with 1 for a sound that every similar artist has. */
const LISTED = 0.5;
const TAGGED = 0.2;
const PER_WEIGHT = 0.1;

/** True of so much music that they say little about one song. */
const BROAD = new Set(
  [
    "pop", "rock", "latin", "hip hop", "electronic", "indie", "dance", "rap", "r&b", "alternative", "folk", "soul",
    "urbano latino", "música mexicana", "regional mexicano", "indie rock", "indie pop", "alternative rock", "christmas",
  ].map(soundKey),
);
const BROAD_SHARE = 0.4;

type Tally = { name: string; score: number; direct: boolean; artists: Neighbor[] };

/**
 * Works out which sounds to offer for a song, and which to suggest. Only sounds listed for
 * the song or its artist are suggested; what similar artists play is not proof enough.
 */
export function suggest(own: Own, neighbors: Neighbor[]): { sounds: SoundChoice[]; suggested: string[] } {
  const tallies = new Map<string, Tally>();
  const tally = (name: string): Tally => {
    const key = soundKey(name);
    const known = tallies.get(key) ?? { name, score: 0, direct: false, artists: [] };
    tallies.set(key, known);
    return known;
  };

  for (const { name, weight } of own.tags) {
    const sound = tally(name);
    sound.score += TAGGED + PER_WEIGHT * weight;
    sound.direct = true;
  }
  for (const name of own.listed) {
    const sound = tally(name);
    sound.score += LISTED;
    sound.direct = true;
  }
  const total = neighbors.reduce((sum, n) => sum + n.close, 0) || 1;
  for (const neighbor of neighbors) {
    for (const sound of new Set(neighbor.sounds.map(tally))) {
      sound.score += neighbor.close / total;
      sound.artists.push(neighbor);
    }
  }

  const value = ([key, { score }]: [string, Tally]) => score * (BROAD.has(key) ? BROAD_SHARE : 1);
  const ranked = [...tallies]
    .filter(([, t]) => t.direct || t.artists.length >= ENOUGH_ARTISTS)
    .sort((a, b) => value(b) - value(a) || a[1].name.localeCompare(b[1].name))
    .map(([, t]) => t);

  const best = ranked.filter((t) => t.direct).slice(0, SUGGESTED);
  const shown = [...best, ...ranked.filter((t) => !best.includes(t))].slice(0, SHOWN);
  return { sounds: nameArtists(shown), suggested: best.map((t) => t.name) };
}

/** Names well-known artists for each sound, and different ones where it can, so the sounds are easier to tell apart. */
function nameArtists(shown: Tally[]): SoundChoice[] {
  const used = new Map<Neighbor, number>();
  return shown.map(({ name, artists }) => {
    const unlisted = (a: Neighbor) => (a.listed?.some((sound) => soundKey(sound) === soundKey(name)) ? 0 : 1);
    const uses = (a: Neighbor) => used.get(a) ?? 0;
    const named = [...artists]
      .sort((a, b) => unlisted(a) - unlisted(b) || uses(a) - uses(b) || b.popularity - a.popularity)
      .slice(0, NAMED);
    for (const artist of named) used.set(artist, uses(artist) + 1);
    return { name, like: named.map((a) => a.name) };
  });
}
