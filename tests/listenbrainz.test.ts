import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetHttp } from "@/lib/http";
import { findRecording, getDetails } from "@/lib/listenbrainz";
import nights from "./fixtures/metadata-nights.json";

/** Answers by matching part of the address. Unlisted addresses return 404. */
function serve(answers: Record<string, unknown>) {
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    calls.push(String(url));
    const key = Object.keys(answers).find((part) => String(url).includes(part));
    return new Response(JSON.stringify(key ? answers[key] : {}), { status: key ? 200 : 404 });
  });
  return calls;
}
const recording = (id: string, title: string, artist: string) => ({
  id,
  title,
  "artist-credit": [{ name: artist, joinphrase: "" }],
});

beforeEach(() => {
  resetHttp();
  vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 500 });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("findRecording", () => {
  const song = { title: "Weird Fishes / Arpeggi", artist: "Radiohead", isrc: "GBSTK0700004" };

  it("uses the recording code when there is one", async () => {
    const calls = serve({ "/isrc/GBSTK0700004": { recordings: [{ id: "a", title: "Weird Fishes/Arpeggi" }] } });
    expect(await findRecording(song)).toBe("a");
    expect(calls.some((c) => c.includes("/recording?"))).toBe(false);
  });

  it("keeps trying once a second while MusicBrainz turns requests away", async () => {
    const times: number[] = [];
    vi.stubGlobal("fetch", async () => {
      times.push(Date.now());
      return times.length < 7 ? new Response("{}", { status: 503 }) : Response.json({ recordings: [{ id: "a", title: "x" }] });
    });
    const found = findRecording(song);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await found).toBe("a");
    const gaps = times.slice(1).map((t, i) => t - times[i]);
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(1000);
    expect(Math.max(...gaps)).toBeLessThan(2500);
  });

  it("falls back to the exact title and artist, choosing the most played version", async () => {
    serve({
      "/ws/2/recording?": {
        recordings: [
          recording("live", "Weird Fishes/Arpeggi (Live)", "Radiohead"),
          recording("rare", "Weird Fishes/Arpeggi", "Radiohead"),
          recording("main", "Weird Fishes/Arpeggi", "Radiohead"),
        ],
      },
      "popularity/recording": [
        { recording_mbid: "rare", total_listen_count: 12, total_user_count: 3 },
        { recording_mbid: "main", total_listen_count: 2475053, total_user_count: 9000 },
        { recording_mbid: "live", total_listen_count: 9999999, total_user_count: 9999 },
      ],
    });
    expect(await findRecording({ ...song, isrc: null })).toBe("main");
  });

  it("never settles for the same title by someone else", async () => {
    serve({ "/ws/2/recording?": { recordings: [recording("x", "Pop Out", "Playboi Carti")] } });
    expect(await findRecording({ title: "Pop Out", artist: "Bolden", isrc: "NOPE" })).toBeNull();
  });

  it("never settles for an artist whose name only starts the same", async () => {
    serve({ "/ws/2/recording?": { recordings: [recording("x", "September", "Earth, Wind & Fire")] } });
    expect(await findRecording({ title: "September", artist: "Earth", isrc: null })).toBeNull();
  });

  it("accepts any credited artist", async () => {
    const both = {
      id: "x",
      title: "Ghost Town",
      "artist-credit": [{ name: "Kanye West", joinphrase: " feat. " }, { name: "PARTYNEXTDOOR" }],
    };
    serve({ "/ws/2/recording?": { recordings: [both] } });
    expect(await findRecording({ title: "Ghost Town", artist: "Kanye West", isrc: null })).toBe("x");
  });

  it("returns nothing when nothing is found", async () => {
    serve({ "/ws/2/recording?": { recordings: [] } });
    expect(await findRecording({ ...song, isrc: null })).toBeNull();
  });
});

describe("getDetails", () => {
  const id = "3e341bc1-16e2-43e3-adf5-d7a8c2059b0d";

  it("reads a real ListenBrainz answer", async () => {
    serve({
      "metadata/recording": nights,
      "popularity/recording": [{ recording_mbid: id, total_listen_count: 132056, total_user_count: 8000 }],
    });
    const found = (await getDetails([id])).get(id);
    expect(found).toMatchObject({
      mbid: id,
      title: "Nights",
      artist: "Frank Ocean",
      artistMbid: "e520459c-dff4-491d-a6e4-c97be35e0044",
      year: 2016,
      listeners: 8000,
    });
    expect(found?.sounds[0]).toEqual({ name: "contemporary r&b", weight: 3 });
  });

  it("uses the year a song first came out, not a later reissue's", async () => {
    const answer = structuredClone(nights) as Record<string, any>;
    answer[id].release.year = 2025;
    answer[id].recording.first_release_date = "2016-08-20";
    serve({ "metadata/recording": answer, "popularity/recording": [] });
    expect((await getDetails([id])).get(id)?.year).toBe(2016);
  });

  it("leaves out songs ListenBrainz does not know, and asks nothing for an empty list", async () => {
    const calls = serve({ "metadata/recording": {}, "popularity/recording": [] });
    expect((await getDetails([id])).size).toBe(0);
    calls.length = 0;
    expect((await getDetails([])).size).toBe(0);
    expect(calls).toEqual([]);
  });
});
