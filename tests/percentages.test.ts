import { describe, expect, it } from "vitest";
import { matchTraits, type SongFacts } from "@/lib/matching/percentages";
import type { PoolEntry } from "@/lib/matching/rank";
import { mapTraits } from "@/lib/matching/traits";
import type { Category, Option, SongTraits } from "@/lib/types";

const tag = (name: string, count: number) => ({ tag: name, genre_mbid: name, count });
const related = (...labels: string[]): Option[] => labels.map((label) => ({ id: label.toLowerCase().replace("-", " "), label, evidence: "related" }));
const artist = (name: string, fit: number, ...genres: string[]): PoolEntry => ({
  song: { id: name, title: name, artist: name, album: "", cover: null, year: null, spotifyUrl: "" },
  recordingKey: name, artist: name, position: 0, fit, traits: mapTraits({ listed: genres }),
});
const everything = (own: SongTraits): SongTraits => ({ ...own, options: {
  genre: own.options.genre,
  vibe: related("Tense", "Uplifting", "Bright", "Chill", "Melancholic", "Dreamy"),
  energy: related("Mellow", "Moderate", "Energetic", "Intense"),
  sound: related("Acoustic", "Danceable", "Instrumental", "With vocals", "Produced", "Rap-leaning"),
} });
const read = (traits: SongTraits, c: Category) => Object.fromEntries(traits.options[c].map((o) => [o.label, o.match]));
const run = (facts: SongFacts, pool: PoolEntry[] = [], own = mapTraits(facts)) => matchTraits(everything(own), facts, pool);

/** Measured for "B.I.L.L.", which has words despite its instrumental score. */
const bill = { features: { energy: .757, valence: .111, acousticness: .405, danceability: .535, instrumentalness: .921, speechiness: .0446 }, sung: true };

describe("matchTraits", () => {
  it("gives the energy level a song is in the highest number, and falls off with distance", () => {
    const energy = read(run(bill), "energy");
    expect(energy.Energetic).toBeGreaterThan(85);
    expect(energy.Energetic!).toBeGreaterThan(energy.Intense!);
    expect(energy.Intense!).toBeGreaterThan(energy.Moderate!);
    expect(energy.Moderate!).toBeGreaterThan(energy.Mellow!);
    expect(energy.Mellow).toBeLessThan(15);
  });

  it.each([.05, .2, .34, .36, .5, .64, .66, .84, .86, .99])("agrees with the level the song is put in at energy %d", (value) => {
    const own = mapTraits({ features: { energy: value } });
    const numbers = read(run({ features: { energy: value } }), "energy");
    const top = Object.entries(numbers).sort(([, a], [, b]) => b! - a!)[0][0];
    expect(top).toBe(own.options.energy[0].label);
  });

  it("places moods by how positive and how energetic the song is", () => {
    const vibe = read(run(bill), "vibe");
    expect(vibe.Tense).toBeGreaterThan(80);
    expect(vibe.Chill).toBeLessThan(25);
    expect(vibe.Uplifting).toBeLessThan(25);
  });

  it("leaves out a number when nothing measures it", () => {
    expect(read(run(bill), "vibe").Dreamy).toBeUndefined();
    expect(Object.values(read(run({}), "sound")).every((n) => n === undefined)).toBe(true);
  });

  it("uses what is measured for sounds, but believes lyrics about singing", () => {
    const sound = read(run(bill), "sound");
    expect(sound).toMatchObject({ Danceable: 54, Acoustic: 41, Produced: 60 });
    expect(sound.Instrumental).toBeLessThan(10);
    expect(sound["With vocals"]).toBeGreaterThan(90);
  });

  it("knows hip hop has rapping even when speech measures low", () => {
    const facts = { features: { speechiness: .056 } };
    const plain = read(run(facts), "sound")["Rap-leaning"]!;
    const hipHop = read(run({ ...facts, listed: ["hip hop"] }), "sound")["Rap-leaning"]!;
    expect(plain).toBeLessThan(20);
    expect(hipHop).toBeGreaterThan(60);
  });

  it("trusts genres on the song most, then the album, then the artist", () => {
    const tags = { recording: [tag("jazz rap", 8), tag("boom bap", 2)], release_group: [tag("soul", 5)] };
    const own = mapTraits({ tags, listed: ["funk"] });
    const genre = read(matchTraits(own, { tags, listed: ["funk"] }, []), "genre");
    expect(genre["jazz rap"]).toBeGreaterThanOrEqual(90);
    expect(genre["jazz rap"]!).toBeGreaterThan(genre["boom bap"]!);
    expect(genre["boom bap"]!).toBeGreaterThan(genre.soul!);
    expect(genre.soul!).toBeGreaterThan(genre.funk!);
  });

  it("estimates related genres from the closest artists, never as sure as the song's own", () => {
    const own = mapTraits({ listed: ["soul"] });
    own.options.genre.push(...related("flamenco", "trap"));
    const pool = [artist("a", .9, "flamenco"), artist("b", .8, "flamenco"), artist("c", .3, "flamenco", "trap"), artist("silent", .9)];
    const genre = read(matchTraits(own, { listed: ["soul"] }, pool), "genre");
    expect(genre.flamenco!).toBeGreaterThan(genre.trap!);
    expect(genre.flamenco!).toBeLessThanOrEqual(65);
    expect(genre.trap!).toBeGreaterThan(0);
  });

  it("puts the best matches first, keeps energy in order, and unmeasured ones last", () => {
    const { options } = run(bill);
    expect(options.vibe[0].label).toBe("Tense");
    expect(options.vibe.at(-1)?.label).toBe("Dreamy");
    expect(options.energy.map((o) => o.label)).toEqual(["Mellow", "Moderate", "Energetic", "Intense"]);
    expect(options.sound[0].label).toBe("With vocals");
  });

  it("keeps every number between 1 and 99", () => {
    for (const energy of [0, 1]) for (const valence of [0, 1]) {
      const { options } = run({ features: { energy, valence, acousticness: energy, danceability: valence, instrumentalness: energy, speechiness: 1 } });
      for (const { match } of Object.values(options).flat()) if (match !== undefined) { expect(match).toBeGreaterThanOrEqual(1); expect(match).toBeLessThanOrEqual(99); }
    }
  });
});
