import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { resetHttp } from "@/lib/services/http";
import { getArtistGenres, getTracks, resetSpotify } from "@/lib/services/spotify";

let calls: string[];
let reply: (ids: string[]) => Response;

const artist = (id: string) => ({ id, name: id, genres: [`${id} sound`] });

beforeEach(() => {
  resetHttp();
  resetSpotify();
  calls = [];
  reply = (ids) => Response.json({ artists: ids.map(artist) });
  vi.stubEnv("SPOTIFY_CLIENT_ID", "id");
  vi.stubEnv("SPOTIFY_CLIENT_SECRET", "secret");
  vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 500 });
  vi.stubGlobal("fetch", async (url: string) => {
    if (String(url).includes("accounts.spotify.com")) return Response.json({ access_token: "t", expires_in: 3600 });
    calls.push(String(url));
    return reply(new URL(url).searchParams.get("ids")!.split(","));
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("asks once for several artists, then remembers them", async () => {
  expect((await getArtistGenres(["a", "b", "a"])).get("a")).toEqual(["a sound"]);
  await getArtistGenres(["b"]);
  expect(calls).toHaveLength(1);
  expect([...(await getArtistGenres(["a", "c"])).keys()]).toEqual(["a", "c"]);
  expect(calls).toHaveLength(2);
  expect(calls[1]).not.toContain("a%2C");
});

it("asks for nothing when there is no one to ask about", async () => {
  expect((await getArtistGenres([])).size).toBe(0);
  expect(calls).toHaveLength(0);
});

it("never asks for more than 50", async () => {
  await getArtistGenres(Array.from({ length: 60 }, (_, i) => `a${i}`));
  expect(new URL(calls[0]).searchParams.get("ids")!.split(",")).toHaveLength(50);
});

it("copes when Spotify no longer lists genres", async () => {
  reply = (ids) => Response.json({ artists: [...ids.map((id) => ({ id, name: id })), null] });
  expect((await getArtistGenres(["a"])).get("a")).toEqual([]);
});

it.each([403, 503])("returns what it already knows when Spotify answers %i", async (status) => {
  await getArtistGenres(["a"]);
  reply = () => new Response("{}", { status });
  const found = await getArtistGenres(["a", "b"]);
  expect([...found.keys()]).toEqual(["a"]);
  reply = (ids) => Response.json({ artists: ids.map(artist) });
  expect((await getArtistGenres(["b"])).has("b")).toBe(true);
});

it("asks for more than 50 songs in batches, and keeps what it can when one fails", async () => {
  const song = (id: string) => ({ id, name: id, artists: [{ id: "x", name: "X" }], album: { name: "B" } });
  reply = (ids) => (ids.includes("t60") ? new Response("{}", { status: 400 }) : Response.json({ tracks: ids.map(song) }));
  const found = await getTracks(Array.from({ length: 120 }, (_, i) => `t${i}`));
  expect(calls).toHaveLength(3);
  expect(found.size).toBe(70);
  await expect(getTracks(["t60"])).rejects.toThrow();
});
