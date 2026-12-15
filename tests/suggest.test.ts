import { expect, it } from "vitest";
import { suggest, type Neighbor } from "@/lib/suggest";

const near = (name: string, sounds: string[], extra: Partial<Neighbor> = {}): Neighbor => ({
  name, close: 1, popularity: 50, sounds, ...extra,
});
const nothing = { listed: [], tags: [] };

it("suggests what is listed for the song and shared by artists like it", () => {
  const found = suggest(
    { listed: ["corridos tumbados", "banda"], tags: [{ name: "regional mexicano", weight: 1 }] },
    [near("A", ["corridos tumbados", "reggaeton"]), near("B", ["corridos tumbados", "reggaeton"]), near("C", ["banda"])],
  );
  expect(found.suggested).toEqual(["corridos tumbados", "banda"]);
  expect(found.sounds.map((s) => s.name).slice(0, 2)).toEqual(found.suggested);
  expect(found.sounds.map((s) => s.name)).toContain("reggaeton");
});

it("offers sounds but suggests none when nothing is listed for the song", () => {
  const found = suggest(nothing, [near("A", ["reggaeton"]), near("B", ["reggaeton"])]);
  expect(found).toEqual({ sounds: [{ name: "reggaeton", like: ["A", "B"] }], suggested: [] });
});

it("puts broad words below more telling ones", () => {
  const found = suggest(nothing, [near("A", ["latin", "latin indie"]), near("B", ["latin", "latin indie"])]);
  expect(found.sounds.map((s) => s.name)).toEqual(["latin indie", "latin"]);
});

it("counts closer artists for more", () => {
  const far = { close: 0.1 };
  const found = suggest(nothing, [
    near("A", ["ska"], far), near("B", ["ska"], far), near("C", ["ska"], far), near("D", ["bolero"]), near("E", ["bolero"]),
  ]);
  expect(found.sounds.map((s) => s.name)).toEqual(["bolero", "ska"]);
});

it("merges spellings and leaves out a sound only one artist has", () => {
  const found = suggest({ listed: ["corridos tumbados"], tags: [{ name: "corrido tumbado", weight: 3 }] }, [
    near("A", ["corrido tumbado", "polka"]), near("B", ["corridos tumbados"]),
  ]);
  expect(found.sounds).toEqual([{ name: "corrido tumbado", like: ["A", "B"] }]);
});

it("names the two best known artists for each sound", () => {
  const found = suggest(nothing, [
    near("Small", ["ska"], { popularity: 5 }), near("Big", ["ska"], { popularity: 90 }), near("Mid", ["ska"], { popularity: 40 }),
  ]);
  expect(found.sounds[0].like).toEqual(["Big", "Mid"]);
});

it("names different artists for each sound where it can, to help tell them apart", () => {
  const both = ["reggaeton", "trap latino"];
  const found = suggest(nothing, [
    near("Star", both, { popularity: 90 }), near("Famous", both, { popularity: 80 }),
    near("Known", both, { popularity: 70 }), near("Small", both, { popularity: 10 }),
  ]);
  expect(found.sounds.map((s) => s.like)).toEqual([["Star", "Famous"], ["Known", "Small"]]);
});

it("prefers artists that Spotify lists under the sound over ones with a single song tagged", () => {
  const found = suggest(nothing, [
    near("Pop star", ["trap"], { popularity: 99 }), near("Trapper", ["trap"], { popularity: 30, listed: ["trap"] }),
    near("Other", ["trap"], { popularity: 10 }),
  ]);
  expect(found.sounds[0].like).toEqual(["Trapper", "Pop star"]);
});

it("shows at most 8 sounds and suggests at most 2, which are always shown", () => {
  const many = Array.from({ length: 12 }, (_, i) => `sound ${i}`);
  const found = suggest({ listed: [], tags: [{ name: "pop", weight: 1 }] }, [near("A", many), near("B", many)]);
  expect(found.sounds).toHaveLength(8);
  expect(found.sounds[0].name).toBe("pop");
  expect(suggest({ listed: many, tags: [] }, []).suggested).toHaveLength(2);
});

it("copes with knowing nothing", () => {
  expect(suggest(nothing, [])).toEqual({ sounds: [], suggested: [] });
});
