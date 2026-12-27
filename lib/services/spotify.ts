import { AppError } from "../errors";
import { requestJson, ServiceError } from "./http";
import { singleFlight } from "../single-flight";
import type { Song } from "../types";

const API = "https://api.spotify.com/v1";
const TOKEN_URL = "https://accounts.spotify.com/api/token";
const TEN_MINUTES = 10 * 60 * 1000;
const DAY = 24 * 60 * 60 * 1000;
const MOST_AT_ONCE = 50;
const SEARCH_LIMIT = 10;

/** A song with the extra details needed to match it elsewhere. */
export type Track = Song & { isrc: string | null; artists: string[]; artistIds: string[] };

type RawArtist = { id?: string; name: string };
type RawAlbum = {
  name: string;
  release_date?: string;
  images?: { url: string }[];
};

export type RawTrack = {
  id: string;
  name: string;
  artists: RawArtist[];
  album: RawAlbum;
  external_ids?: { isrc?: string };
  external_urls?: { spotify?: string };
};

export type TokenReply = { access_token: string; expires_in: number; refresh_token?: string; scope?: string };

const setupMissing = (message: string) => new AppError("setup_missing", message);

export function credentials(): { id: string; secret: string } {
  const id = process.env.SPOTIFY_CLIENT_ID;
  const secret = process.env.SPOTIFY_CLIENT_SECRET;
  if (!id || !secret) {
    throw setupMissing("Add SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET to .env, then restart the app.");
  }
  return { id, secret };
}

