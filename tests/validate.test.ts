import { describe, expect, it } from "vitest";
import { parseAlbumIds, parseFilters, parsePlaylist } from "@/lib/validate";

const bad = expect.objectContaining({ code: "bad_request" });

describe("parseFilters", () => {
  it("accepts valid filters and removes repeated sounds", () => {
    expect(parseFilters({ sounds: ["soul", "soul"], era: "older", reach: "deeper" })).toEqual({
      sounds: ["soul"],
      era: "older",
      reach: "deeper",
    });
  });

  it("treats missing filters as anything", () => {
    expect(parseFilters({})).toEqual({ sounds: [], era: "any", reach: "any" });
  });

  it("refuses more than 3 sounds, an unknown era, and an unknown reach", () => {
    expect(() => parseFilters({ sounds: ["a", "b", "c", "d"] })).toThrow(bad);
    expect(() => parseFilters({ era: "ancient" })).toThrow(bad);
    expect(() => parseFilters({ reach: "toString" })).toThrow(bad);
    expect(() => parseFilters({ sounds: [1] })).toThrow(bad);
  });
});

describe("parsePlaylist", () => {
  it("trims the name and removes repeated songs", () => {
    expect(parsePlaylist({ name: " Night drive ", trackIds: ["a", "a", "b"] })).toEqual({
      name: "Night drive",
      trackIds: ["a", "b"],
    });
  });

  it("refuses an empty name, no songs, more than 20 songs, and a name over 100 characters", () => {
    expect(() => parsePlaylist({ name: "  ", trackIds: ["a"] })).toThrow(bad);
    expect(() => parsePlaylist({ name: "x", trackIds: [] })).toThrow(bad);
    expect(() => parsePlaylist({ name: "x", trackIds: Array.from({ length: 21 }, (_, i) => `${i}`) })).toThrow(bad);
    expect(() => parsePlaylist({ name: "x".repeat(101), trackIds: ["a"] })).toThrow(bad);
  });
});

describe("parseAlbumIds", () => {
  it("accepts 1 to 12 albums, without repeats", () => {
    expect(parseAlbumIds({ albumIds: ["a", "a", "b"] })).toEqual(["a", "b"]);
    expect(() => parseAlbumIds({ albumIds: [] })).toThrow(bad);
    expect(() => parseAlbumIds({ albumIds: Array.from({ length: 13 }, (_, i) => `${i}`) })).toThrow(bad);
    expect(() => parseAlbumIds({})).toThrow(bad);
  });
});
