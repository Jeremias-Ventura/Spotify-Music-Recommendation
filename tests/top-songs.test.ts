import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetHttp } from "@/lib/services/http";
import type { Session } from "@/lib/services/session";
import { resetSpotify } from "@/lib/services/spotify";
import { STARTERS, topSongs } from "@/lib/services/account";

const raw = (id: string) => ({
  id, name: `Song ${id}`, artists: [{ id: "x", name: "A" }],
  album: { id: "y", name: "B", release_date: "2020-01-01", images: [{ url: "big" }, { url: "medium" }] },
});
const session = (scope?: string) => ({
  access: "a", refresh: "r", until: Date.now() + 3600_000, scope, save: vi.fn(async () => {}), destroy: vi.fn(),
}) as unknown as Session & { destroy: ReturnType<typeof vi.fn> };
const signedOut = () => ({ save: vi.fn(async () => {}), destroy: vi.fn() }) as unknown as Session;

let calls: string[];
let mine: () => Response;

beforeEach(() => {
  resetHttp();
  resetSpotify();
  calls = [];
  mine = () => Response.json({ items: Array.from({ length: 20 }, (_, i) => raw(`mine-${i}`)) });
  vi.stubEnv("SPOTIFY_CLIENT_ID", "id");
  vi.stubEnv("SPOTIFY_CLIENT_SECRET", "secret");
  vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 500 });
  vi.stubGlobal("fetch", async (input: string) => {
    const url = new URL(input);
    if (url.host === "accounts.spotify.com") return Response.json({ access_token: "t", expires_in: 3600 });
    calls.push(url.pathname);
    if (url.pathname === "/v1/me/top/tracks") return mine();
    return Response.json({ tracks: url.searchParams.get("ids")!.split(",").map(raw) });
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("topSongs", () => {
  it("gives the signed-in person's own songs", async () => {
    const answer = await topSongs(session("user-top-read"));
    expect(answer).toMatchObject({ source: "yours", needsSignIn: false });
    expect(answer.songs).toHaveLength(20);
    expect(answer.songs[0]).toEqual({
      id: "mine-0", title: "Song mine-0", artist: "A", album: "B", cover: "medium", year: 2020,
      spotifyUrl: "https://open.spotify.com/track/mine-0",
    });
  });

  it("gives starter songs to people who aren't signed in", async () => {
    const answer = await topSongs(signedOut());
    expect(answer).toMatchObject({ source: "starter", needsSignIn: true });
    expect(answer.songs.map((s) => s.id)).toEqual(STARTERS);
    expect(calls).toEqual(["/v1/tracks"]);
  });

  it("does not ask Spotify, or sign anyone out, when the sign-in is from before top songs", async () => {
    const old = session("playlist-modify-private user-library-modify");
    expect(await topSongs(old)).toMatchObject({ source: "starter", needsSignIn: true });
    expect(calls).toEqual(["/v1/tracks"]);
    expect(old.destroy).not.toHaveBeenCalled();
  });

  it("falls back to starters for a new account with too few songs", async () => {
    mine = () => Response.json({ items: [raw("only")] });
    expect(await topSongs(session("user-top-read"))).toMatchObject({ source: "starter", needsSignIn: false });
  });

  it("falls back to starters when Spotify fails", async () => {
    mine = () => new Response("{}", { status: 500 });
    expect(await topSongs(session("user-top-read"))).toMatchObject({ source: "starter", needsSignIn: false });
  });
});
