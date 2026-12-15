import { AppError } from "./errors";
import { MAX_ALBUMS, MAX_RESULTS, MAX_SOUNDS, type Era, type Filters, type Reach } from "./types";

const ERAS: readonly string[] = ["any", "same", "older", "newer"] satisfies Era[];
const REACHES: readonly string[] = ["any", "known", "deeper"] satisfies Reach[];
const MAX_NAME = 100;

function strings(value: unknown, what: string): string[] {
  if (!Array.isArray(value) || !value.every((v) => typeof v === "string" && v.length > 0)) {
    throw new AppError("bad_request", `The ${what} were not valid.`);
  }
  return [...new Set(value as string[])];
}

export function parseFilters(body: Record<string, unknown>): Filters {
  const { sounds = [], era = "any", reach = "any" } = body;
  const chosen = strings(sounds, "sounds");
  if (chosen.length > MAX_SOUNDS) {
    throw new AppError("bad_request", `Choose up to ${MAX_SOUNDS} sounds.`);
  }
  if (typeof era !== "string" || !ERAS.includes(era)) {
    throw new AppError("bad_request", "That era is not an option.");
  }
  if (typeof reach !== "string" || !REACHES.includes(reach)) {
    throw new AppError("bad_request", "That reach is not an option.");
  }
  return { sounds: chosen, era: era as Era, reach: reach as Reach };
}

export function parsePlaylist(body: Record<string, unknown>): { name: string; trackIds: string[] } {
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name) throw new AppError("bad_request", "Give the playlist a name.");
  if (name.length > MAX_NAME) {
    throw new AppError("bad_request", `Keep the name under ${MAX_NAME} characters.`);
  }
  const trackIds = strings(body.trackIds, "songs");
  if (trackIds.length === 0) throw new AppError("bad_request", "Keep at least one song.");
  if (trackIds.length > MAX_RESULTS) {
    throw new AppError("bad_request", `A playlist can have up to ${MAX_RESULTS} songs.`);
  }
  return { name, trackIds };
}

export function parseAlbumIds(body: Record<string, unknown>): string[] {
  const albumIds = strings(body.albumIds ?? null, "albums");
  if (albumIds.length === 0) throw new AppError("bad_request", "Keep at least one album.");
  if (albumIds.length > MAX_ALBUMS) throw new AppError("bad_request", `Save up to ${MAX_ALBUMS} albums at a time.`);
  return albumIds;
}

export function parseId(value: unknown, what: "a song" | "an album"): string {
  if (typeof value !== "string" || !/^[A-Za-z0-9-]{1,40}$/.test(value)) {
    throw new AppError("bad_request", `Choose ${what} first.`);
  }
  return value;
}
