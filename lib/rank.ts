import { sameSong } from "./text";
import { MAX_RESULTS, type Candidate, type Era, type Filters, type Reach, type Sound } from "./types";

const named = (song: Candidate) => ({ title: song.title, artists: song.credits });

export type Ranked = Candidate & { match: "strong" | "close"; reasons: string[] };

/** byOriginal: places for songs by the original artist, spread through the list so they don't take over. */
const PLACES = { perArtist: 2, byOriginal: 4 };
const FIRST_PLACE = 2;
const PLACES_APART = 5;
/** Below this many songs, more by the original artist are allowed. */
const SHORT_LIST = 10;
/** The artist's own songs count as less alike the further apart they are, up to this many years. */
const YEARS_APART = 10;
const ERA_YEARS = 2;
const ARTIST_WEIGHT = 1;
/** The most that an artist's likeness can add, against 1 for the most similar song. */
const BY_ARTIST = 0.5;
/** The same for an artist they have recorded with. */
const BY_PARTNER = 0.7;
/** With no sounds chosen, songs are compared on this many of the original's main sounds. */
const MAIN_SOUNDS = 5;

const SCORE = { sound: 0.6, era: 0.4, reach: 0.4 };
const ERA_REASON: Record<Era, string | null> = {
  any: null, same: "Same era", older: "From an earlier era", newer: "From a later era",
};
const REACH_REASON: Record<Reach, string | null> = {
  any: null, known: "Well known", deeper: "Deeper cut",
};

const SOURCE_REASON: Record<Candidate["source"], string | null> = {
  similar: "Played by the same listeners", own: "Same artist", partner: "Has recorded with this artist",
  artist: "From a similar artist", fill: null,
};
/** When a song was found in two ways, the way listed first is kept. */
export const PREFERRED: Candidate["source"][] = ["own", "similar", "partner", "artist", "fill"];

const list = new Intl.ListFormat("en", { type: "conjunction", style: "long" });

function fitsEra(era: Era, from: number | null, year: number | null): boolean {
  if (era === "any") return true;
  if (from === null || year === null) return false;
  const gap = year - from;
  if (era === "same") return Math.abs(gap) <= ERA_YEARS;
  return era === "older" ? gap < -ERA_YEARS : gap > ERA_YEARS;
}

/** The listener count that splits this pool into well known and deeper cuts. */
function middle(pool: Candidate[]): number | null {
  const counts = pool.map((c) => c.listeners).filter((l) => l !== null).sort((a, b) => a - b);
  return counts.length ? counts[Math.floor(counts.length / 2)] : null;
}

function fitsReach(reach: Reach, split: number | null, listeners: number | null): boolean {
  if (reach === "any") return true;
  if (split === null || listeners === null) return false;
  return reach === "known" ? listeners >= split : listeners < split;
}

/** The highest similarity among songs with the same listeners, for `likeness` to compare with. */
export const highestOf = (songs: Candidate[]): number =>
  Math.max(1, ...songs.filter((s) => s.source === "similar").map((s) => s.similarity));

/** How alike a song is before any filters, from 0 to 1. */
export function likeness(song: Candidate, seed: Candidate, highest: number): number {
  if (song.source === "similar") return song.similarity / highest;
  if (song.source !== "own") return song.similarity * (song.source === "partner" ? BY_PARTNER : BY_ARTIST);
  const gap = song.year !== null && seed.year !== null ? Math.abs(song.year - seed.year) : YEARS_APART / 2;
  const near = 1 - Math.min(gap, YEARS_APART) / YEARS_APART;
  return ((song.similarity + near) / 2) * BY_ARTIST;
}

/**
 * Orders songs by how well they match what someone likes about the original.
 * Filters raise songs; they never remove them.
 */