/** Asks Spotify for tokens. Refusals other than a bad setup are left to the caller. */
export async function requestToken(fields: Record<string, string>): Promise<TokenReply> {
  const { id, secret } = credentials();
  try {
    const reply = await requestJson<TokenReply>(TOKEN_URL, {
      method: "POST",
      headers: { Authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString("base64")}` },
      body: new URLSearchParams(fields),
    });
    if (reply?.access_token) return reply;
  } catch (cause) {
    const reason = cause instanceof ServiceError ? (cause.body as { error?: string } | null)?.error : undefined;
    if (!(cause instanceof ServiceError) || reason === "invalid_grant") throw cause;
  }
  throw setupMissing("Spotify did not accept this app's Client ID or secret. Check them in .env.");
}

/** Splits a list into parts, for services that limit how much is sent at once. */
function inBatches<T>(all: T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(all.length / size) }, (_, i) => all.slice(i * size, (i + 1) * size));
}

let appToken: { value: string; until: number } | null = null;
const tracks = new Map<string, { until: number; track: Track }>();

const artists = new Map<string, { until: number; genres: string[] }>();

/** Forgets tokens, songs and artists. Used between tests. */
export function resetSpotify(): void {
  appToken = null;
  tracks.clear();
  artists.clear();
}

const renewAppToken = singleFlight(async () => {
  const reply = await requestToken({ grant_type: "client_credentials" });
  appToken = { value: reply.access_token, until: Date.now() + (reply.expires_in - 60) * 1000 };
  return appToken.value;
});

/** Reads public Spotify information. No one needs to be signed in. */
async function catalog<T>(path: string, options: { cacheMs?: number; retries?: number } = {}): Promise<T | null> {
  for (let attempt = 0; ; attempt++) {
    const token = appToken && appToken.until > Date.now() ? appToken.value : await renewAppToken();
    try {
      return await requestJson<T>(`${API}${path}`, { headers: { Authorization: `Bearer ${token}` }, ...options });
    } catch (cause) {
      if (!(cause instanceof ServiceError)) throw cause;
      if (cause.httpStatus === 401 && attempt === 0) {
        appToken = null;
        continue;
      }
      if (cause.httpStatus === 403) {
        throw setupMissing("Spotify refused this app. Its owner needs an active Premium account.");
      }
      throw cause;
    }
  }
}

const namesOf = (artists: RawArtist[] = []) => artists.map((a) => a.name);
const idsOf = (artists: RawArtist[] = []) => artists.flatMap((a) => a.id ?? []);
const coverOf = ({ images = [] }: RawAlbum) => (images[1] ?? images[0])?.url ?? null;
const yearOf = (raw: RawAlbum) => Number(raw.release_date?.slice(0, 4)) || null;

export function toTrack(raw: RawTrack): Track {
  return {
    id: raw.id,
    title: raw.name,
    artist: namesOf(raw.artists).join(", "),
    album: raw.album.name,
    cover: coverOf(raw.album),
    year: yearOf(raw.album),
    spotifyUrl: raw.external_urls?.spotify ?? `https://open.spotify.com/track/${raw.id}`,
    isrc: raw.external_ids?.isrc ?? null,
    artists: namesOf(raw.artists),
    artistIds: idsOf(raw.artists),
  };
}

export const toSong = ({ isrc: _isrc, artists: _artists, artistIds: _ids, ...song }: Track): Song => song;

export async function searchSongs(query: string): Promise<Song[]> {
  const params = new URLSearchParams({ q: query, type: "track", limit: String(SEARCH_LIMIT) });
  const found = await catalog<{ tracks?: { items?: (RawTrack | null)[] } }>(`/search?${params}`, { cacheMs: TEN_MINUTES });
  return (found?.tracks?.items ?? []).filter((t) => t !== null).map((raw) => toSong(toTrack(raw)));
}

export async function getTrack(id: string): Promise<Track> {
  // Spotify answers 400 for an id that can't exist, and 404 for one that doesn't.
  const raw = await catalog<RawTrack>(`/tracks/${id}`, { cacheMs: TEN_MINUTES }).catch((cause) => {
    if (cause instanceof ServiceError && cause.httpStatus === 400) return null;
    throw cause;
  });
  if (!raw) throw new AppError("bad_request", "Spotify doesn't have that song. Choose another.");
  return toTrack(raw);
}

/** Songs by id. If only some can be loaded, the rest are left out. Each is remembered, because Spotify counts every song against the quota. */
export async function getTracks(ids: string[]): Promise<Map<string, Track>> {
  const now = Date.now();
  for (const [id, saved] of tracks) if (saved.until <= now) tracks.delete(id);

  const missing = ids.filter((id) => !tracks.has(id));
  if (missing.length > 0) {
    const replies = await Promise.allSettled(
      inBatches(missing, MOST_AT_ONCE).map((some) =>
        catalog<{ tracks?: (RawTrack | null)[] }>(`/tracks?${new URLSearchParams({ ids: some.join(",") })}`),
      ),
    );
    const failed = replies.find((reply) => reply.status === "rejected");
    if (failed && replies.every((reply) => reply.status === "rejected")) throw failed.reason;
    for (const raw of replies.flatMap((reply) => (reply.status === "fulfilled" ? (reply.value?.tracks ?? []) : []))) {
      if (raw) tracks.set(raw.id, { until: now + TEN_MINUTES, track: toTrack(raw) });
    }
  }
  return new Map(ids.flatMap((id) => (tracks.has(id) ? [[id, tracks.get(id)!.track] as const] : [])));
}

/**
 * The genres Spotify lists for up to 50 artists. Many have none, and Spotify plans to drop
 * the field, so this is only ever an extra: if it fails, it returns what is already known.
 */
export async function getArtistGenres(ids: string[]): Promise<Map<string, string[]>> {
  const now = Date.now();
  for (const [id, saved] of artists) if (saved.until <= now) artists.delete(id);

  const missing = [...new Set(ids)].filter((id) => !artists.has(id)).slice(0, MOST_AT_ONCE);
  if (missing.length > 0) {
    const found = await catalog<{ artists?: ({ id: string; genres?: string[] } | null)[] }>(
      `/artists?${new URLSearchParams({ ids: missing.join(",") })}`,
      { retries: 1 },
    ).catch(() => null);
    for (const raw of found?.artists ?? []) {
      if (raw) artists.set(raw.id, { until: now + DAY, genres: raw.genres ?? [] });
    }
  }
  return new Map(ids.flatMap((id) => (artists.has(id) ? [[id, artists.get(id)!.genres] as const] : [])));
}
