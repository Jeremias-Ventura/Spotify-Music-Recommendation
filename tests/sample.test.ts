import { describe, expect, it } from "vitest";
import { sampleAlbumDiscover, sampleAlbumSearch, sampleDiscover, sampleSearch, sampleTraits } from "@/lib/sample";
import type { Filters } from "@/lib/types";

const anything: Filters = { sounds: [], era: "any", reach: "any" };
const idOf = (title: string) => {
  const song = sampleSearch("").find((s) => s.title.includes(title));
  if (!song) throw new Error(`no sample song called ${title}`);
  return song.id;
};

describe("sample data reaches every state the interface has to show", () => {
  it("ok", () => {
    const id = idOf("Good match");
    expect(sampleTraits(id)).toMatchObject({ status: "ok" });
    expect(sampleTraits(id).sounds.length).toBeGreaterThan(3);
    expect(sampleTraits(id).sounds[0].like.length).toBeGreaterThan(0);
    expect(sampleTraits(id).suggested).toHaveLength(2);
    const found = sampleDiscover(id, { ...anything, sounds: ["shoegaze"] });
    expect(found.status).toBe("ok");
    expect(found.results.filter((r) => r.match === "strong").length).toBeGreaterThanOrEqual(5);
    expect(found.results[0].reasons).toContain("Shares shoegaze");
    expect(found.results.filter((r) => r.reasons.includes("Same artist"))).toHaveLength(2);
  });

  it("limited, mostly close matches", () => {
    const found = sampleDiscover(idOf("Mostly close"), anything);
    expect(found.status).toBe("limited");
    const close = found.results.filter((r) => r.match === "close").length;
    expect(close).toBeGreaterThan(found.results.length / 2);
  });

  it("no data for the song", () => {
    const id = idOf("No data");
    expect(sampleTraits(id)).toEqual({ status: "no_data", sounds: [], suggested: [], year: null });
    expect(sampleDiscover(id, anything)).toEqual({ status: "no_data", results: [] });
  });

  it("song found, but no sounds to choose from", () => {
    expect(sampleTraits(idOf("No sounds"))).toMatchObject({ status: "limited", sounds: [], suggested: [] });
  });

  it("little known song, with sounds to choose from but none suggested", () => {
    const id = idOf("Hidden gem");
    expect(sampleTraits(id)).toMatchObject({ status: "limited", suggested: [] });
    expect(sampleTraits(id).sounds.length).toBeGreaterThan(2);
    const found = sampleDiscover(id, { ...anything, sounds: ["latin"] });
    expect(found.status).toBe("limited");
    expect(found.results.every((r) => r.match === "close")).toBe(true);
    expect(found.results[0].reasons).toEqual(["Matches latin", "From a similar artist"]);
  });

  it("services unavailable", () => {
    expect(() => sampleDiscover(idOf("Service busy"), anything)).toThrow(
      expect.objectContaining({ code: "busy" }),
    );
    expect(() => sampleDiscover(idOf("Limit reached"), anything)).toThrow(
      expect.objectContaining({ code: "quota_exceeded" }),
    );
  });

  it("a search with no results", () => {
    expect(sampleSearch("nothing")).toEqual([]);
  });
});

describe("sample albums", () => {
  it("offer the same states as sample songs", () => {
    expect(sampleAlbumSearch("").map((a) => a.id)).toEqual(sampleSearch("").map((s) => s.id));
    expect(sampleAlbumSearch("nothing")).toEqual([]);
    for (const { id, songCount } of sampleAlbumSearch("")) {
      expect(songCount).toBeGreaterThan(3);
      if (id === "sample-busy" || id === "sample-quota") {
        expect(() => sampleAlbumDiscover(id, anything)).toThrow();
        continue;
      }
      expect(sampleAlbumDiscover(id, anything).status).toBe(sampleDiscover(id, anything).status);
    }
  });

  it("have albums as results, one for each artist besides the original", () => {
    const { results } = sampleAlbumDiscover("sample-ok", anything);
    expect(results).toHaveLength(12);
    expect(results[0]).toMatchObject({ title: "Depression Cherry", artist: "Beach House", songCount: expect.any(Number) });
    expect(results[0]).not.toHaveProperty("album");
    expect(results.filter((r) => r.reasons.includes("Same artist")).map((r) => r.title)).toEqual(["Another album 1", "Another album 2"]);
  });
});