export function rank(
  seed: Candidate,
  pool: Candidate[],
  filters: Filters,
  limit = MAX_RESULTS,
  { perArtist: most, byOriginal } = PLACES,
): Ranked[] {
  const songs: Candidate[] = [];
  const place = (song: Candidate) => PREFERRED.indexOf(song.source);
  const bySeed = (song: Candidate) => seed.artistMbids.includes(song.artistMbid);
  for (const song of pool
    .map((s) => (bySeed(s) ? { ...s, source: "own" as const } : s))
    .sort((a, b) => place(a) - place(b) || b.similarity - a.similarity)) {
    if (![seed, ...songs].some((s) => sameSong(named(s), named(song)))) songs.push(song);
  }

  const sounds = seed.sounds.map((s) => s.name);
  const wanted = filters.sounds.length ? filters.sounds : sounds.slice(0, MAIN_SOUNDS);
  const highest = highestOf(songs);
  const split = middle(songs);

  const scored = songs.map((song) => {
    const shared = song.sounds.filter((s) => wanted.includes(s.name));
    // Small artists' songs are rarely tagged, so here an artist's tag counts in full.
    const full = (s: Sound) => song.source === "artist" || song.source === "partner" || s.weight > ARTIST_WEIGHT;
    const credit = shared.reduce((sum, s) => sum + (full(s) ? 1 : 0.5), 0);
    const era = fitsEra(filters.era, seed.year, song.year);
    const reach = fitsReach(filters.reach, split, song.listeners);

    const inCommon = wanted.filter((name) => shared.some((s) => s.name === name));
    const mentioned = filters.sounds.length ? inCommon : inCommon.slice(0, 2);
    // Borrowed sounds were chosen by the user, but aren't known to be in the original.
    const verb = mentioned.every((name) => sounds.includes(name)) ? "Shares" : "Matches";
    const reasons = [
      mentioned.length ? `${verb} ${list.format(mentioned)}` : null,
      era ? ERA_REASON[filters.era] : null,
      reach ? REACH_REASON[filters.reach] : null,
      SOURCE_REASON[song.source],
    ].filter((reason) => reason !== null);

    // An artist's tags fit all of their songs, so their own songs need a tag of their own.
    const telling = song.source === "own" ? shared.some((s) => s.weight > ARTIST_WEIGHT) : shared.length > 0;
    const strong = (song.source === "similar" || song.source === "own") && telling && era && reach;
    // With no sounds known for the original, a chosen sound can't rule its own artist out.
    const fits = era && reach && (shared.length > 0 || !filters.sounds.length || !sounds.length);
    const score =
      likeness(song, seed, highest) +
      (wanted.length ? SCORE.sound * (credit / wanted.length) : 0) +
      (era ? SCORE.era : 0) +
      (reach ? SCORE.reach : 0);
    return { ...song, match: strong ? ("strong" as const) : ("close" as const), reasons, score, fits };
  });

  scored.sort((a, b) => Number(b.match === "strong") - Number(a.match === "strong") || b.score - a.score);

  const own = scored.filter((s) => s.source === "own");
  const byWhom = (song: Candidate) => seed.artistMbids.find((id) => song.artistMbids.includes(id));
  const places = Math.ceil(byOriginal / Math.max(1, new Set(own.map(byWhom)).size));

  const perArtist = new Map<string, number>();
  const take = (song: Candidate, limit: number) => {
    const original = song.source === "own" && byWhom(song);
    const artist = original || song.artistMbid || song.artist;
    const count = perArtist.get(artist) ?? 0;
    if (count < limit) perArtist.set(artist, count + 1);
    return count < limit;
  };

  const held = own.filter((s) => s.fits && take(s, places));
  const rest = scored
    .filter((s) => !held.includes(s) && take(s, s.source === "own" ? places : most))
    .slice(0, Math.max(0, limit - held.length));

  const chosen = [...rest];
  held.forEach((song, i) => chosen.splice(FIRST_PLACE + i * PLACES_APART, 0, song));
  for (const song of own) {
    if (chosen.length >= Math.min(SHORT_LIST, limit)) break;
    if (!chosen.includes(song)) chosen.push(song);
  }
  return chosen.slice(0, limit).map(({ score: _score, fits: _fits, ...song }) => song);
}
