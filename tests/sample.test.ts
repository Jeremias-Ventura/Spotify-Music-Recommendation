import { describe, expect, it } from "vitest";
import { discover } from "@/lib/matching/discover";
import { samplePool, sampleSearch, sampleSongTraits } from "@/lib/sample";
import { hasFilters } from "@/lib/types";

const idOf = (title: string) => {
  const song = sampleSearch("").find((s) => s.title === title);
  if (!song) throw new Error(`no sample song called ${title}`);
  return song.id;
};

describe("sample data reaches every state the interface has to show", () => {
  it("plenty of filters and matches", async () => {
    const id = idOf("Good match");
    const { status, options, suggested } = sampleSongTraits(id);
    expect(status).toBe("ok");
    expect(Object.values(options).every((area) => area.length > 0)).toBe(true);
    expect((await discover(id, suggested, true)).results.length).toBeGreaterThanOrEqual(5);
  });

  it("a little known song, with filters but none suggested", () => {
    const { status, options, suggested } = sampleSongTraits(idOf("Hidden gem"));
    expect(status).toBe("limited");
    expect(options.genre).not.toHaveLength(0);
    expect(hasFilters(suggested)).toBe(false);
  });

  it("a song nothing is known about", () => {
    expect(sampleSongTraits(idOf("No data")).status).toBe("no_data");
  });

  it("services unavailable", () => {
    expect(() => samplePool(idOf("Service busy"))).toThrow(expect.objectContaining({ code: "busy" }));
    expect(() => samplePool(idOf("Limit reached"))).toThrow(expect.objectContaining({ code: "quota_exceeded" }));
  });

  it("a search with no results, and a song that isn't a sample", () => {
    expect(sampleSearch("nothing")).toEqual([]);
    expect(() => sampleSongTraits("other")).toThrow(expect.objectContaining({ code: "bad_request" }));
  });
});
