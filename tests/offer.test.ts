import { describe, expect, it } from "vitest";
import { offerTraits } from "@/lib/matching/offer";
import { rankSongs, type PoolEntry } from "@/lib/matching/rank";
import { mapTraits, type Evidence } from "@/lib/matching/traits";
import { emptyFilters } from "@/lib/types";

const genre = (tag: string, id = tag) => ({ tag, genre_mbid: id, count: 2 });
let next = 0;
const song = (artist: string, evidence: Evidence): PoolEntry => {
  const id = `song-${next++}`;
  return {
    song: { id, title: id, artist, album: "", cover: null, year: null, spotifyUrl: "" },
    recordingKey: id, artist, position: next, traits: mapTraits(evidence),
  };
};
const labels = (options: { label: string }[]) => options.map(o => o.label);

describe("offerTraits", () => {
  it("offers genres that several related artists play", () => {
    const pool = [song("Judeline", { listed: ["flamenco"] }), song("Dellafuente", { listed: ["flamenco"] }), song("Feid", { listed: ["reggaeton"] })];
    const { options, status } = offerTraits(mapTraits({ features: { energy: .7 } }), pool);
    expect(options.genre).toEqual([{ id: "flamenco", label: "flamenco", evidence: "related" }]);
    expect(status).toBe("ok");
  });

  it("puts the song's own genres first and never suggests one from related artists", () => {
    const pool = ["A", "B", "C"].map(name => song(name, { listed: ["trap"] }));
    const offered = offerTraits(mapTraits({ tags: { recording: [genre("bolero")] } }), pool);
    expect(labels(offered.options.genre)).toEqual(["bolero", "trap"]);
    expect(offered.suggested.genre).toEqual(["bolero"]);
    expect(offerTraits(mapTraits({}), pool).suggested).toEqual(emptyFilters());
  });

  it("treats different spellings of a genre as one, so choosing it finds every song", () => {
    const pool = [song("A", { listed: ["synthpop"] }), song("B", { tags: { recording: [genre("synth-pop", "mb-1")] } })];
    const { options } = offerTraits(mapTraits({}), pool);
    expect(options.genre).toHaveLength(1);
    expect(rankSongs(pool, { ...emptyFilters(), genre: [options.genre[0].id] })).toHaveLength(2);
  });

  it("offers every energy level the pool can match, in order, with only the song's own chosen", () => {
    const pool = [.9, .7, .5, .2].map(energy => song("A", { features: { energy } }));
    const offered = offerTraits(mapTraits({ features: { energy: .7 } }), pool);
    expect(labels(offered.options.energy)).toEqual(["Mellow", "Moderate", "Energetic", "Intense"]);
    expect(offered.suggested.energy).toEqual(["energetic"]);
  });

  it("offers other vibes and sounds only when at least two songs match, after the song's own", () => {
    const calm = { features: { energy: .3, valence: .5, danceability: .8 } };
    const pool = [song("A", calm), song("B", calm), song("C", { tags: { recording: [{ tag: "eerie", count: 1 }] } })];
    const { options } = offerTraits(mapTraits({ features: { energy: .8, valence: .1, instrumentalness: .9 } }), pool);
    expect(labels(options.vibe)).toEqual(["Tense", "Chill"]);
    expect(labels(options.sound)).toEqual(["Instrumental", "Danceable"]);
  });

  it("is still no data when neither the song nor related songs say anything", () => {
    expect(offerTraits(mapTraits({}), []).status).toBe("no_data");
  });

  it("has nothing to offer for a song with words but no related songs", () => {
    expect(offerTraits(mapTraits({ sung: true }), []).status).toBe("no_data");
  });
});
