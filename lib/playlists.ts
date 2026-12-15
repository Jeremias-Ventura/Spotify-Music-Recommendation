import { AppError } from "./errors";
import { requestJson, ServiceError } from "./http";
import { allows, getUserToken, notSignedIn, type Session } from "./session";
import type { User } from "./types";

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

/** Makes a private playlist and fills it. */
export async function createPlaylist(session: Session, name: string, trackIds: string[]): Promise<{ url: string }> {
  if (!trackIds.every((id) => SPOTIFY_ID.test(id))) {
    throw new AppError("bad_request", "Some of those songs aren't on Spotify.");
  }
  // Not retried: a second attempt could make a second playlist.
  const playlist = await asUser<{ id: string; external_urls?: { spotify?: string } }>(session, "/me/playlists", {
    method: "POST",
    retries: 0,
    body: { name, public: false, description: "Found with song discovery." },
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

/** Adds albums to the signed-in person's library. Saving an album twice changes nothing, so this is safe to retry. */
export async function saveAlbums(session: Session, albumIds: string[]): Promise<{ saved: number }> {
  if (!albumIds.every((id) => SPOTIFY_ID.test(id))) {
    throw new AppError("bad_request", "Some of those albums aren't on Spotify.");
  }
  if (!allows(session, "user-library-modify")) {
    throw notSignedIn("Sign in to Spotify again to let the app save albums to your library.");
  }
  const uris = albumIds.map((id) => `spotify:album:${id}`).join(",");
  await asUser(session, `/me/library?${new URLSearchParams({ uris })}`, { method: "PUT" });
  return { saved: albumIds.length };
}
