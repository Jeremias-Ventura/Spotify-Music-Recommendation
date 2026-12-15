import { expect, it } from "vitest";
import { soundKey, toSounds } from "@/lib/tags";

const tag = (name: string, count: number, genre = true) => ({
  tag: name,
  count,
  ...(genre ? { genre_mbid: `id-${name}` } : {}),
});

// Trimmed from the real response for Frank Ocean, "Nights".
const nights = {
  artist: [tag("queer", 1, false), tag("r&b", 3), tag("contemporary r&b", 4), tag("neo soul", 1), tag("rnb", 2, false)],
  recording: [tag("hip hop", 1), tag("contemporary r&b", 2), tag("r&b", 1)],
  release_group: [tag("neo-soul", 2, false), tag("neo soul", 3), tag("art pop", 2)],
};

it("keeps only genres, so identity tags and misspelled duplicates are dropped", () => {
  const names = toSounds(nights).map((s) => s.name);
  expect(names).not.toContain("queer");
  expect(names).not.toContain("rnb");
  expect(names).not.toContain("neo-soul");
  expect(new Set(names).size).toBe(names.length);
});

it("puts the song's own tags first, then its album's, then its artist's", () => {
  expect(toSounds(nights)).toEqual([
    { name: "contemporary r&b", weight: 3 },
    { name: "hip hop", weight: 3 },
    { name: "r&b", weight: 3 },
    { name: "neo soul", weight: 2 },
    { name: "art pop", weight: 2 },
  ]);
});

it("copes with no tags at all", () => {
  expect(toSounds(undefined)).toEqual([]);
  expect(toSounds({})).toEqual([]);
});

it("treats different ways of writing a sound as the same", () => {
  expect(soundKey("corridos tumbados")).toBe(soundKey("corrido tumbado"));
  expect(soundKey("Synth-pop")).toBe(soundKey("synthpop"));
  expect(soundKey("música mexicana")).toBe(soundKey("musica mexicana"));
});

it("keeps different sounds apart", () => {
  const names = ["blues", "r&b", "latin r&b", "bass", "corrido", "corridos bélicos", "trap", "trap latino", "emo"];
  expect(new Set(names.map(soundKey)).size).toBe(names.length);
});
