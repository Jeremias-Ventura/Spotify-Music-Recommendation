import { AppError } from "./errors";
import { categories, emptyFilters, MAX_PLAYLIST_TRACKS, type SongFilters } from "./types";

const MAX_NAME = 100;

function strings(value: unknown, what: string): string[] {
  if (!Array.isArray(value) || !value.every((v) => typeof v === "string" && v.length > 0)) {
    throw new AppError("bad_request", `The ${what} were not valid.`);
  }
  return [...new Set(value as string[])];
}

export function parsePlaylist(body: Record<string, unknown>): { name: string; trackIds: string[] } {
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name) throw new AppError("bad_request", "Give the playlist a name.");
  if (name.length > MAX_NAME) {
    throw new AppError("bad_request", `Keep the name under ${MAX_NAME} characters.`);
  }
  const trackIds = strings(body.trackIds, "songs");
  if (trackIds.length === 0) throw new AppError("bad_request", "Keep at least one song.");
  if (trackIds.length > MAX_PLAYLIST_TRACKS) {
    throw new AppError("bad_request", `A playlist can have up to ${MAX_PLAYLIST_TRACKS} songs.`);
  }
  return { name, trackIds };
}

export function parseId(value: unknown): string {
  if (typeof value !== "string" || !/^[A-Za-z0-9-]{1,40}$/.test(value)) {
    throw new AppError("bad_request", "Choose a song first.");
  }
  return value;
}

export function parseSongFilters(value: unknown): SongFilters {
  const filters = emptyFilters();
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      Object.keys(value).some((key) => !Object.hasOwn(filters, key))) {
    throw new AppError("bad_request", "Choose valid song filters.");
  }
  for (const category of categories) {
    filters[category] = strings((value as Record<string, unknown>)[category], category);
  }
  return filters;
}
