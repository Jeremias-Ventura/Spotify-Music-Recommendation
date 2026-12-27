// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useDiscovery } from "@/hooks/useDiscovery";
import { emptyFilters, type Song, type SongFilters } from "@/lib/types";

const song = (id: string): Song => ({
  id, title: `Title ${id}`, artist: "A", album: "B", cover: `cover-${id}`, year: 2015, spotifyUrl: "http://s",
});
const found = { status: "ok", results: ["r1", "r2", "r3"].map((id) => ({ ...song(id), score: 1, recordingKey: id, reasons: [] })) };

const KEY = "song-discovery-6";
const selection = { ...emptyFilters(), genre: ["soul"] };
const songTraits = { status: "ok", suggested: selection, options: {} };

/** What each search asked for, and how to change the answers. */
let searches: { songId: string; filters: SongFilters }[];
let answer: { traits: () => unknown; discover: (songId: string) => Promise<Response> | Response };

/** Every request. */
let asked: { path: string; body: Record<string, unknown> | null }[];

let saves: { trackIds: string[]; finish: (url: string) => void }[];
let traitCalls: number;

beforeEach(() => {
  saves = [];
  traitCalls = 0;
  searches = [];
  asked = [];
  answer = { traits: () => songTraits, discover: () => Response.json(found) };
  sessionStorage.clear();
  vi.stubGlobal("fetch", async (path: string, init?: { body?: string }) => {
    asked.push({ path, body: init?.body ? JSON.parse(init.body) : null });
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
  expect(searches).toHaveLength(1);
  expect(result.current.results).toHaveLength(3);
  act(() => found.results.forEach(item => result.current.toggleKept(item)));
  return result;
}

describe("saving", () => {
  it("collects more than ten songs across rankings and caps the draft at twenty", async () => {
    const result = await start();
    for (let batch = 0; batch < 2; batch++) {
      const results = Array.from({ length: 10 }, (_, i) => {
        const id = `batch-${batch}-${i}`;
        return { ...found.results[0], id, recordingKey: id };
      });
      answer.discover = () => Response.json({ status: "ok", results });
      await act(() => result.current.updateSelection({ ...selection, vibe: [String(batch)] }));
      act(() => results.forEach(track => result.current.toggleKept(track)));
    }
    expect(result.current.kept).toHaveLength(20);
    expect(result.current.kept[0].id).toBe("r1");
    expect(result.current.kept.at(-1)?.id).toBe("batch-1-6");
  });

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
      result.current.toggleKept(found.results[0]);
      result.current.setName("Other");
    });
    expect(result.current.kept).toHaveLength(3);
    expect(result.current.name).toBe("Songs Like Title seed");
    await act(async () => saves[0].finish("http://one"));
    expect(result.current.playlistUrl).toBe("http://one");

    act(() => result.current.toggleKept(found.results[0]));
    expect(result.current.playlistUrl).toBeNull();
    act(() => void result.current.save());
    expect(saves[1].trackIds).toEqual(["r2", "r3"]);
  });

  it("starts a new playlist for each song", async () => {
    const result = await start();
    act(() => result.current.setName("Favorites"));
    await act(() => result.current.pick(song("next")));
    expect(result.current).toMatchObject({ kept: [], name: "Songs Like Title next", playlistUrl: null, saving: "idle" });
    act(() => result.current.toggleKept(found.results[1]));
    act(() => result.current.toggleKept(found.results[1]));
    expect(result.current).toMatchObject({ kept: [], name: "Songs Like Title next" });
  });

  it("brings a song's own playlist back when it is chosen again", async () => {
    const result = await start();
    act(() => result.current.setName("Favorites"));
    act(() => result.current.clear());
    await act(() => result.current.pick(song("next")));
    act(() => result.current.toggleKept(found.results[1]));
    await act(() => result.current.pick(song("seed")));
    expect(result.current.name).toBe("Favorites");
    expect(result.current.kept.map((k) => k.id)).toEqual(["r1", "r2", "r3"]);
    await act(() => result.current.pick(song("next")));
    expect(result.current.kept.map((k) => k.id)).toEqual(["r2"]);
  });

  it("remembers a playlist was created, so it can't be made twice by leaving and coming back", async () => {
    const result = await start();
    act(() => void result.current.save());
    await act(() => result.current.pick(song("next")));
    await act(async () => saves[0].finish("http://one"));
    expect(result.current).toMatchObject({ playlistUrl: null, saving: "idle" });
    await act(() => result.current.pick(song("seed")));
    expect(result.current).toMatchObject({ playlistUrl: "http://one", saving: "ready" });
  });

  it("shows the link when someone leaves and is back before the playlist is ready", async () => {
    const result = await start();
    act(() => void result.current.save());
    await act(() => result.current.pick(song("next")));
    await act(() => result.current.pick(song("seed")));
    await act(async () => saves[0].finish("http://one"));
    expect(result.current).toMatchObject({ playlistUrl: "http://one", saving: "ready" });
  });

  it("leaves guests out of the automatic name", async () => {
    const { result } = renderHook(() => useDiscovery());
    await act(() => result.current.pick({ ...song("x"), title: "Pudgy (with Lil Uzi Vert)" }));
    expect(result.current.name).toBe("Songs Like Pudgy");
    await act(() => result.current.pick({ ...song("y"), title: "Without Me (Live)" }));
    expect(result.current.name).toBe("Songs Like Without Me (Live)");
  });

  it("keeps the draft on a failed save", async () => {
    const result = await start();
    vi.stubGlobal("fetch", async () => Response.json({ error: "busy", message: "Offline" }, { status: 503 }));
    await act(() => result.current.save());
    expect(result.current.kept).toHaveLength(3);
    expect(result.current.saving).toBe("error");
  });
});

