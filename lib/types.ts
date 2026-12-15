/** Shapes shared by the API and the interface. */

export type Song = {
  id: string;
  title: string;
  artist: string;
  album: string;
  cover: string | null;
  year: number | null;
  spotifyUrl: string;
};

export type Album = {
  id: string;
  title: string;
  artist: string;
  cover: string | null;
  year: number | null;
  spotifyUrl: string;
  songCount: number;
};

export type Era = "any" | "same" | "older" | "newer";
export type Reach = "any" | "known" | "deeper";

/** ok: plenty to work with. limited: some, but thin. no_data: nothing trustworthy. */
export type Status = "ok" | "limited" | "no_data";

/** A sound someone can choose. like: up to two artists known for it. */
export type SoundChoice = { name: string; like: string[] };

/** suggested: up to two of the sounds that fit this song best. Empty when that isn't known. */
export type Traits = { status: Status; sounds: SoundChoice[]; suggested: string[]; year: number | null };
export type Filters = { sounds: string[]; era: Era; reach: Reach };

export type Result = Song & { match: "strong" | "close"; reasons: string[] };
export type Discovery = { status: Status; results: Result[] };

export type AlbumResult = Album & { match: "strong" | "close"; reasons: string[] };
export type AlbumDiscovery = { status: Status; results: AlbumResult[] };

export type User = { name: string; picture: string | null };

export type ErrorCode =
  | "bad_request"
  | "not_signed_in"
  | "not_allowed"
  | "busy"
  | "quota_exceeded"
  | "setup_missing";

export type ApiError = { error: ErrorCode; message: string };

export const MAX_SOUNDS = 3;
export const MAX_RESULTS = 20;
export const MAX_ALBUMS = 12;

/* Used inside lib/ only. */

/** weight: 3 when the song itself has the tag, 2 for its album, 1 for its artist. */
export type Sound = { name: string; weight: number };

export type Candidate = {
  mbid: string;
  title: string;
  artist: string;
  artistMbid: string;
  /** Every credited artist, by id, main artist first. */
  artistMbids: string[];
  /** Every credited artist, by name. */
  credits: string[];
  year: number | null;
  sounds: Sound[];
  listeners: number | null;
  /** Comparable only between songs from the same source. */
  similarity: number;
  /**
   * similar: played by the same listeners. own: by the original artist. partner: by someone who
   * has recorded with them. artist: by a similar artist. fill: shares a sound.
   */
  source: "similar" | "own" | "partner" | "artist" | "fill";
};
