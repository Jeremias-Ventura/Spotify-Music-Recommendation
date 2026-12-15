// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useDiscovery } from "@/hooks/useDiscovery";
import type { Album, Song } from "@/lib/types";

const song = (id: string): Song => ({
  id, title: `Title ${id}`, artist: "A", album: "B", cover: null, year: 2015, spotifyUrl: "http://s",
});
const found = { status: "ok", results: ["r1", "r2", "r3"].map((id) => ({ ...song(id), match: "strong", reasons: [] })) };

const album = (id: string): Album => ({
  id, title: `Album ${id}`, artist: "A", cover: null, year: 2015, spotifyUrl: "http://s", songCount: 10,
});
const foundAlbums = { status: "ok", results: ["b1", "b2"].map((id) => ({ ...album(id), match: "strong", reasons: [] })) };

const traits = { status: "ok", sounds: [{ name: "soul", like: ["X"] }, { name: "funk", like: [] }], suggested: ["soul"], year: 2015 };
const KEY = "song-discovery-3";

/** What each search asked for, and how to change the answers. */
let searches: { songId: string; sounds: string[]; era: string }[];
let answer: { traits: () => unknown; discover: (songId: string) => Promise<Response> | Response };

/** Every request, and the answers to album ones. */
let asked: { path: string; body: Record<string, unknown> | null }[];
let albumAnswer: () => Promise<Response> | Response;
let libraryAnswer: () => Promise<Response> | Response;

let saves: { trackIds: string[]; finish: (url: string) => void }[];
let traitCalls: number;

