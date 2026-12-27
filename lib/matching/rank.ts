import { AppError } from "../errors";
import type { Language } from "./language";
import type { Features } from "./traits";
import { plain } from "./text";
import { categories, MAX_SONG_MATCHES, type Candidate, type Category, type Song, type SongFilters, type SongMatch, type SongTraits } from "../types";

export type PoolEntry = {
  song: Song;
  recordingKey: string;
  /** The main artist's name. */
  artist: string;
  position: number;
  traits: SongTraits;
  /** How different it sounds from the original. Missing when that wasn't measured. */
  distance?: number;
  /** How it was found, and how strong that connection is. Comparable only within a source. */
  source?: Candidate["source"];
  similarity?: number;
  /** guessed: from where the artist is from, or another of their songs. */
  language?: Language;
  guessed?: boolean;
  /** How well it goes with the original before any filters, from 0 to 1, and why it is here. See ./fit. */
  fit?: number;
  why?: string[];
  /** A general recommendation with no known connection to the original. */
  general?: boolean;
};

const MAX_PER_ARTIST = 2;
const MEASURED = ["energy", "valence", "acousticness", "instrumentalness", "danceability"] as const;
/** Filters and fit count the same, so a filter steers the list without letting in strangers. */
const FILTERS = 0.5;
/** A genre says more about a song than how loud or bright it is. */
const IMPORTANCE: Record<Category, number> = { genre: 2, vibe: 1, energy: 1, sound: 1 };

const LEVELS = ["mellow", "moderate", "energetic", "intense"];
const NEARLY = 0.5;
const nextTo = (a: string, b: string) => Math.abs(LEVELS.indexOf(a) - LEVELS.indexOf(b)) === 1;

/** Songs are often measured at half or double their real tempo, so those count as equal. */
function tempoGap(a?: number, b?: number): number[] {
  if (!a || !b) return [];
  const octaves = Math.abs(Math.log2(a / b)) % 1;
  return [Math.min(octaves, 1 - octaves) * 2];
}

/** 0 when two songs measure the same, up to 1. One shared measurement says too little to compare. */
export function audioDistance(a?: Features, b?: Features): number | undefined {
  const gaps = MEASURED.flatMap(name => {
    const gap = Math.abs((a?.[name] ?? NaN) - (b?.[name] ?? NaN));
    return Number.isFinite(gap) ? [gap] : [];
  });
  if (gaps.length < 2) return undefined;
  gaps.push(...tempoGap(a?.tempo, b?.tempo));
  return Math.sqrt(gaps.reduce((sum, gap) => sum + gap * gap, 0) / gaps.length);
}

export function checkSelection(traits: SongTraits, filters: SongFilters) {
  for (const c of categories) {
    if (filters[c].some(id => !traits.options[c].some(o => o.id === id))) {
      throw new AppError("bad_request", "Those filters are unavailable. Choose the song again.");
    }
  }
}

export function rankSongs(pool: PoolEntry[], filters: SongFilters): SongMatch[] {
  const active = categories.filter(c => filters[c].length);
  if (!active.length) return [];
  const wanted = active.reduce((sum, c) => sum + IMPORTANCE[c], 0);
  const scored = pool.flatMap(({ song, recordingKey, artist, position, traits, distance = Infinity, general = false, fit = 0, why = [] }) => {
    const matched: string[] = [];
    let direct = 0;
    let covered = 0;
    for (const c of active) {
      const match = traits.options[c].find(o => filters[c].includes(o.id));
      if (!match) {
        // The levels are cut from one scale, so a song just past the line is still nearly right.
        const near = c === "energy" ? traits.options.energy.find(o => filters.energy.some(id => nextTo(id, o.id))) : undefined;
        if (near) {
          covered += IMPORTANCE[c] * NEARLY;
          matched.push(near.label);
        }
        continue;
      }
      const contextual = match.evidence === "album" || match.evidence === "artist";
      covered += IMPORTANCE[c];
      matched.push(contextual ? `${match.label} (from ${match.evidence})` : match.label);
      if (!contextual) direct++;
    }
    const score = covered / wanted;
    const total = FILTERS * score + (1 - FILTERS) * fit;
    return score ? [{ match: { ...song, recordingKey, score, reasons: [...why, ...matched] }, total, artist: plain(artist), position, direct, distance, general }] : [];
  });
  const perArtist = new Map<string, number>();
  return scored.sort((a, b) => b.total - a.total || b.direct - a.direct ||
      Number(a.general) - Number(b.general) || (a.distance === b.distance ? 0 : a.distance - b.distance) || a.position - b.position || a.match.recordingKey.localeCompare(b.match.recordingKey))
    .filter(({ artist }) => {
      const count = (perArtist.get(artist) ?? 0) + 1;
      perArtist.set(artist, count);
      return count <= MAX_PER_ARTIST;
    })
    .slice(0, MAX_SONG_MATCHES).map(s => s.match);
}
