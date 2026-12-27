import { AppError } from "../errors";
import { requestJson, ServiceError } from "./http";
import { allows, getUserToken, notSignedIn, type Session } from "./session";
import { getTracks, toSong, toTrack, type RawTrack } from "./spotify";
import type { Song, TopSongs, User } from "../types";

const API = "https://api.spotify.com/v1";
const SPOTIFY_ID = /^[A-Za-z0-9]{22}$/;

type Options = Pick<NonNullable<Parameters<typeof requestJson>[1]>, "method" | "body" | "retries">;

/** Calls Spotify as the signed-in person. */
async function asUser<T>(session: Session, path: string, options: Options = {}): Promise<T | null> {
  const token = await getUserToken(session);
  try {
    return await requestJson<T>(`${API}${path}`, { ...options, headers: { Authorization: `Bearer ${token}` } });
  } catch (cause) {
    if (!(cause instanceof ServiceError)) throw cause;
    if (cause.httpStatus === 401) {
      session.destroy();
      throw notSignedIn("Spotify signed you out. Please sign in again.");
    }
    if (cause.httpStatus === 403) {
      session.destroy();
      throw new AppError(
        "not_allowed",
        "This Spotify account can't use the app yet. Add this account under User Management in your Spotify dashboard, then sign in again.",
      );
    }
    throw cause;
  }
}

/** The signed-in person, or null when no one is. */
export async function getUser(session: Session): Promise<User | null> {
  if (!session.access && !session.refresh) return null;
  const me = await asUser<{ display_name?: string | null; images?: { url: string }[] }>(session, "/me");
  return { name: me?.display_name || "Spotify listener", picture: me?.images?.[0]?.url ?? null };
}

/** The songs someone has played most over about six months. Check that they allowed it first. */
async function getTopSongs(session: Session): Promise<Song[]> {
  // Not retried: the home screen has other songs to show, so it shouldn't wait.
  const found = await asUser<{ items?: (RawTrack | null)[] }>(session, "/me/top/tracks?limit=20&time_range=medium_term", { retries: 0 });
  return (found?.items ?? []).filter((t) => t !== null).map((raw) => toSong(toTrack(raw)));
}

/** How many the home screen shows. */
const FEWEST = 4;

/** Well-known songs with plenty of filters and very different covers. */
export const STARTERS = [
  "0VjIjW4GlUZAMYd2vXMi3b", // Blinding Lights, The Weeknd
  "6K4t31amVTZDgR3sKmwUJJ", // The Less I Know The Better, Tame Impala
  "3OHfY25tqY28d16oZczHc8", // Kill Bill, SZA
  "6Sq7ltF9Qa7SNFBsV5Cogx", // Me Porto Bonito, Bad Bunny
];

/** Someone's own top songs, or starter songs when there aren't any to show. */
export async function topSongs(session: Session): Promise<TopSongs> {
  // Asking without permission would make Spotify refuse, and a refusal signs the person out.
  const allowed = Boolean(session.access || session.refresh) && allows(session, "user-top-read");
  if (allowed) {
    const songs = await getTopSongs(session).catch(() => []);
    if (songs.length >= FEWEST) return { source: "yours", songs, needsSignIn: false };
  }
  const starters = await getTracks(STARTERS);
  return { source: "starter", songs: [...starters.values()].map(toSong), needsSignIn: !allowed };
}

/** Makes a private playlist and fills it. */
export async function createPlaylist(session: Session, name: string, trackIds: string[]): Promise<{ url: string }> {
  if (!trackIds.every((id) => SPOTIFY_ID.test(id))) {
    throw new AppError("bad_request", "Some of those songs aren't on Spotify.");
  }
  // Not retried: a second attempt could make a second playlist.
  const playlist = await asUser<{ id: string; external_urls?: { spotify?: string } }>(session, "/me/playlists", {
    method: "POST",
    retries: 0,
    body: { name, public: false, description: "Made with Discoverify." },
  });
  if (!playlist?.id) throw new AppError("busy", "Spotify didn't make the playlist. Please try again.");

  try {
    // Replacing the contents is safe to retry, unlike adding to them.
    const filled = await asUser(session, `/playlists/${playlist.id}/items`, {
      method: "PUT",
      body: { uris: trackIds.map((id) => `spotify:track:${id}`) },
    });
    if (!filled) throw new AppError("busy", "Spotify couldn't find the new playlist.");
  } catch (cause) {
    const { code, message } = cause instanceof AppError ? cause : new AppError("busy", "Something went wrong.");
    throw new AppError(code, `"${name}" was made but left empty, so delete it before trying again. ${message}`);
  }
  return { url: playlist.external_urls?.spotify ?? `https://open.spotify.com/playlist/${playlist.id}` };
}