beforeEach(() => {
  saves = [];
  traitCalls = 0;
  searches = [];
  asked = [];
  albumAnswer = () => Response.json(foundAlbums);
  libraryAnswer = () => Response.json({ saved: 1 });
  answer = { traits: () => traits, discover: () => Response.json(found) };
  sessionStorage.clear();
  vi.stubGlobal("fetch", async (path: string, init?: { body?: string }) => {
    asked.push({ path, body: init?.body ? JSON.parse(init.body) : null });
    if (path === "/api/albums/discover") return albumAnswer();
    if (path.startsWith("/api/albums?")) return Response.json({ albums: [album("seed")] });
    if (path.startsWith("/api/songs?")) return Response.json({ songs: [song("seed")] });
    if (path === "/api/me") return Response.json({ user: { name: "Jo", picture: null } });
    if (path.endsWith("/traits")) {
      traitCalls += 1;
      return Response.json(answer.traits());
    }
    if (path === "/api/discover") {
      const asked = JSON.parse(init!.body!);
      searches.push(asked);
      return answer.discover(asked.songId);
    }
    if (path === "/api/library") return libraryAnswer();
    if (path === "/api/playlists") {
      return new Promise<Response>((done) => {
        saves.push({ trackIds: JSON.parse(init!.body!).trackIds, finish: (url) => done(Response.json({ url })) });
      });
    }
    throw new Error(path);
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function start() {
  const { result } = renderHook(() => useDiscovery());
  await waitFor(() => expect(result.current.user).not.toBeNull());
  await act(() => result.current.pick(song("seed")));
  expect(result.current.results).toHaveLength(3);
  return result;
}

describe("saving", () => {
  it("makes one playlist when clicked twice", async () => {
    const result = await start();
    act(() => void (result.current.save(), result.current.save()));
    await act(async () => saves[0].finish("http://one"));
    expect(saves).toHaveLength(1);
    expect(result.current.playlistUrl).toBe("http://one");
  });

  it("does not let the list or name change while saving", async () => {
    const result = await start();
    act(() => void result.current.save());
    act(() => {
      result.current.toggleKept("r1");
      result.current.setName("Other");
    });
    expect(result.current.kept).toHaveLength(3);
    expect(result.current.name).toBe("More like Title seed");
    await act(async () => saves[0].finish("http://one"));
    expect(result.current.playlistUrl).toBe("http://one");

    act(() => result.current.toggleKept("r1"));
    expect(result.current.playlistUrl).toBeNull();
    act(() => void result.current.save());
    expect(saves[1].trackIds).toEqual(["r2", "r3"]);
  });

  it("doesn't save while the list is updating, or update the list while saving", async () => {
    const result = await start();
    let finish = () => {};
    answer.discover = () => new Promise((done) => { finish = () => done(Response.json(found)); });
    act(() => result.current.setEra("older"));
    act(() => void result.current.discover());
    await act(() => result.current.save());
    expect(saves).toHaveLength(0);
    await act(async () => finish());

    act(() => void result.current.save());
    await act(() => result.current.discover());
    expect(searches).toHaveLength(2);
    await act(async () => saves[0].finish("http://one"));
    expect(result.current.playlistUrl).toBe("http://one");
  });

  it("never links one song's playlist to another song's results", async () => {
    const result = await start();
    act(() => void result.current.save());
    await act(() => result.current.pick(song("next")));
    await act(async () => saves[0].finish("http://old"));
    expect(result.current.playlistUrl).toBeNull();
    expect(result.current.saving).toBe("idle");
  });
});

describe("picking a song", () => {
  const busy = () => Response.json({ error: "busy", message: "Busy" }, { status: 503 });

  it("shows songs straight away, using the suggested sounds", async () => {
    const result = await start();
    expect(result.current.filters).toEqual({ sounds: ["soul"], era: "any", reach: "any" });
    expect(searches).toEqual([{ songId: "seed", sounds: ["soul"], era: "any", reach: "any" }]);
    expect(result.current.outdated).toBe(false);
  });

  it("shows songs even when no sound can be suggested", async () => {
    answer.traits = () => ({ ...traits, status: "limited", suggested: [] });
    await start();
    expect(searches).toEqual([{ songId: "seed", sounds: [], era: "any", reach: "any" }]);
  });

  it("doesn't search when nothing is known about the song", async () => {
    answer.traits = () => ({ status: "no_data", sounds: [], suggested: [], year: null });
    const { result } = renderHook(() => useDiscovery());
    await act(() => result.current.pick(song("seed")));
    expect(searches).toHaveLength(0);
    expect(result.current.discovering).toBe("idle");
  });

  it("says it is finding songs the whole time, with no gap between the two steps", async () => {
    let finish = () => {};
    answer.discover = () => new Promise((done) => { finish = () => done(Response.json(found)); });
    const { result } = renderHook(() => useDiscovery());
    await act(async () => void result.current.pick(song("seed")));
    await waitFor(() => expect(searches).toHaveLength(1));
    expect([result.current.reading, result.current.discovering]).toEqual(["ready", "loading"]);
    await act(async () => finish());
    expect(result.current.discovering).toBe("ready");
  });

  it("ignores the old song's answer after changing songs", async () => {
    let finish = () => {};
    answer.discover = (songId) =>
      songId === "seed"
        ? new Promise((done) => { finish = () => done(Response.json(found)); })
        : Response.json({ status: "ok", results: [found.results[2]] });
    const { result } = renderHook(() => useDiscovery());
    await act(async () => void result.current.pick(song("seed")));
    await act(() => result.current.pick(song("next")));
    await act(async () => finish());
    expect(result.current.picked?.id).toBe("next");
    expect(result.current.results.map((r) => r.id)).toEqual(["r3"]);
  });

  it("can try again after the search fails, with the same sounds", async () => {
    answer.discover = busy;
    const { result } = renderHook(() => useDiscovery());
    await act(() => result.current.pick(song("seed")));
    expect(result.current.discovering).toBe("error");
    answer.discover = () => Response.json(found);
    await act(() => result.current.retry());
    expect(result.current.results).toHaveLength(3);
    expect(searches.map((s) => s.sounds)).toEqual([["soul"], ["soul"]]);
    expect(result.current.error).toBeNull();
  });

  it("can try again after looking the song up fails", async () => {
    answer.traits = () => { throw new Error("offline"); };
    const { result } = renderHook(() => useDiscovery());
    await act(() => result.current.pick(song("seed")));
    expect(result.current.reading).toBe("error");
    answer.traits = () => traits;
    await act(() => result.current.retry());
    expect(result.current.results).toHaveLength(3);
  });
});

describe("removing songs", () => {
  it("keeps them out when the list is updated, and forgets them with a new song", async () => {
    const result = await start();
    act(() => result.current.toggleKept("r1"));
    act(() => result.current.setEra("older"));
    await act(() => result.current.discover());
    expect(searches[1].era).toBe("older");
    expect(result.current.kept.map((r) => r.id)).toEqual(["r2", "r3"]);
    await act(() => result.current.pick(song("next")));
    expect(result.current.kept).toHaveLength(3);
  });
});

describe("coming back from signing in", () => {
  const saved = { mode: "songs", picked: song("seed"), filters: { sounds: ["soul"], era: "older", reach: "any" }, discovery: null, removed: [], name: "Mine" };
  const comeBack = async (data: unknown, key = KEY) => {
    sessionStorage.setItem(key, typeof data === "string" ? data : JSON.stringify(data));
    const { result } = renderHook(() => useDiscovery());
    await waitFor(() => expect(result.current.user).not.toBeNull());
    return result;
  };

  it("looks the song up again when that had not finished", async () => {
    const result = await comeBack({ ...saved, traits: null });
    await waitFor(() => expect(result.current.results).toHaveLength(3));
    expect(result.current.traits).toEqual(traits);
    expect(traitCalls).toBe(1);
  });

  it("searches again, with the same choices, when the songs had not arrived", async () => {
    const result = await comeBack({ ...saved, traits });
    await waitFor(() => expect(result.current.results).toHaveLength(3));
    expect(traitCalls).toBe(0);
    expect(searches).toEqual([{ songId: "seed", ...saved.filters }]);
    expect(result.current.name).toBe("Mine");
  });

  it("restores the results without searching again", async () => {
    const result = await comeBack({ ...saved, traits, used: saved.filters, discovery: found, removed: ["r1"] });
    expect(result.current.kept.map((r) => r.id)).toEqual(["r2", "r3"]);
    expect(result.current.name).toBe("Mine");
    expect(result.current.outdated).toBe(false);
    expect(searches).toHaveLength(0);
  });

  it("ignores data it can't read, or saved by an older version", async () => {
    expect((await comeBack("{oops")).current.picked).toBeNull();
    cleanup();
    const old = { ...saved, song: saved.picked, traits, discovery: found };
    expect((await comeBack(old, "song-discovery-2")).current.picked).toBeNull();
  });
});

it("says when the results no longer match the filters", async () => {
  const result = await start();
  expect(result.current.outdated).toBe(false);
  act(() => result.current.setEra("older"));
  expect(result.current.outdated).toBe(true);
  act(() => result.current.setEra("any"));
  expect(result.current.outdated).toBe(false);
});

describe("albums", () => {
  const startAlbums = async () => {
    const { result } = renderHook(() => useDiscovery());
    await waitFor(() => expect(result.current.user).not.toBeNull());
    act(() => result.current.setMode("albums"));
    return result;
  };

  it("starts with songs", async () => {
    expect((await start()).current.mode).toBe("songs");
  });

  it("finds and matches albums", async () => {
    const result = await startAlbums();
    act(() => result.current.setQuery("x y"));
    await act(() => result.current.search());
    expect(result.current.found.map((a) => a.id)).toEqual(["seed"]);
    await act(() => result.current.pick(result.current.found[0]));
    expect(result.current.results.map((a) => a.id)).toEqual(["b1", "b2"]);
    expect(asked.slice(1)).toEqual([
      { path: "/api/albums?q=x%20y", body: null },
      { path: "/api/albums/seed/traits", body: null },
      { path: "/api/albums/discover", body: { albumId: "seed", sounds: ["soul"], era: "any", reach: "any" } },
    ]);
  });

  it("adds each album to the library on its own, once", async () => {
    const result = await startAlbums();
    await act(() => result.current.pick(album("seed")));
    let finish = () => {};
    libraryAnswer = () => new Promise((done) => { finish = () => done(Response.json({ saved: 1 })); });
    act(() => void (result.current.addAlbum("b2"), result.current.addAlbum("b2")));
    expect(result.current.added).toEqual({ b2: "loading" });
    await act(async () => finish());
    expect(result.current.added).toEqual({ b2: "ready" });
    await act(() => result.current.addAlbum("b2"));
    expect(asked.filter((a) => a.path === "/api/library").map((a) => a.body)).toEqual([{ albumIds: ["b2"] }]);
  });

  it("keeps albums marked as added when the list is refined, and forgets them with a new album", async () => {
    const result = await startAlbums();
    await act(() => result.current.pick(album("seed")));
    await act(() => result.current.addAlbum("b1"));
    act(() => result.current.setEra("older"));
    await act(() => result.current.discover());
    expect(result.current.added).toEqual({ b1: "ready" });
    await act(() => result.current.pick(album("next")));
    expect(result.current.added).toEqual({});
  });

  it("asks to sign in when adding fails for that reason, and lets the album be tried again", async () => {
    const result = await startAlbums();
    await act(() => result.current.pick(album("seed")));
    libraryAnswer = () => Response.json({ error: "not_signed_in", message: "Sign in again" }, { status: 401 });
    await act(() => result.current.addAlbum("b1"));
    expect(result.current).toMatchObject({ added: { b1: "error" }, user: null, error: { error: "not_signed_in" } });
    libraryAnswer = () => Response.json({ saved: 1 });
    await act(() => result.current.addAlbum("b1"));
    expect(result.current.added).toEqual({ b1: "ready" });
    expect(result.current.error).toBeNull();
  });

  it("ignores an answer for an album that is no longer on screen", async () => {
    const result = await startAlbums();
    await act(() => result.current.pick(album("seed")));
    let finish = () => {};
    libraryAnswer = () => new Promise((done) => { finish = () => done(Response.json({ saved: 1 })); });
    act(() => void result.current.addAlbum("b1"));
    await act(() => result.current.pick(album("next")));
    await act(async () => finish());
    expect(result.current.added).toEqual({});
  });

  it("starts over when switching, but keeps what was typed", async () => {
    const result = await start();
    act(() => result.current.setQuery("typed"));
    act(() => result.current.setMode("albums"));
    expect(result.current).toMatchObject({ mode: "albums", picked: null, found: [], results: [], query: "typed", discovering: "idle", searching: "idle" });
    act(() => result.current.setMode("albums"));
    expect(result.current.mode).toBe("albums");
  });

  it("ignores answers that arrive after switching", async () => {
    const result = await startAlbums();
    let finish = () => {};
    albumAnswer = () => new Promise((done) => { finish = () => done(Response.json(foundAlbums)); });
    await act(async () => void result.current.pick(album("seed")));
    await waitFor(() => expect(result.current.discovering).toBe("loading"));
    act(() => result.current.setQuery("x"));
    let searching: Promise<void> | undefined;
    act(() => { searching = result.current.search(); });
    act(() => result.current.setMode("songs"));
    await act(async () => { finish(); await searching; });
    expect(result.current).toMatchObject({ mode: "songs", results: [], found: [], discovering: "idle" });
  });

  it("comes back from signing in to the same album", async () => {
    sessionStorage.setItem(KEY, JSON.stringify({
      mode: "albums", picked: album("seed"), traits, filters: { sounds: [], era: "any", reach: "any" }, used: null, discovery: null, removed: [], name: "Mine",
      added: { b1: "ready", b2: "loading" },
    }));
    const { result } = renderHook(() => useDiscovery());
    await waitFor(() => expect(result.current.results).toHaveLength(2));
    expect(result.current).toMatchObject({ mode: "albums", name: "Mine", added: { b1: "ready" } });
  });
});
