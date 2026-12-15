import { plain } from "./text";
import type { Sound } from "./types";

type RawTag = { tag: string; count: number; genre_mbid?: string | null };
export type RawTags = { recording?: RawTag[]; release_group?: RawTag[]; artist?: RawTag[] };

const LEVELS = [["recording", 3], ["release_group", 2], ["artist", 1]] as const;

/**
 * Turns raw tags into sounds, strongest first. Only tags MusicBrainz recognises as
 * genres are kept, which drops tags about places, people and alternate spellings.
 */
export function toSounds(raw: RawTags | undefined): Sound[] {
  const sounds = new Map<string, Sound & { count: number }>();
  for (const [level, weight] of LEVELS) {
    for (const { tag, count, genre_mbid } of raw?.[level] ?? []) {
      if (genre_mbid && !sounds.has(tag)) sounds.set(tag, { name: tag, weight, count });
    }
  }
  return [...sounds.values()]
    .sort((a, b) => b.weight - a.weight || b.count - a.count || a.name.localeCompare(b.name))
    .map(({ name, weight }) => ({ name, weight }));
}

/** The same for every way of writing a sound: "corridos tumbados" and "corrido tumbado", "synth-pop" and "synthpop". */
export const soundKey = (name: string): string =>
  plain(name)
    .split(/[\s-]+/)
    .map((word) => (word.length > 4 ? word.replace(/s$/, "") : word))
    .join("");
