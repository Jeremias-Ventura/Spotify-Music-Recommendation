import { describe, expect, it } from "vitest";
import { audioDistance, rankSongs, type PoolEntry } from "@/lib/matching/rank";
import { mapTraits } from "@/lib/matching/traits";
import { emptyFilters } from "@/lib/types";

const moderate = { ...emptyFilters(), energy: ["moderate"] };
const entry = (id: string, more: Partial<PoolEntry> = {}): PoolEntry => ({
  song: { id, title: id, artist: id, album: "", cover: null, year: null, spotifyUrl: "" },
  recordingKey: id, artist: id, position: 0, traits: mapTraits({ features: { energy: .5 } }), ...more,
});
const ids = (pool: PoolEntry[], filters = moderate) => rankSongs(pool, filters).map(r => r.id);

describe("audioDistance", () => {
  const seed = { energy: .5, valence: .1, acousticness: .4, instrumentalness: .9 };

  it("is zero for songs that measure the same and grows as they differ", () => {
    expect(audioDistance(seed, seed)).toBe(0);
    expect(audioDistance(seed, { ...seed, valence: .3 })!).toBeLessThan(audioDistance(seed, { ...seed, valence: .8 })!);
  });

  it("treats a tempo and its double as the same, because measurements often confuse them", () => {
    expect(audioDistance({ ...seed, tempo: 80 }, { ...seed, tempo: 160 })).toBeCloseTo(0);
    expect(audioDistance({ ...seed, tempo: 80 }, { ...seed, tempo: 112 })!).toBeGreaterThan(.1);
  });

  it("is unknown when either song has fewer than two shared measurements", () => {
    expect(audioDistance(seed, undefined)).toBeUndefined();
    expect(audioDistance(seed, { energy: .5 })).toBeUndefined();
  });
});

describe("rankSongs", () => {
  it("puts the closest sounding song first among equal matches, and unmeasured ones last", () => {
    expect(ids([entry("unknown"), entry("far", { distance: .6, position: 1 }), entry("near", { distance: .1, position: 2 })]))
      .toEqual(["near", "far", "unknown"]);
  });

  it("puts general recommendations after connected songs with an equal match", () => {
    expect(ids([entry("general", { distance: 0, general: true }), entry("connected", { distance: .9 })]))
      .toEqual(["connected", "general"]);
  });

  it("still puts songs that match more filters ahead of closer ones", () => {
    const both = mapTraits({ features: { energy: .5, acousticness: .9 } });
    expect(ids([entry("near", { distance: 0 }), entry("fits", { distance: .9, traits: both })],
      { ...moderate, sound: ["acoustic"] })).toEqual(["fits", "near"]);
  });

  it("keeps the best two songs by one artist, however the name is written", () => {
    expect(ids([
      entry("a", { artist: "Rosalía", distance: .1 }), entry("b", { artist: "ROSALIA", distance: .2 }),
      entry("c", { artist: "Rosalía", distance: .3 }), entry("d", { distance: .4 }),
    ])).toEqual(["a", "b", "d"]);
  });

  it("says why a song is here before the filters it matches", () => {
    const [match] = rankSongs([entry("a", { why: ["Also by Rosa", "Also in Spanish"] })], { ...moderate, genre: ["soul"] });
    expect(match).toMatchObject({ reasons: ["Also by Rosa", "Also in Spanish", "Moderate"] });
  });

  it("puts a much better fit ahead of a stranger that matches one more filter", () => {
    const both = mapTraits({ features: { energy: .5, acousticness: .9 } });
    expect(ids([entry("stranger", { fit: .2, traits: both }), entry("fits", { fit: .9 })], { ...moderate, sound: ["acoustic"] }))
      .toEqual(["fits", "stranger"]);
  });

  it("still lets filters decide between songs that fit about as well", () => {
    const both = mapTraits({ features: { energy: .5, acousticness: .9 } });
    expect(ids([entry("one", { fit: .6 }), entry("both", { fit: .5, traits: both })], { ...moderate, sound: ["acoustic"] }))
      .toEqual(["both", "one"]);
  });

  it("gives the next energy level half credit, and says which level it is", () => {
    const at = (energy: number) => mapTraits({ features: { energy } });
    const mellow = { ...emptyFilters(), energy: ["mellow"] };
    const pool = [entry("mellow", { fit: .5, traits: at(.2) }), entry("moderate", { fit: .5, traits: at(.5) }), entry("intense", { fit: .9, traits: at(.95) })];
    expect(ids(pool, mellow)).toEqual(["mellow", "moderate"]);
    expect(rankSongs(pool, mellow)[1].reasons).toEqual(["Moderate"]);
    expect(ids([entry("stranger", { fit: .3, traits: at(.2) }), entry("friend", { fit: .9, traits: at(.5) })], mellow)).toEqual(["friend", "stranger"]);
  });

  it("counts a chosen genre for more than an energy level", () => {
    const soul = mapTraits({ listed: ["soul"] });
    expect(ids([entry("energy", { fit: .5 }), entry("genre", { fit: .5, traits: soul })], { ...moderate, genre: ["soul"] }))
      .toEqual(["genre", "energy"]);
  });
});
