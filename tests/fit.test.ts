import { describe, expect, it } from "vitest";
import { judge, type SeedFacts } from "@/lib/matching/fit";
import type { PoolEntry } from "@/lib/matching/rank";
import { mapTraits } from "@/lib/matching/traits";

const genres = (...names: string[]) => mapTraits({ listed: names });
const entry = (id: string, more: Partial<PoolEntry> = {}): PoolEntry => ({
  song: { id, title: id, artist: id, album: "", cover: null, year: null, spotifyUrl: "" },
  recordingKey: id, artist: id, position: 0, traits: genres(), source: "artist", similarity: .5, ...more,
});
const seed = (more: Partial<SeedFacts> = {}): SeedFacts => ({ name: "Rosa", traits: genres(), ...more });
const order = (facts: SeedFacts, pool: PoolEntry[]) =>
  judge(facts, pool).sort((a, b) => b.fit! - a.fit!).map((e) => e.song.id);

describe("judge", () => {
  it("prefers songs in the same language", () => {
    const pool = [entry("english", { language: { main: "en" } }), entry("unknown"), entry("spanish", { language: { main: "es" } })];
    expect(order(seed({ language: { main: "es" } }), pool)).toEqual(["spanish", "unknown", "english"]);
  });

  it("lets a song in another language through when everything else is closer", () => {
    const pool = [
      entry("spanish", { language: { main: "es" }, similarity: .1, distance: .5, traits: genres("ranchera") }),
      entry("english", { language: { main: "en" }, similarity: .95, distance: .02, traits: genres("neo soul") }),
      entry("middle"),
    ];
    expect(order(seed({ language: { main: "es" }, traits: genres("neo soul") }), pool)[0]).toBe("english");
  });

  it("ignores language when the original's isn't known", () => {
    const [a, b] = judge(seed(), [entry("a", { language: { main: "en" } }), entry("b", { language: { main: "es" } })]);
    expect(a.fit).toBe(b.fit);
  });

  it("prefers closer artists, and most of all people they have recorded with", () => {
    const pool = [entry("far", { similarity: .4 }), entry("close", { similarity: .9 }), entry("partner", { similarity: .9, source: "partner" }), entry("edge", { similarity: 1 })];
    const ranked = order(seed(), pool);
    expect(ranked.indexOf("partner")).toBeLessThan(ranked.indexOf("close"));
    expect(ranked.at(-1)).toBe("far");
  });

  it("puts close artists ahead of more songs by the same one", () => {
    expect(order(seed(), [entry("own", { source: "own", similarity: 1 }), entry("partner", { source: "partner", similarity: .9 }), entry("far", { similarity: .1 })]))
      .toEqual(["partner", "own", "far"]);
  });

  it("counts a rare shared genre for more than a common one", () => {
    const pool = [
      entry("common", { traits: genres("pop") }), entry("rare", { traits: genres("hyperpop") }),
      ...Array.from({ length: 8 }, (_, i) => entry(`p${i}`, { traits: genres("pop") })),
    ];
    expect(order(seed({ traits: genres("pop", "hyperpop") }), pool)[0]).toBe("rare");
  });

  it("borrows a style from the closest artists when the original has no genres", () => {
    const pool = [
      entry("friend", { similarity: 1, source: "partner", traits: genres("flamenco") }),
      entry("alike", { similarity: .5, traits: genres("flamenco") }),
      entry("other", { similarity: .5, traits: genres("metalcore") }),
      entry("last", { similarity: .2, traits: genres("metalcore") }),
    ];
    const ranked = order(seed(), pool);
    expect(ranked.indexOf("alike")).toBeLessThan(ranked.indexOf("other"));
  });

  it("prefers songs that measure alike", () => {
    expect(order(seed(), [entry("far", { distance: .5 }), entry("near", { distance: .05 })])).toEqual(["near", "far"]);
  });

  it("explains each song by name", () => {
    const [partner, own, similar, listeners] = judge(seed({ language: { main: "es" } }), [
      entry("a", { source: "partner", language: { main: "es" }, distance: .05 }),
      entry("b", { source: "own" }), entry("c", { source: "artist", language: { main: "en" } }), entry("d", { source: "similar" }),
    ]);
    expect(partner.why).toEqual(["Has recorded with Rosa", "Also in Spanish", "Sounds close"]);
    expect(own.why).toEqual(["Also by Rosa"]);
    expect(similar.why).toEqual(["Similar to Rosa"]);
    expect(listeners.why).toEqual(["Played by the same listeners"]);
  });

  it("puts songs with no known connection last", () => {
    expect(order(seed(), [entry("general", { source: undefined, similarity: undefined, general: true, distance: 0 }), entry("artist", { distance: 0 }), entry("low", { similarity: .1 })])[0]).toBe("artist");
  });
});