describe("song filters", () => {
  it("finds songs from the suggestions straight away, then again after each change", async () => {
    const { result } = renderHook(() => useDiscovery());
    await act(() => result.current.pick(song("seed")));
    expect(result.current.selection).toEqual(selection);
    expect(searches).toEqual([{ songId: "seed", filters: selection }]);
    const changed = { ...selection, vibe: ["chill"] };
    await act(() => result.current.updateSelection(changed));
    expect(searches[1]).toEqual({ songId: "seed", filters: changed });
    expect(result.current.kept).toEqual([]);
    expect(result.current.results).toHaveLength(3);
  });

  it("never searches a song with no suggestions until a filter is chosen", async () => {
    answer.traits = () => ({ ...songTraits, suggested: emptyFilters() });
    const { result } = renderHook(() => useDiscovery());
    await act(() => result.current.pick(song("seed")));
    expect(result.current.reading).toBe("ready");
    expect(searches).toHaveLength(0);
    await act(() => result.current.updateSelection(selection));
    expect(searches).toHaveLength(1);
  });

  it("clears results without a POST and ignores in-flight results", async () => {
    const result = await start();
    let finish = () => {};
    answer.discover = () => new Promise(done => { finish = () => done(Response.json(found)); });
    act(() => void result.current.updateSelection({ ...selection, energy: ["mellow"] }));
    await act(() => result.current.updateSelection(emptyFilters()));
    await act(async () => finish());
    expect(result.current.results).toEqual([]);
    expect(result.current.kept).toHaveLength(3);
    expect(result.current.discovering).toBe("idle");
    expect(searches).toHaveLength(2);
    answer.discover = () => Response.json(found);
    await act(() => result.current.updateSelection(selection));
    expect(result.current.results).toHaveLength(3);
  });

  it("ignores late responses after switching songs", async () => {
    const result = await start();
    let finish = () => {};
    answer.discover = () => new Promise(done => { finish = () => done(Response.json(found)); });
    act(() => void result.current.updateSelection({ ...selection, energy: ["mellow"] }));
    answer.discover = () => Response.json({ status: "ok", results: [found.results[2]] });
    await act(() => result.current.pick(song("next")));
    await act(async () => finish());
    expect(result.current.picked?.id).toBe("next");
    expect(result.current.results.map((r) => r.id)).toEqual(["r3"]);
  });

  it("can retry both stages", async () => {
    answer.traits = () => { throw new Error("offline"); };
    const { result } = renderHook(() => useDiscovery());
    await act(() => result.current.pick(song("seed")));
    expect(result.current.reading).toBe("error");
    answer.traits = () => songTraits;
    answer.discover = () => Response.json({ error: "busy", message: "Busy" }, { status: 503 });
    await act(() => result.current.retry());
    expect(result.current).toMatchObject({ reading: "ready", discovering: "error" });
    answer.discover = () => Response.json(found);
    await act(() => result.current.retry());
    expect(traitCalls).toBe(2);
    expect(result.current.results).toHaveLength(3);
    expect(result.current.error).toBeNull();
  });
});

