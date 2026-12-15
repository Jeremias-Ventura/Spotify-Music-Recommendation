import { describe, expect, it } from "vitest";
import { rank } from "@/lib/rank";
import type { Candidate, Filters } from "@/lib/types";

let n = 0;
const make = (over: Partial<Candidate> & { tags?: string[]; weight?: number } = {}): Candidate => {
  const { tags = [], weight = 3, ...rest } = over;
  n += 1;
  return {
    mbid: `id-${n}`,
    title: `Song ${n}`,
    artist: `Artist ${n}`,
    artistMbid: `artist-${n}`,
    artistMbids: [over.artistMbid ?? `artist-${n}`],
    credits: [over.artist ?? `Artist ${n}`],
    year: 2015,
    sounds: tags.map((name) => ({ name, weight })),
    listeners: 1000,
    similarity: 50,
    source: "similar",
    ...rest,
  };
};
const seed = make({ title: "Seed", artist: "Seeder", artistMbid: "seeder", tags: ["dream pop", "shoegaze"] });
const want = (over: Partial<Filters> = {}): Filters => ({ sounds: [], era: "any", reach: "any", ...over });
const titles = (list: { title: string }[]) => list.map((c) => c.title);

describe("sound", () => {
  it("raises songs with the chosen sound without removing the others", () => {
    const loud = make({ title: "popular", similarity: 100, tags: ["pop"] });
    const gaze = make({ title: "gaze", similarity: 10, tags: ["shoegaze"] });
    const ranked = rank(seed, [loud, gaze], want({ sounds: ["shoegaze"] }));
    expect(titles(ranked)).toEqual(["gaze", "popular"]);
    expect(ranked.map((c) => c.match)).toEqual(["strong", "close"]);
  });

  it("ranks more shared sounds higher, and the song's own tags above its artist's", () => {
    const both = make({ title: "both", tags: ["dream pop", "shoegaze"] });
    const one = make({ title: "one", tags: ["shoegaze"] });
    const viaArtist = make({ title: "via artist", tags: ["shoegaze"], weight: 1 });
    const ranked = rank(seed, [viaArtist, one, both], want({ sounds: ["dream pop", "shoegaze"] }));
    expect(titles(ranked)).toEqual(["both", "one", "via artist"]);
  });

  it("does not trust similarity alone: a top result sharing no sounds ranks last", () => {
    const odd = make({ title: "Don't Preach", artist: "Drake Bell", similarity: 100, tags: ["pop rock"] });
    const fits = make({ title: "fits", similarity: 5, tags: ["dream pop"] });
    const ranked = rank(seed, [odd, fits], want());
    expect(titles(ranked)).toEqual(["fits", "Don't Preach"]);
    expect(ranked[1].match).toBe("close");
  });
});

describe("with no sounds chosen", () => {
  // Real case: both songs are tagged "pop", but that is a minor tag for "Furthest Thing".
  const drake = make({ artistMbid: "drake", tags: ["hip hop", "pop rap", "r&b", "soul", "contemporary r&b", "trap", "pop"] });

  it("compares the original's 5 main sounds, so a broad minor tag is not enough", () => {
    const bell = make({ title: "Don't Preach", artist: "Drake Bell", similarity: 100, tags: ["pop"] });
    const ocean = make({ title: "Self Control", similarity: 40, tags: ["pop", "contemporary r&b", "r&b"] });
    const ranked = rank(drake, [bell, ocean], want());
    expect(ranked.map((c) => [c.title, c.match])).toEqual([["Self Control", "strong"], ["Don't Preach", "close"]]);
  });

  it("names the original's most important shared sounds first", () => {
    const song = make({ tags: ["contemporary r&b", "soul", "hip hop"] });
    expect(rank(drake, [song], want())[0].reasons[0]).toBe("Shares hip hop and soul");
  });
});

describe("era", () => {
  const years = [2012, 2013, 2017, 2018, null].map((year) => make({ title: `${year}`, year, tags: ["dream pop"] }));
  const strong = (era: Filters["era"]) =>
    titles(rank(seed, years, want({ era })).filter((c) => c.match === "strong")).sort();

  it("same is within 2 years, older and newer are beyond that, unknown never fits", () => {
    expect(strong("same")).toEqual(["2013", "2017"]);
    expect(strong("older")).toEqual(["2012"]);
    expect(strong("newer")).toEqual(["2018"]);
    expect(strong("any")).toHaveLength(5);
  });

  it("fits nothing when the original song has no year", () => {
    const ranked = rank({ ...seed, year: null }, years, want({ era: "same" }));
    expect(ranked.every((c) => c.match === "close")).toBe(true);
  });
});

describe("reach", () => {
  const pool = [10, 20, 30, 40, null].map((listeners) =>
    make({ title: `${listeners}`, listeners, tags: ["dream pop"] }),
  );
  const strong = (reach: Filters["reach"]) =>
    titles(rank(seed, pool, want({ reach })).filter((c) => c.match === "strong")).sort();

  it("splits the pool in half by listeners, and unknown never fits", () => {
    expect(strong("known")).toEqual(["30", "40"]);
    expect(strong("deeper")).toEqual(["10", "20"]);
  });
});

