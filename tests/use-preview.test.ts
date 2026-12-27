// @vitest-environment happy-dom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { usePreview } from "@/hooks/usePreview";
import { loadPlayerApi, type Controller, type PlayerApi } from "@/lib/services/spotify-player";

vi.mock("@/lib/services/spotify-player", () => ({ loadPlayerApi: vi.fn() }));

const uri = (id: string) => `spotify:track:${id}`;

/** Stands in for Spotify's player: remembers what it was told, and can report back. */
let told: string[];
let made: { options: { uri: string }; ready: () => void }[];
let report: Record<string, (event: { data: Record<string, unknown> }) => void>;
const api: PlayerApi = {
  createController(_element, options, callback) {
    const controller = new Proxy({} as Controller, {
      get: (_, method: string) => method === "addListener"
        ? (name: string, heard: (typeof report)[string]) => { report[name] = heard; }
        : (...args: string[]) => void told.push([method, ...args].join(" ")),
    });
    made.push({ options, ready: () => callback(controller) });
  },
};
const update = (id: string, data: object = {}) =>
  act(() => report.playback_update({ data: { playingURI: uri(id), isPaused: false, isBuffering: false, duration: 30_000, position: 1000, ...data } }));

beforeEach(() => {
  told = [];
  made = [];
  report = {};
  vi.useFakeTimers();
  vi.mocked(loadPlayerApi).mockReset().mockResolvedValue(api);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

async function playing(id = "a") {
  const { result } = renderHook(() => usePreview());
  act(() => result.current.host(document.createElement("div")));
  await act(() => result.current.toggle(id));
  act(() => made[0].ready());
  update(id);
  return result;
}

describe("usePreview", () => {
  it("loads Spotify's player only when a song is played", async () => {
    const { result } = renderHook(() => usePreview());
    act(() => result.current.host(document.createElement("div")));
    expect(loadPlayerApi).not.toHaveBeenCalled();
    await act(() => result.current.toggle("a"));
    expect(result.current).toMatchObject({ id: "a", state: "loading" });
    act(() => made[0].ready());
    expect(made[0].options.uri).toBe(uri("a"));
    expect(told).toEqual(["play"]);
    update("a");
    expect(result.current.state).toBe("playing");
  });

  it("pauses and resumes the same song", async () => {
    const result = await playing();
    await act(() => result.current.toggle("a"));
    expect(told.at(-1)).toBe("pause");
    update("a", { isPaused: true });
    expect(result.current.state).toBe("paused");
    await act(() => result.current.toggle("a"));
    expect(told.at(-1)).toBe("resume");
  });

  it("plays from the start once a preview has finished", async () => {
    const result = await playing();
    // Spotify never says a finished preview is paused.
    update("a", { position: 30_000 });
    expect(result.current.state).toBe("paused");
    await act(() => result.current.toggle("a"));
    expect(told.at(-1)).toBe("restart");
  });

  it("switches songs in the same player, and ignores news about the old one", async () => {
    const result = await playing();
    await act(() => result.current.toggle("b"));
    expect(told.slice(-2)).toEqual([`loadEntity ${uri("b")}`, "play"]);
    update("a", { isPaused: true });
    expect(result.current).toMatchObject({ id: "b", state: "loading" });
    update("b");
    expect(result.current.state).toBe("playing");
    expect(made).toHaveLength(1);
  });

  it("plays the newest choice when songs are clicked before the player is ready", async () => {
    const { result } = renderHook(() => usePreview());
    act(() => result.current.host(document.createElement("div")));
    await act(async () => void (result.current.toggle("a"), result.current.toggle("b")));
    act(() => made[0].ready());
    expect(made).toHaveLength(1);
    expect(told).toEqual([`loadEntity ${uri("b")}`, "play"]);
  });

  it("closes for good, even while the player is loading", async () => {
    const result = await playing();
    act(() => result.current.close());
    expect(told.at(-1)).toBe("destroy");
    expect(result.current).toMatchObject({ id: null, state: "idle" });

    await act(() => result.current.toggle("b"));
    act(() => result.current.close());
    told = [];
    act(() => made[1].ready());
    expect(told).toEqual(["destroy"]);
  });

  it("stops waiting when Spotify has no preview, so its own message can be read", async () => {
    const { result } = renderHook(() => usePreview());
    act(() => result.current.host(document.createElement("div")));
    await act(() => result.current.toggle("a"));
    act(() => made[0].ready());
    act(() => void vi.advanceTimersByTime(10_000));
    expect(result.current).toMatchObject({ id: "a", state: "paused" });
  });

  it("says so when the player can't be loaded, and can try again", async () => {
    vi.mocked(loadPlayerApi).mockRejectedValueOnce(new Error("blocked"));
    const { result } = renderHook(() => usePreview());
    act(() => result.current.host(document.createElement("div")));
    await act(() => result.current.toggle("a"));
    expect(result.current).toMatchObject({ id: "a", state: "failed" });
    await act(() => result.current.toggle("a"));
    expect(made).toHaveLength(1);
    expect(result.current.state).toBe("loading");
  });

  it("starts a chosen song, and never pauses one that is already playing", async () => {
    const { result } = renderHook(() => usePreview());
    act(() => result.current.host(document.createElement("div")));
    await act(() => result.current.play("a"));
    act(() => made[0].ready());
    update("a");
    expect(result.current).toMatchObject({ id: "a", state: "playing" });
    await act(() => result.current.play("a"));
    expect(told).toEqual(["play"]);
    await act(() => result.current.play("b"));
    expect(told.slice(-2)).toEqual([`loadEntity ${uri("b")}`, "play"]);
  });

  it("stays quiet when a song nobody pressed play on can't be loaded", async () => {
    vi.mocked(loadPlayerApi).mockRejectedValue(new Error("blocked"));
    const { result } = renderHook(() => usePreview());
    act(() => result.current.host(document.createElement("div")));
    await act(() => result.current.play("a"));
    expect(result.current).toMatchObject({ id: null, state: "idle" });
    await act(() => result.current.toggle("a"));
    expect(result.current).toMatchObject({ id: "a", state: "failed" });
  });

  it("puts the player away when a song that started by itself ends", async () => {
    const { result } = renderHook(() => usePreview());
    act(() => result.current.host(document.createElement("div")));
    await act(() => result.current.play("a"));
    act(() => made[0].ready());
    update("a");
    update("a", { position: 30_000 });
    expect(told.at(-1)).toBe("destroy");
    expect(result.current).toMatchObject({ id: null, state: "idle" });
  });
});
