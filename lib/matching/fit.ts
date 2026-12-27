import { nameOfLanguage, sameLanguage, type Language } from "./language";
import type { PoolEntry } from "./rank";
import { soundKey } from "./tags";
import { plain } from "./text";
import type { SongTraits } from "../types";

/**
 * How well each song goes with the original, from 0 to 1, before any filters. Four things
 * count, and a song can make up for one with the others: how close the artists are, the
 * language, the genres they share, and how alike the songs measure.
 */
const WEIGHTS = { closeness: 0.35, language: 0.25, style: 0.2, sound: 0.2 };
/** For anything that isn't known: better than a bad match, worse than a good one. */
const UNKNOWN = 0.4;
/** Two songs this different in every measurement have nothing in common. */
const FARTHEST = 0.5;
const SOUNDS_CLOSE = 0.15;
/** How many of the closest artists lend their genres to an original that has none. */
const LENDERS = 8;
/** Below the closest others, because this is for finding new artists. */
const SAME_ARTIST = 0.5;
const PARTNER_BONUS = 0.2;

export type SeedFacts = { name: string; traits: SongTraits; language?: Language | null };

const genresOf = (traits: SongTraits) => traits.options.genre.map((g) => soundKey(g.label));

function closenessIn(pool: PoolEntry[]): (entry: PoolEntry) => number {
  const by = (sources: string[]) => pool.filter((e) => e.source && sources.includes(e.source)).map((e) => e.similarity ?? 0);
  const artists = by(["artist", "partner"]);
  const [low, high] = [Math.min(...artists), Math.max(...artists)];
  const most = Math.max(...by(["similar"]), 1e-9);
  return ({ source, similarity = 0 }) => {
    if (source === "own") return SAME_ARTIST;
    if (source === "similar") return 0.6 + 0.4 * Math.sqrt(Math.max(0, similarity) / most);
    if (source !== "artist" && source !== "partner") return 0;
    const place = high > low ? (similarity - low) / (high - low) : 0.5;
    return source === "partner" ? Math.min(1, place * (1 - PARTNER_BONUS) + PARTNER_BONUS) : place * 0.9;
  };
}

/** Compares genres. One that few artists play says much more than one that most do. */
function styleIn(seed: SeedFacts, pool: PoolEntry[], closeness: (e: PoolEntry) => number): (entry: PoolEntry) => number {
  const artists = new Map<string, { close: number; genres: string[] }>();
  for (const entry of pool) {
    const genres = genresOf(entry.traits);
    const known = artists.get(plain(entry.artist));
    if (genres.length && (!known || known.genres.length < genres.length)) artists.set(plain(entry.artist), { close: closeness(entry), genres });
  }
  const played = new Map<string, number>();
  for (const { genres } of artists.values()) for (const g of new Set(genres)) played.set(g, (played.get(g) ?? 0) + 1);
  const rarity = (g: string) => Math.log(1 + (artists.size + 1) / ((played.get(g) ?? 0) + 1));

  const wanted = new Map<string, number>();
  const own = genresOf(seed.traits);
  if (own.length) own.forEach((g) => wanted.set(g, rarity(g)));
  else {
    const closest = [...artists.entries()].filter(([name]) => name !== plain(seed.name)).sort(([, a], [, b]) => b.close - a.close).slice(0, LENDERS);
    for (const [, { close, genres }] of closest) for (const g of genres) wanted.set(g, (wanted.get(g) ?? 0) + close * rarity(g));
  }
  const size = (values: Iterable<number>) => Math.sqrt([...values].reduce((sum, v) => sum + v * v, 0));
  const length = size(wanted.values());
  return ({ traits }) => {
    const genres = [...new Set(genresOf(traits))];
    if (!length || !genres.length) return UNKNOWN;
    const shared = genres.reduce((sum, g) => sum + (wanted.get(g) ?? 0) * rarity(g), 0);
    return Math.sqrt(shared / (length * size(genres.map(rarity))));
  };
}

const CONNECTION = {
  similar: () => "Played by the same listeners",
  own: (name: string) => `Also by ${name}`,
  partner: (name: string) => `Has recorded with ${name}`,
  artist: (name: string) => `Similar to ${name}`,
};

/** Adds `fit` and `why` to every song. */
export function judge(seed: SeedFacts, pool: PoolEntry[]): PoolEntry[] {
  const closeness = closenessIn(pool);
  const style = styleIn(seed, pool, closeness);
  return pool.map((entry) => {
    const alike = seed.language && entry.language ? sameLanguage(seed.language, entry.language) : undefined;
    const parts: [number, number][] = [
      [WEIGHTS.closeness, closeness(entry)],
      [WEIGHTS.style, style(entry)],
      [WEIGHTS.sound, entry.distance === undefined ? UNKNOWN : Math.max(0, 1 - entry.distance / FARTHEST)],
    ];
    if (seed.language) parts.push([WEIGHTS.language, alike ?? UNKNOWN]);
    const total = parts.reduce((sum, [weight]) => sum + weight, 0);
    const why = [
      entry.source && !entry.general ? CONNECTION[entry.source](seed.name) : null,
      // English is too common to be worth pointing out.
      alike === 1 && !entry.guessed && seed.language!.main !== "en" ? `Also in ${nameOfLanguage(seed.language!.main)}` : null,
      entry.distance !== undefined && entry.distance <= SOUNDS_CLOSE ? "Sounds close" : null,
    ].filter((reason) => reason !== null);
    return { ...entry, why, fit: parts.reduce((sum, [weight, value]) => sum + weight * value, 0) / total };
  });
}
