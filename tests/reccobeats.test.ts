import { afterEach, expect, it, vi } from "vitest";
import { getFeatures, recommend, resolveTrack } from "@/lib/services/reccobeats";
import { resetHttp } from "@/lib/services/http";

const ids = Array.from({ length: 23 }, (_, i) => String(i).padStart(22, "a"));
const resource = (i: number) => ({
  id: "native-" + i, href: "https://open.spotify.com/track/" + ids[i],
  trackTitle: "Song " + i, artists: [{ name: "Artist" }],
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetHttp();
});

it("resolves the requested recording and uses its native ID for recommendations", async () => {
  const requests: URL[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    requests.push(new URL(url));
    return Response.json({ content: [resource(1), resource(0)] });
  });
  const seed = await resolveTrack(ids[0]);
  expect(seed?.providerId).toBe("native-0");
  const found = await recommend(seed!.providerId);
  expect(requests[0].searchParams.get("ids")).toBe(ids[0]);
  expect(requests[1].searchParams.get("seeds")).toBe("native-0");
  expect(requests[1].searchParams.get("size")).toBe("50");
  expect(found[0].song.title).toBe("Song 1");
});

it("matches sparse audio features by ID, discarding unrelated rows", async () => {
  vi.stubGlobal("fetch", async () => Response.json({ content: [
    { ...resource(2), energy: .8 }, { ...resource(0), energy: 0 }, resource(5),
  ] }));
  const { byId } = await getFeatures(ids.slice(0, 3));
  expect(byId.size).toBe(2);
  expect(byId.get(ids[0])?.energy).toBe(0);
  expect(byId.get(ids[2])?.energy).toBe(.8);
});

it("keeps successful batches when another batch fails", async () => {
  const calls: string[][] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    calls.push(new URL(url).searchParams.get("ids")!.split(","));
    if (calls.length === 1) return Response.json({ content: [resource(1)] });
    return Response.json({}, { status: 400 });
  });
  const { byId, partial } = await getFeatures([...ids, ids[0]]);
  expect(calls.map(batch => batch.length)).toEqual([20,3]);
  expect(byId.has(ids[1])).toBe(true);
  expect(partial).toBe(true);
});