describe("tidying the list", () => {
  it("allows 2 songs per artist, keeping the best", () => {
    const same = [10, 30, 20].map((similarity) => make({ title: `s${similarity}`, similarity, artistMbid: "x" }));
    expect(titles(rank(seed, same, want()))).toEqual(["s30", "s20"]);
  });

  it("merges versions of the same song", () => {
    const a = make({ title: "Dreams", artist: "A", similarity: 20 });
    const b = make({ title: "Dreams (Remastered)", artist: "A", similarity: 90 });
    expect(titles(rank(seed, [a, b], want()))).toEqual(["Dreams (Remastered)"]);
  });

  it("returns 20 at most, or fewer when asked", () => {
    const many = Array.from({ length: 40 }, () => make());
    expect(rank(seed, many, want())).toHaveLength(20);
    expect(rank(seed, many, want(), 30)).toHaveLength(30);
    expect(rank(seed, [], want())).toEqual([]);
  });
});

describe("reasons", () => {
  it("says why, using only what is true", () => {
    const song = make({ tags: ["dream pop", "shoegaze"], year: 2016, listeners: 5 });
    const famous = make({ listeners: 9000, tags: ["rock"], year: 1990 });
    const ranked = rank(
      seed,
      [song, famous],
      want({ sounds: ["dream pop", "shoegaze"], era: "same", reach: "deeper" }),
    );
    expect(ranked[0].reasons).toEqual([
      "Shares dream pop and shoegaze",
      "Same era",
      "Deeper cut",
      "Played by the same listeners",
    ]);
    expect(ranked[1].reasons).toEqual(["Played by the same listeners"]);
  });

  it("never calls a gap filler strong, or says its listeners are the same", () => {
    const filler = make({ source: "fill", similarity: 0, tags: ["shoegaze"] });
    const [only] = rank(seed, [filler], want({ sounds: ["shoegaze"] }));
    expect(only).toMatchObject({ match: "close", reasons: ["Shares shoegaze"] });
  });
});

describe("songs from similar artists", () => {
  it("doesn't let a bigger artist win because its songs are better tagged", () => {
    const star = make({ title: "star", source: "artist", similarity: 0.4, tags: ["shoegaze"], weight: 3 });
    const gem = make({ title: "gem", source: "artist", similarity: 0.95, tags: ["shoegaze"], weight: 1 });
    expect(titles(rank(seed, [star, gem], want({ sounds: ["shoegaze"] })))).toEqual(["gem", "star"]);
  });

  it("still puts a song with the chosen sound above one without it", () => {
    const without = make({ title: "without", source: "artist", similarity: 0.95 });
    const withSound = make({ title: "with", source: "artist", similarity: 0.6, tags: ["shoegaze"], weight: 1 });
    expect(titles(rank(seed, [without, withSound], want({ sounds: ["shoegaze"] })))).toEqual(["with", "without"]);
  });
});

describe("the original artist", () => {
  const own = (over: Parameters<typeof make>[0] = {}) =>
    make({ artist: "Seeder", artistMbid: "seeder", source: "own", similarity: 0.5, ...over });
  const others = (count: number) => Array.from({ length: count }, () => make({ tags: ["shoegaze"] }));
  const bySeeder = (list: { artistMbids: string[] }[]) =>
    list.flatMap((c, i) => (c.artistMbids.includes("seeder") ? [i] : []));

  it("gets 4 of 20 places, spread through the list, even when everything else is strong", () => {
    const ranked = rank(seed, [...others(40), ...Array.from({ length: 9 }, () => own())], want());
    expect(ranked).toHaveLength(20);
    expect(bySeeder(ranked)).toEqual([2, 7, 12, 17]);
    expect(ranked[2].reasons).toContain("Same artist");
    expect(ranked[2].reasons).not.toContain("Played by the same listeners");
  });

  it("prefers the artist's songs from around the same time", () => {
    const old = own({ title: "old", year: 1999 });
    const near = own({ title: "near", year: 2014 });
    expect(titles(rank(seed, [old, near], want()))).toEqual(["near", "old"]);
  });

  it("does not hold a place for a song that misses the chosen filters", () => {
    const newer = own({ year: 2022 });
    const older = Array.from({ length: 30 }, () => make({ tags: ["shoegaze"], year: 2001 }));
    expect(bySeeder(rank(seed, [...older, newer], want({ era: "older" })))).toEqual([]);
  });

  it("is strong only when the song itself has the sound, not just the artist", () => {
    const song = own({ title: "song", tags: ["shoegaze"], weight: 3 });
    const artist = own({ title: "artist", tags: ["shoegaze"], weight: 1 });
    const found = Object.fromEntries(rank(seed, [song, artist], want()).map((c) => [c.title, c.match]));
    expect(found).toEqual({ song: "strong", artist: "close" });
  });

  it("shares the places between two credited artists", () => {
    const duo = { ...seed, artistMbids: ["seeder", "friend"] };
    const friend = () => own({ artist: "Friend", artistMbid: "friend", similarity: 0.1 });
    const ranked = rank(duo, [...others(40), own(), own(), own(), own(), friend(), friend(), friend()], want());
    expect(ranked.filter((c) => c.artistMbid === "seeder")).toHaveLength(2);
    expect(ranked.filter((c) => c.artistMbid === "friend")).toHaveLength(2);
  });

  it("gives all the places to one artist when the other has no songs", () => {
    const duo = { ...seed, artistMbids: ["seeder", "friend"] };
    expect(bySeeder(rank(duo, [...others(40), own(), own(), own(), own()], want()))).toHaveLength(4);
  });

  it("fills a short list, up to 10 songs", () => {
    expect(rank(seed, Array.from({ length: 15 }, () => own()), want())).toHaveLength(10);
  });
});
