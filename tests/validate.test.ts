import { describe, expect, it } from "vitest";
import { parsePlaylist } from "@/lib/validate";

const bad = expect.objectContaining({ code: "bad_request" });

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
