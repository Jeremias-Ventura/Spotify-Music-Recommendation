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

/** ok: plenty to work with. limited: some, but thin. no_data: nothing trustworthy. */
type Status = "ok" | "limited" | "no_data";

/** Songs to begin with. needsSignIn: signing in would show the person their own. */
export type TopSongs = { source: "yours" | "starter"; songs: Song[]; needsSignIn: boolean };

export type User = { name: string; picture: string | null };

export type ErrorCode =
  | "bad_request"
  | "not_signed_in"
  | "not_allowed"
  | "busy"
  | "quota_exceeded"
  | "setup_missing";

export type ApiError = { error: ErrorCode; message: string };

export const categories = ["genre", "vibe", "energy", "sound"] as const;
export type Category = (typeof categories)[number];
export type SongFilters = Record<Category, string[]>;
export const emptyFilters = (): SongFilters => ({ genre: [], vibe: [], energy: [], sound: [] });
export const hasFilters = (filters: SongFilters) => categories.some((c) => filters[c].length > 0);
export const MAX_SONG_MATCHES = 10;
export const MAX_PLAYLIST_TRACKS = 20;

export type Option = {
  id: string;
  label: string;
  /** Where it comes from. related: not this song, but songs related to it. */
  evidence: "recording" | "album" | "artist" | "feature" | "related";
  /** How well it describes the song, from 1 to 99. Missing when nothing says. */
  match?: number;
};
export type SongTraits = {
  status: Status;
  options: Record<Category, Option[]>;
  suggested: SongFilters;
};
export type SongMatch = Song & { recordingKey: string; score: number; reasons: string[] };
export type SongDiscovery = { status: Status; results: SongMatch[] };

/* Used inside lib/ only. */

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
  /** Where the main artist is from, as a country or city. */
  area?: string | null;
  listeners: number | null;
  /** Comparable only between songs from the same source. */
  similarity: number;
  /**
   * similar: played by the same listeners. own: by the original artist. partner: by someone who
   * has recorded with them. artist: by a similar artist.
   */
  source: "similar" | "own" | "partner" | "artist";
};
