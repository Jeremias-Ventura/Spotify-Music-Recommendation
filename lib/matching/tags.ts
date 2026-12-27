import { plain } from "./text";

type RawTag = { artist_mbid?: string; tag: string; count: number; genre_mbid?: string | null };
export type RawTags = { recording?: RawTag[]; release_group?: RawTag[]; artist?: RawTag[] };

/** The same for every way of writing a genre: "corridos tumbados" and "corrido tumbado", "synth-pop" and "synthpop". */
export const soundKey = (name: string): string =>
  plain(name)
    .split(/[\s-]+/)
    .map((word) => (word.length > 4 ? word.replace(/s$/, "") : word))
    .join("");
