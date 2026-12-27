import { describe, expect, it } from "vitest";
import { mapTraits } from "@/lib/matching/traits";
import { emptyFilters } from "@/lib/types";
import { checkSelection, rankSongs, type PoolEntry } from "@/lib/matching/rank";
import { parseSongFilters } from "@/lib/validate";

const genre = (tag: string) => ({ tag, genre_mbid: tag, count: 2 });
const tag = (tag: string) => ({ tag, count: 1 });

describe("energy intervals", () => {
  it.each([
    [0, "mellow"], [.3499, "mellow"], [.35, "moderate"], [.649, "moderate"],
    [.65, "energetic"], [.849, "energetic"], [.85, "intense"], [1, "intense"],
  ] as const)("maps %s to %s", (energy, label) => {
    expect(mapTraits({ features: { energy } }).suggested.energy).toEqual([label]);
  });
  it.each([undefined, NaN, Infinity, -.001, 1.01])("ignores invalid measurements %s", n => {
    expect(mapTraits({ features: { energy: n, valence: n, acousticness: n, instrumentalness: n } }).status).toBe("no_data");
  });
});

describe("evidence", () => {
  it("keeps genres open, including subgenres, aliases and labels beyond the visible four", () => {
    const recording = ["kuduro","soul","neo soul","folk","trap","funk"].map(genre);
    const traits = mapTraits({ tags: { recording, release_group: [genre("folk"), genre("art pop")] } });
    expect(traits.options.genre).toHaveLength(7);
    expect(traits.options.genre.at(-1)?.evidence).toBe("album");
    expect(() => checkSelection(traits, { ...emptyFilters(), genre: ["art pop"] })).not.toThrow();
    expect(traits.suggested.genre).toHaveLength(1);
  });
  it("avoids artist or compilation guesses when suggesting traits", () => {
    const traits = mapTraits({ compilation: true, artistMbid: "main", tags: {
      release_group: [genre("pop")],
      artist: [genre("jazz"), tag("dark"), { ...genre("rap"), artist_mbid: "guest" }],
    } });
    expect(traits.status).toBe("limited");
    expect(traits.options.genre).toEqual([{ id: "jazz", label: "jazz", evidence: "artist" }]);
    expect(traits.options.vibe).toEqual([]);
    expect(traits.suggested).toEqual(emptyFilters());
  });
  it("uses two distinct categories and prefers direct labels over inferred ones", () => {
    const traits = mapTraits({ tags: { recording: [genre("soul"), tag("dreamy")] }, features: { energy: .2, acousticness: 1 } });
    expect(traits.suggested).toEqual({ genre: ["soul"], vibe: ["dreamy"], energy: [], sound: [] });
  });
  it("normalizes mood synonyms without exposing arbitrary tags or inferring conflicting Bright", () => {
    const traits = mapTraits({ tags: { recording: [tag("Melancholy"), tag("melancholic"), tag("USA"), { ...tag("dark"), count: 0 }] },
      features: { valence: .89 } });
    expect(traits.options.vibe.map(o => o.id)).toEqual(["melancholic"]);
  });
  it("doesn't read a mood from valence alone, or suggest a trait most songs have", () => {
    const traits = mapTraits({ features: { valence: .15, instrumentalness: 0, acousticness: .1 } });
    expect(traits.options.vibe).toEqual([]);
    expect(traits.options.sound.map(o => o.label)).toEqual(["Produced", "With vocals"]);
    expect(traits.suggested).toEqual(emptyFilters());
  });
  it.each([
    [.8, .7, "Uplifting"], [.5, .3, "Chill"], [.2, .3, "Melancholic"], [.11, .757, "Tense"],
  ])("reads valence %s with energy %s as %s", (valence, energy, label) => {
    expect(mapTraits({ features: { valence, energy } }).options.vibe.map(o => o.label)).toContain(label);
  });
  it("doesn't let measurements contradict a tagged dark or sad mood", () => {
    const traits = mapTraits({ tags: { recording: [tag("dark")] }, features: { valence: .8, energy: .8 } });
    expect(traits.options.vibe.map(o => o.label)).toEqual(["Dark"]);
  });
  it("reads danceable and rap-leaning songs from their measurements", () => {
    expect(mapTraits({ features: { danceability: .7, speechiness: .4 } }).options.sound.map(o => o.label)).toEqual(["Rap-leaning", "Danceable"]);
  });
  it("adds the genres Spotify lists for the artist, once however they are spelled", () => {
    const traits = mapTraits({ tags: { recording: [genre("synth-pop")] }, listed: ["synthpop", "latin indie"] });
    expect(traits.options.genre.map(o => [o.label, o.evidence])).toEqual([["synth-pop", "recording"], ["latin indie", "artist"]]);
    expect(traits.suggested.genre).toEqual(["synth-pop"]);
  });
  it("supports both compatible production features at the threshold", () => {
    const traits = mapTraits({ features: { valence: .75, acousticness: .75, instrumentalness: .8 } });
    expect(traits.options.sound.map(o => o.id)).toEqual(["acoustic", "instrumental"]);
    expect(traits.options.vibe[0].id).toBe("bright");
  });
  it("suggests the most telling genre, and a broad one only when there is nothing else", () => {
    const suggest = (...names: string[]) => mapTraits({ tags: { recording: names.map((n, i) => ({ ...genre(n), count: 9 - i })) } }).suggested.genre;
    expect(suggest("pop", "contemporary r&b")).toEqual([genre("contemporary r&b").genre_mbid]);
    expect(suggest("pop")).toEqual([genre("pop").genre_mbid]);
  });

  it("uses the artist's specific genre when the song itself is only tagged with a broad one", () => {
    const tags = { recording: [genre("pop")] };
    expect(mapTraits({ tags, listed: ["r&b", "alternative r&b"] }).suggested.genre).toEqual(["alternative r&b"]);
    // Without anything on the song itself, the artist's genres are offered but not assumed.
    expect(mapTraits({ listed: ["alternative r&b"] }).suggested.genre).toEqual([]);
  });

  it("still knows nothing about a song when all it has is words", () => {
    expect(mapTraits({ sung: true }).status).toBe("no_data");
  });


  it("believes lyrics over a measurement that says there is no singing", () => {
    const features = { energy: .757, instrumentalness: .92 };
    expect(mapTraits({ features }).options.sound.map(o => o.id)).toEqual(["instrumental"]);
    const sung = mapTraits({ features, sung: true });
    expect(sung.options.sound.map(o => o.id)).toEqual(["with vocals"]);
    expect(sung.suggested.sound).toEqual([]);
  });

  it("suppresses contradictory vocal and instrumental evidence", () => {
    expect(mapTraits({ tags: { recording: [tag("vocal-led"), tag("instrumental")] } }).options.sound).toEqual([]);
  });
  it("recognizes explicit acoustic and vocal styles", () => {
    const recording = [tag("acoustic"), tag("vocal-led"), tag("rapped vocals")];
    expect(mapTraits({ tags: { recording } }).options.sound.map(o => o.label)).toEqual(["Acoustic", "Vocal-led", "Rap-leaning"]);
  });
});

