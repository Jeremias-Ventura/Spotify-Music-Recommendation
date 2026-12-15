import { AppError } from "./errors";
import { requestJson, ServiceError } from "./http";
import { singleFlight } from "./single-flight";
import { isOtherAlbum } from "./text";
import type { Album, Song } from "./types";

const API = "https://api.spotify.com/v1";
const TOKEN_URL = "https://accounts.spotify.com/api/token";
const TEN_MINUTES = 10 * 60 * 1000;
const DAY = 24 * 60 * 60 * 1000;
const MOST_AT_ONCE = 50;
const SEARCH_LIMIT = 10;
/** Anything shorter is a single. */
const FEWEST_SONGS = 4;

/** Anything released on Spotify: an album, an EP, a single or a compilation. */
export type Release = Album & { artists: string[]; kind: string };

/** A song with the extra details needed to match it elsewhere. on: what it was released on. */
export type Track = Song & { isrc: string | null; artists: string[]; artistIds: string[]; on: Release | null };

export type AlbumDetails = Release & { artistIds: string[]; tracks: { title: string; artists: string[] }[] };

type RawArtist = { id?: string; name: string };
type RawAlbum = {
  id?: string;
  name: string;
  album_type?: string;
  total_tracks?: number;
  release_date?: string;
  images?: { url: string }[];
  artists?: RawArtist[];
  external_urls?: { spotify?: string };
};
type RawSongs = { items: ({ name: string; artists: RawArtist[] } | null)[] };

type RawTrack = {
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

export type ArtistGenres = { genres: string[]; popularity: number };
const artists = new Map<string, { until: number; artist: ArtistGenres }>();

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

function toRelease(raw: RawAlbum & { id: string }): Release {
  return {
    id: raw.id,
    title: raw.name,
    artist: namesOf(raw.artists).join(", "),
    cover: coverOf(raw),
    year: yearOf(raw),
    spotifyUrl: raw.external_urls?.spotify ?? `https://open.spotify.com/album/${raw.id}`,
    songCount: raw.total_tracks ?? 0,
    artists: namesOf(raw.artists),
    kind: raw.album_type ?? "",
  };
}

function toTrack(raw: RawTrack): Track {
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
    on: raw.album.id ? toRelease({ ...raw.album, id: raw.album.id }) : null,
  };
}

export const toSong = ({ isrc: _isrc, artists: _artists, artistIds: _ids, on: _on, ...song }: Track): Song => song;
export const toAlbum = ({ id, title, artist, cover, year, spotifyUrl, songCount }: Release): Album => ({
  id, title, artist, cover, year, spotifyUrl, songCount,
});

export async function searchTracks(query: string): Promise<Track[]> {
  const params = new URLSearchParams({ q: query, type: "track", limit: String(SEARCH_LIMIT) });
  const found = await catalog<{ tracks?: { items?: (RawTrack | null)[] } }>(`/search?${params}`, { cacheMs: TEN_MINUTES });
  return (found?.tracks?.items ?? []).filter((t) => t !== null).map(toTrack);
}

export const searchSongs = async (query: string): Promise<Song[]> => (await searchTracks(query)).map(toSong);

/** Spotify answers 400 for an id that can't exist, and 404 for one that doesn't. */
const getOne = <T>(path: string): Promise<T | null> =>
  catalog<T>(path, { cacheMs: TEN_MINUTES }).catch((cause) => {
    if (cause instanceof ServiceError && cause.httpStatus === 400) return null;
    throw cause;
  });

export async function getTrack(id: string): Promise<Track> {
  const raw = await getOne<RawTrack>(`/tracks/${id}`);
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

const isLongEnough = ({ kind, songCount }: Release) =>
  (kind === "album" || kind === "single") && songCount >= FEWEST_SONGS;

/** True for albums and EPs worth recommending: not singles, compilations, live albums, remixes or soundtracks. */
export const isAlbum = (release: Release): boolean =>
  isLongEnough(release) && !isOtherAlbum(release.title) && !release.artists.includes("Various Artists");

type Named = RawAlbum & { id: string };

/** Live albums are included here, because someone may be looking for one. */
export async function searchAlbums(query: string): Promise<Album[]> {
  const params = new URLSearchParams({ q: query, type: "album", limit: String(SEARCH_LIMIT) });
  const found = await catalog<{ albums?: { items?: (Named | null)[] } }>(`/search?${params}`, { cacheMs: TEN_MINUTES });
  return (found?.albums?.items ?? []).filter((a) => a !== null).map(toRelease).filter(isLongEnough).map(toAlbum);
}

/** An album with its first 50 songs, which is enough to tell what it's like. */
export async function getAlbum(id: string): Promise<AlbumDetails> {
  const raw = await getOne<Named & { tracks?: RawSongs }>(`/albums/${id}`);
  if (!raw) throw new AppError("bad_request", "Spotify doesn't have that album. Choose another.");
  const songs = (raw.tracks?.items ?? []).filter((song) => song !== null);
  return {
    ...toRelease(raw),
    artistIds: idsOf(raw.artists),
    tracks: songs.map((song) => ({ title: song.name, artists: namesOf(song.artists) })),
  };
}

/** Albums and EPs by a Spotify artist. */
export async function getAlbumsBy(artistId: string): Promise<Release[]> {
  const found = await catalog<{ items?: (Named | null)[] }>(
    `/artists/${artistId}/albums?include_groups=album,single&limit=${SEARCH_LIMIT}`,
    { cacheMs: TEN_MINUTES },
  );
  return (found?.items ?? []).filter((a) => a !== null).map(toRelease).filter(isAlbum);
}

/**
 * The genres Spotify lists for up to 50 artists. Many have none, and Spotify plans to drop
 * the field, so this is only ever an extra: if it fails, it returns what is already known.
 */
export async function getArtistGenres(ids: string[]): Promise<Map<string, ArtistGenres>> {
  const now = Date.now();
  for (const [id, saved] of artists) if (saved.until <= now) artists.delete(id);

  const missing = [...new Set(ids)].filter((id) => !artists.has(id)).slice(0, MOST_AT_ONCE);
  if (missing.length > 0) {
    const found = await catalog<{ artists?: ({ id: string; genres?: string[]; popularity?: number } | null)[] }>(
      `/artists?${new URLSearchParams({ ids: missing.join(",") })}`,
      { retries: 1 },
    ).catch(() => null);
    for (const raw of found?.artists ?? []) {
      if (!raw) continue;
      artists.set(raw.id, { until: now + DAY, artist: { genres: raw.genres ?? [], popularity: raw.popularity ?? 0 } });
    }
  }
  return new Map(ids.flatMap((id) => (artists.has(id) ? [[id, artists.get(id)!.artist] as const] : [])));
}