describe("searching while typing", () => {
  const lookups = () => asked.filter((a) => a.path.startsWith("/api/songs?")).map((a) => a.path);
  const type = async (result: { current: ReturnType<typeof useDiscovery> }, text: string, wait: number) => {
    act(() => result.current.setQuery(text));
    await act(() => vi.advanceTimersByTimeAsync(wait));
  };
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("waits for a pause, then searches once", async () => {
    const { result } = renderHook(() => useDiscovery());
    await type(result, "bi", 100);
    await type(result, "bill", 100);
    expect(lookups()).toEqual([]);
    await type(result, "bill ", 400);
    expect(lookups()).toEqual(["/api/songs?q=bill"]);
    expect(result.current.found).toHaveLength(1);
  });

  it("does not search twice when Enter is pressed first", async () => {
    const { result } = renderHook(() => useDiscovery());
    await type(result, "bill", 50);
    await act(() => result.current.search());
    await act(() => vi.advanceTimersByTimeAsync(400));
    expect(lookups()).toHaveLength(1);
  });

  it("clears the list when the text is too short to search", async () => {
    const { result } = renderHook(() => useDiscovery());
    await type(result, "bill", 400);
    await type(result, "b", 400);
    expect(result.current).toMatchObject({ found: [], searching: "idle" });
    expect(lookups()).toHaveLength(1);
  });

  it("clears what was typed once a song is chosen", async () => {
    const { result } = renderHook(() => useDiscovery());
    await type(result, "bill", 400);
    await act(() => result.current.pick(song("seed")));
    expect(result.current).toMatchObject({ query: "", found: [] });
  });
});

describe("coming back from signing in", () => {
  const saved = { picked: song("seed"), selection, songTraits,
    discovery: null, kept: [found.results[1]], name: "Mine" };
  const comeBack = async (data: unknown, key = KEY) => {
    sessionStorage.setItem(key, typeof data === "string" ? data : JSON.stringify(data));
    const { result } = renderHook(() => useDiscovery());
    await waitFor(() => expect(result.current.user).not.toBeNull());
    return result;
  };

  it("finds the songs again when they had not arrived", async () => {
    const result = await comeBack(saved);
    expect(result.current.selection).toEqual(selection);
    expect(result.current.kept).toEqual(saved.kept);
    expect(traitCalls).toBe(0);
    expect(searches).toEqual([{ songId: "seed", filters: selection }]);
  });
  it("retries an incomplete trait lookup", async () => {
    const result = await comeBack({ ...saved, songTraits: null });
    await waitFor(() => expect(result.current.songTraits).toEqual(songTraits));
    expect(traitCalls).toBe(1);
  });
  it("asks for nothing when no filters are chosen", async () => {
    await comeBack({ ...saved, selection: emptyFilters() });
    expect(searches).toEqual([]);
  });
  it("restores results and added items independently", async () => {
    const result = await comeBack({ ...saved, discovery: found });
    expect(result.current.kept).toEqual(saved.kept);
    expect(result.current.results).toHaveLength(3);
    expect(searches).toEqual([]);
  });
  it("keeps the playlists of other songs too", async () => {
    const other = { kept: [found.results[2]], name: "Other", playlistUrl: null };
    const result = await comeBack({ ...saved, discovery: found, drafts: [["other", other]] });
    await act(() => result.current.pick(song("other")));
    expect(result.current).toMatchObject({ name: "Other", kept: other.kept });
    await act(() => result.current.pick(song("seed")));
    expect(result.current).toMatchObject({ name: "Mine", kept: saved.kept });
  });
  it("ignores malformed or old snapshots", async () => {
    expect((await comeBack("{oops")).current.picked).toBeNull();
    cleanup();
    expect((await comeBack(saved, "song-discovery-5")).current.picked).toBeNull();
  });
});