describe("ranking", () => {
  const row = (id: string, traits: PoolEntry["traits"], position = 0): PoolEntry => ({
    song: { id, title: id, artist: "Band", album: "Album", cover: null, year: null, spotifyUrl: "" },
    recordingKey: id, artist: id, traits, position,
  });
  const filters = { ...emptyFilters(), genre: ["soul","indie"], sound: ["acoustic"] };
  const full = row("full", mapTraits({ tags: { recording: [genre("indie")] }, features: { acousticness: 1 } }));
  const partial = row("two genres", mapTraits({ tags: { recording: filters.genre.map(genre) } }));
  it("scores each filter by importance, excludes zero, and explains actual matches", () => {
    const ranked = rankSongs([partial, full, row("missing", mapTraits({}))], filters);
    expect(ranked.map(r => r.score)).toEqual([1, 2 / 3]);
    expect(ranked[0].reasons).toEqual(["indie", "Acoustic"]);
    expect(ranked[1].reasons).toHaveLength(1);
  });
  it("prefers direct matches and explains contextual genre matches", () => {
    const context = row("album", mapTraits({ tags: { release_group: [genre("soul")] } }));
    const ranked = rankSongs([context, { ...partial, position: 10 }], filters);
    expect(ranked.map(r => r.id)).toEqual(["two genres","album"]);
    expect(ranked[1].reasons).toEqual(["soul (from album)"]);
  });
  it("uses provider position then stable ID and returns only ten songs", () => {
    const rows = Array.from({ length: 16 }, (_, i) => row(String(i), full.traits, i === 8 ? 0 : 1));
    const ranked = rankSongs(rows.reverse(), filters);
    expect(ranked).toHaveLength(10);
    expect(ranked.slice(0,3).map(r => r.id)).toEqual(["8","0","1"]);
  });
  it("never ranks an empty choice", () => {
    expect(rankSongs([full], emptyFilters())).toEqual([]);
  });
  it("deduplicates input without the former three-sound limit", () => {
    const choices = ["a","b","c","d"];
    expect(parseSongFilters({ ...filters, genre: [...choices,"a"] }).genre).toEqual(choices);
  });
});
