import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { discover, getTraits } from "@/lib/discover";
import { resetHttp } from "@/lib/http";
import { resetListenBrainz } from "@/lib/listenbrainz";
import { resetSpotify, searchSongs } from "@/lib/spotify";
import type { Filters } from "@/lib/types";

const any: Filters = { sounds: [], era: "any", reach: "any" };

type World = {
  matched?: boolean;
  similar?: number;
  fill?: number;
  seedTags?: string[];
  /** Song numbers with no Spotify id. */
  unlinked?: number[];
  searchFinds?: boolean;
  searchStatus?: number;
  /** What Spotify really has under a linked id. */
  linkedAs?: Record<string, [title: string, artist: string]>;
  spotify?: number;
  /** Similar artists, with how many listeners each has. The original artist has 1000. */
  artists?: Record<string, number>;
  artistSongs?: string[];
  artistTags?: string[];
  /** Whether MusicBrainz knows the Spotify artist. */
  artistLinked?: boolean;
  /** The original artist's other songs in ListenBrainz, and on Spotify. */
  ownSongs?: string[];
  ownStatus?: number;
  spotifySongs?: string[];
  /** A second artist that only Spotify credits. */
  partner?: string;
  /** Genres that Spotify lists, by artist name. */
  genres?: Record<string, string[]>;
  genresStatus?: number;
  /** How many songs are similar to a better known version, found by name. */
  mainSimilar?: number;
  /** Artists the original has recorded with, by the title of its song. */
  recordedWith?: Record<string, string>;
  /** Similar artists as scored by ListenBrainz. */
  scored?: Record<string, number>;
  scoredStatus?: number;
  /** Listeners of artists that aren't in `artists`. */
  sizes?: Record<string, number>;
  nameStatus?: number;
};

const track = (id: string, title: string, artist: string) => ({
  id,
  name: title,
  artists: [{ id: `spotify-${artist}`, name: artist }],
  album: { name: "Album", release_date: "2015-01-01", images: [{ url: "http://img/big" }, { url: "http://img/mid" }] },
  external_ids: { isrc: "USAAA1500001" },
  external_urls: { spotify: `https://open.spotify.com/track/${id}` },
});
const meta = (title: string, artist: string, tags: string[]) => ({
  recording: { name: title },
  artist: { name: artist, artists: [{ artist_mbid: `mbid-${artist}` }] },
  release: { year: 2015 },
  tag: { recording: tags.map((t) => ({ tag: t, count: 1, genre_mbid: t })) },
});

/** A pretend internet: the seed song, and numbered songs s0, s1… and f0, f1… */
function build(world: World) {
  const { matched = true, similar = 0, fill = 0, seedTags = ["soul"], unlinked = [], searchFinds = false, searchStatus, linkedAs = {} } = world;
  const { artists = {}, artistSongs = ["Hit", "Single"], artistTags = ["trap", "latin"], artistLinked = true } = world;
  const { ownSongs = [], ownStatus, spotifySongs = [], partner, genres = {} } = world;
  const calls: string[] = [];
  // Songs by similar artists are numbered like "Judeline/Hit".
  const nameOf = (id: string): [title: string, artist: string] =>
    id.includes("/") ? [id.split("/")[1], id.split("/")[0]] : [`Title ${id}`, `Artist ${id}`];
  const details = (id: string) => {
    const song = describeSong(id);
    const guest = id.startsWith("Seeder/") ? world.recordedWith?.[id.split("/")[1]] : undefined;
    for (const name of guest?.split(",") ?? []) song.artist.artists.push({ artist_mbid: `mbid-${name}` });
    return song;
  };
  const describeSong = (id: string) =>
    id === "seed" || id === "main" ? meta("Seed", "Seeder", id === "main" ? ["funk"] : seedTags) : meta(...nameOf(id), id.includes("/") ? artistTags : ["soul"]);

  vi.stubGlobal("fetch", async (input: string, init?: { body?: unknown }) => {
    const url = String(input);
    calls.push(url);
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
    const ok = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });

    if (url.includes("accounts.spotify.com")) return ok({ access_token: "t", expires_in: 3600 }, world.spotify);
    if (url.includes("/v1/tracks/")) {
      const seed = track("seedtrack", "Seed", "Seeder");
      if (partner) seed.artists.push({ id: `spotify-${partner}`, name: partner });
      return ok(seed);
    }
    if (url.includes("/v1/search") && url.includes("artist%3A")) {
      const same = spotifySongs.map((title) => track(`sp-own-${title}`, title, "Seeder"));
      return ok({ tracks: { items: [...same, { ...track("imposter", "Nope", "Seeder"), artists: [{ id: "other", name: "Seeder" }] }] } });
    }
    if (url.includes("/v1/artists?")) {
      const ids = new URL(url).searchParams.get("ids")!.split(",");
      const artistOf = (id: string) => ({ id, genres: genres[id.slice("spotify-".length)] ?? [], popularity: 50 });
      return world.genresStatus ? ok({}, world.genresStatus) : ok({ artists: ids.map(artistOf) });
    }
    if (url.includes("/v1/tracks?")) {
      const ids = new URL(url).searchParams.get("ids")!.split(",");
      return ok({ tracks: ids.map((id) => track(id, ...(linkedAs[id] ?? nameOf(id.slice(3))))) });
    }
    if (url.includes("/v1/search") && searchStatus) return ok({}, searchStatus);
    if (url.includes("/v1/search")) {
      const id = /Title (\w+)/.exec(new URL(url).searchParams.get("q")!)?.[1] ?? "x";
      return ok({ tracks: { items: [searchFinds ? track(`sp-${id}`, `Title ${id}`, `Artist ${id}`) : track("bad", "Other", "Someone")] } });
    }
    if (url.includes("/ws/2/isrc/")) return matched ? ok({ recordings: [{ id: "seed", title: "Seed" }] }) : ok({}, 404);
    if (url.includes("/ws/2/recording?")) {
      const main = { id: "main", title: "Seed", "artist-credit": [{ name: "Seeder" }] };
      return ok({ recordings: world.mainSimilar === undefined ? [] : [main] }, world.nameStatus);
    }
    if (url.includes("similar-recordings?") || url.includes("similar-recordings/")) {
      const similar = url.includes("recording_mbids=main") ? world.mainSimilar! : (world.similar ?? 0);
      return ok(Array.from({ length: similar }, (_, i) => ({ recording_mbid: `s${i}`, score: 100 - i })));
    }
    if (url.includes("similar-artists")) {
      const found = url.includes("mbid-Seeder") ? Object.entries(world.scored ?? {}) : [];
      return ok(found.map(([name, score]) => ({ artist_mbid: `mbid-${name}`, name, score })), world.scoredStatus);
    }
    if (url.includes("/ws/2/url")) {
      const name = decodeURIComponent(url).split("spotify-")[1];
      return artistLinked ? ok({ relations: [{ artist: { id: `mbid-${name}`, name } }] }) : ok({}, 404);
    }
    if (url.includes("lb-radio/artist/") && url.includes("max_similar_artists=1&")) {
      const name = url.split("mbid-")[1].split("?")[0];
      const songs = name === "Seeder" ? ownSongs : ["Duet", "Solo"];
      return ownStatus ? ok({}, ownStatus) : ok({ [`mbid-${name}`]: songs.map((title) => ({ recording_mbid: `${name}/${title}` })) });
    }
    if (url.includes("lb-radio/artist/mbid-") && !url.includes("mbid-Seeder")) return ok({});
    if (url.includes("lb-radio/artist/mbid-Seeder")) {
      return ok(Object.fromEntries(["Seeder", ...Object.keys(artists)].map((name) => [
        `mbid-${name}`,
        artistSongs.map((title) => ({ recording_mbid: `${name}/${title}`, similar_artist_mbid: `mbid-${name}` })),
      ])));
    }
    if (url.includes("popularity/artist")) {
      return ok(body.artist_mbids.map((id: string) => ({
        artist_mbid: id,
        total_user_count: id === "mbid-Seeder" ? 1000 : (artists[id.slice(5)] ?? world.sizes?.[id.slice(5)]),
      })));
    }
    if (url.includes("lb-radio/tags")) {
      return ok(Array.from({ length: fill }, (_, i) => ({ recording_mbid: `f${i}` })));
    }
    if (url.includes("metadata/recording")) {
      return ok(Object.fromEntries(body.recording_mbids.map((id: string) => [id, details(id)])));
    }
    if (url.includes("popularity/recording")) return ok([]);
    if (url.includes("spotify-id-from-mbid")) {
      return ok(body.map(({ recording_mbid: id }: { recording_mbid: string }) => ({
        recording_mbid: id,
        spotify_track_ids: unlinked.includes(Number(id.slice(1))) ? [] : [`sp-${id}`],
      })));
    }
    throw new Error(`unexpected request: ${url}`);
  });
  return calls;
}

let clock: NodeJS.Timeout;
beforeEach(() => {
  // MusicBrainz is asked once a second, so let that second pass quickly.
  clock = setInterval(() => vi.isFakeTimers() && vi.advanceTimersByTime(500), 2);
  resetHttp();
  resetListenBrainz();
  resetSpotify();
  vi.stubEnv("SPOTIFY_CLIENT_ID", "id");
  vi.stubEnv("SPOTIFY_CLIENT_SECRET", "secret");
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  clearInterval(clock);
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("getTraits", () => {
  it("returns the song's sounds and year, and suggests the most telling ones", async () => {
    build({ seedTags: ["soul", "funk", "neo soul"] });
    const traits = await getTraits("seedtrack");
    expect(traits).toMatchObject({ status: "ok", suggested: ["funk", "neo soul"], year: 2015 });
    expect(traits.sounds).toEqual(["funk", "neo soul", "soul"].map((name) => ({ name, like: [] })));
  });

  it("is limited when the song has no sounds, and no_data when it can't be matched", async () => {
    build({ seedTags: [] });
    expect(await getTraits("seedtrack")).toEqual({ status: "limited", sounds: [], suggested: [], year: 2015 });
    resetHttp();
    resetListenBrainz();
    build({ matched: false, artistLinked: false });
    expect(await getTraits("seedtrack")).toEqual({ status: "no_data", sounds: [], suggested: [], year: null });
  });

  it("offers sounds shared by similar artists when the song has none, without suggesting any", async () => {
    build({ seedTags: [], artists: { A: 900, B: 1100 }, artistTags: ["trap", "latin"] });
    expect(await getTraits("seedtrack")).toEqual({
      status: "limited",
      sounds: [{ name: "trap", like: ["B", "A"] }, { name: "latin", like: ["B", "A"] }],
      suggested: [],
      year: 2015,
    });
  });

  it("does not offer a sound that a single similar artist has", async () => {
    build({ seedTags: [], artists: { A: 900 } });
    expect(await getTraits("seedtrack")).toMatchObject({ sounds: [], suggested: [] });
  });

  it("starts from the artist when only the artist is known", async () => {
    build({ matched: false, artists: { A: 900, B: 1100 } });
    expect(await getTraits("seedtrack")).toMatchObject({ status: "limited", suggested: [], year: 2015 });
  });

  it("has no data when only the artist is known and no one is similar", async () => {
    build({ matched: false });
    expect(await getTraits("seedtrack")).toMatchObject({ status: "no_data" });
  });

  it("suggests genres that only Spotify lists, naming artists that have them", async () => {
    build({ seedTags: [], similar: 30, genres: { Seeder: ["latin r&b"], "Artist s1": ["latin r&b"], "Artist s2": ["latin r&b"] } });
    const traits = await getTraits("seedtrack");
    expect(traits).toMatchObject({ status: "ok", suggested: ["latin r&b"] });
    expect(traits.sounds[0]).toEqual({ name: "latin r&b", like: ["Artist s1", "Artist s2"] });
  });

  it("doesn't use the genres of a different artist with a linked song", async () => {
    const linkedAs: Record<string, [string, string]> = { "sp-s1": ["Title s1", "Karaoke"], "sp-s2": ["Title s2", "Karaoke"] };
    build({ seedTags: [], similar: 30, linkedAs, genres: { Karaoke: ["polka"] } });
    expect((await getTraits("seedtrack")).sounds.map((s) => s.name)).not.toContain("polka");
  });

  it("still answers when Spotify's genres can't be loaded", async () => {
    build({ seedTags: ["funk"], similar: 30, genresStatus: 403 });
    expect(await getTraits("seedtrack")).toMatchObject({ status: "ok", suggested: ["funk"] });
    expect((await discover("seedtrack", { ...any, sounds: ["funk"] })).results).toHaveLength(20);
  });
});

describe("discover", () => {
  it("returns up to 20 linked songs with covers and reasons", async () => {
    const calls = build({ similar: 60 });
    const found = await discover("seedtrack", any);
    expect(found.status).toBe("ok");
    expect(found.results).toHaveLength(20);
    expect(found.results[0]).toEqual({
      id: "sp-s0",
      title: "Title s0",
      artist: "Artist s0",
      album: "Album",
      cover: "http://img/mid",
      year: 2015,
      spotifyUrl: "https://open.spotify.com/track/sp-s0",
      match: "strong",
      reasons: ["Shares soul", "Played by the same listeners"],
    });
    expect(calls.some((c) => c.includes("lb-radio/tags"))).toBe(false);
  });

  it("returns no_data when the song can't be matched", async () => {
    build({ matched: false, artistLinked: false, similar: 50 });
    expect(await discover("seedtrack", any)).toEqual({ status: "no_data", results: [] });
  });

  it("fills from the sounds when there are no similar songs, and calls them all close", async () => {
    build({ similar: 0, fill: 12 });
    const found = await discover("seedtrack", any);
    expect(found.status).toBe("limited");
    expect(found.results).toHaveLength(12);
    expect(found.results.every((r) => r.match === "close")).toBe(true);
  });

  it("returns no_data when there is nothing similar and no sounds to fill from", async () => {
    build({ similar: 0, fill: 12, seedTags: [] });
    expect(await discover("seedtrack", any)).toEqual({ status: "no_data", results: [] });
  });

  it("is limited with fewer than 5 strong matches", async () => {
    build({ similar: 4 });
    expect((await discover("seedtrack", any)).status).toBe("limited");
  });

  it("searches Spotify for at most 5 songs without a link, accepting only the same song", async () => {
    const unlinked = [0, 1, 2, 3, 4, 5, 6];
    const calls = build({ similar: 12, unlinked, searchFinds: true });
    const found = await discover("seedtrack", any);
    expect(calls.filter((c) => c.includes("/v1/search"))).toHaveLength(5);
    expect(found.results.map((r) => r.title)).not.toContain("Title s5");
    expect(found.results[0].title).toBe("Title s0");
    expect(found.results).toHaveLength(10);

    resetHttp();

    resetListenBrainz();
    resetSpotify();
    build({ similar: 12, unlinked, searchFinds: false });
    const strict = await discover("seedtrack", any);
    expect(strict.results.map((r) => r.title)).not.toContain("Other");
    expect(strict.results).toHaveLength(5);
  });

  it("drops one song, not all of them, when looking it up fails", async () => {
    build({ similar: 12, unlinked: [0], searchStatus: 400 });
    const found = await discover("seedtrack", any);
    expect(found.results).toHaveLength(11);
  });

  it("drops a link to a cover or a different song", async () => {
    build({ similar: 12, linkedAs: { "sp-s0": ["Title s0", "Karaoke Band"], "sp-s1": ["Another tune", "Artist s1"] } });
    const artists = (await discover("seedtrack", any)).results.map((r) => `${r.artist} ${r.title}`);
    expect(artists).not.toContain("Karaoke Band Title s0");
    expect(artists).not.toContain("Artist s1 Another tune");
    expect(artists).toHaveLength(10);
  });

  it("accepts a link whose title is only written longer", async () => {
    build({ similar: 12, linkedAs: { "sp-s0": ["Title s0: Sessions, Vol. 1", "Artist s0"] } });
    expect((await discover("seedtrack", any)).results[0].title).toBe("Title s0: Sessions, Vol. 1");
  });

  it("asks for a sound the user chose, not one the song lacks", async () => {
    build({ similar: 10, seedTags: ["soul"] });
    await expect(discover("seedtrack", { ...any, sounds: ["polka"] })).rejects.toMatchObject({ code: "bad_request" });
  });
});

describe("a song with several versions", () => {
  it("uses the better known one when the matched one has few similar songs", async () => {
    build({ similar: 0, mainSimilar: 40 });
    expect((await getTraits("seedtrack")).suggested).toEqual(["funk"]);
    const { results } = await discover("seedtrack", any);
    expect(results).toHaveLength(20);
    expect(results[0].reasons).toContain("Played by the same listeners");
    expect(results.map((r) => r.title)).not.toContain("Seed");
  });

  it("keeps the matched one when the other is no better, or can't be looked up", async () => {
    build({ similar: 4, mainSimilar: 2 });
    expect((await getTraits("seedtrack")).suggested).toEqual(["soul"]);
    resetHttp();
    resetListenBrainz();
    build({ similar: 4, mainSimilar: 40, nameStatus: 400 });
    expect((await discover("seedtrack", any)).results).toHaveLength(4);
  });

  it("doesn't look when the matched one has plenty", async () => {
    const calls = build({ similar: 40, mainSimilar: 60 });
    await getTraits("seedtrack");
    expect(calls.some((c) => c.includes("/ws/2/recording?"))).toBe(false);
  });
});

describe("discover by a sound that only Spotify lists", () => {
  const genres = { Seeder: ["latin r&b"], "Artist s20": ["latin r&b"], "Artist s25": ["Latin R&B"] };

  it("raises songs by artists that have it", async () => {
    build({ similar: 60, genres });
    const { results } = await discover("seedtrack", { ...any, sounds: ["latin r&b"] });
    expect(results.slice(0, 2).map((r) => r.artist)).toEqual(["Artist s20", "Artist s25"]);
    expect(results[0]).toMatchObject({ match: "strong", reasons: ["Shares latin r&b", "Played by the same listeners"] });
  });

  it("uses one spelling, so either way of writing it matches", async () => {
    build({ seedTags: ["corrido tumbado"], similar: 30, genres: { "Artist s9": ["corridos tumbados"] } });
    const { results } = await discover("seedtrack", { ...any, sounds: ["corrido tumbado"] });
    expect(results[0]).toMatchObject({ artist: "Artist s9", reasons: ["Shares corrido tumbado", "Played by the same listeners"] });
  });

  it("accepts another spelling, and says what to do when a sound is no longer offered", async () => {
    build({ seedTags: ["corrido tumbado"], similar: 30 });
    const { results } = await discover("seedtrack", { ...any, sounds: ["corridos tumbados"] });
    expect(results).toHaveLength(20);
    await expect(discover("seedtrack", { ...any, sounds: ["polka"] })).rejects.toMatchObject({
      code: "bad_request", message: expect.stringContaining("Pick the song again"),
    });
  });

  it("accepts every sound it offered, even if Spotify's genres then fail", async () => {
    build({ similar: 60, genres });
    const { suggested } = await getTraits("seedtrack");
    expect(suggested).toContain("latin r&b");
    resetSpotify();
    build({ similar: 60, genresStatus: 403 });
    expect((await discover("seedtrack", { ...any, sounds: suggested })).results).toHaveLength(20);
  });

  it("never looks up the same song on Spotify twice", async () => {
    const asked: string[] = [];
    build({ artists: { A: 900, B: 1100 }, ownSongs: ["One", "Two"] });
    const pretend = globalThis.fetch;
    vi.stubGlobal("fetch", async (url: string, init?: { body?: string }) => {
      if (url.includes("spotify-id-from-mbid")) {
        asked.push(...JSON.parse(init!.body!).map((s: { recording_mbid: string }) => s.recording_mbid));
      }
      return pretend(url, init);
    });
    const { suggested } = await getTraits("seedtrack");
    await discover("seedtrack", { ...any, sounds: suggested });
    expect(asked.length).toBeGreaterThan(0);
    expect(new Set(asked).size).toBe(asked.length);
  });

  it("asks Spotify about artists once, for up to 50", async () => {
    const calls = build({ similar: 60, genres });
    await getTraits("seedtrack");
    await discover("seedtrack", any);
    await discover("seedtrack", { ...any, era: "older" });
    const asked = calls.filter((c) => c.includes("/v1/artists?"));
    expect(asked).toHaveLength(1);
    expect(new URL(asked[0]).searchParams.get("ids")!.split(",").length).toBeLessThanOrEqual(50);
  });
});

describe("discover from similar artists", () => {
  const artists = { Near: 900, Also: 1500, Tiny: 400, Superstar: 200_000 };

  it("uses them when few songs are similar, and calls them close", async () => {
    build({ artists });
    const found = await discover("seedtrack", any);
    expect(found.status).toBe("limited");
    expect(found.results.map((r) => r.artist)).toEqual(expect.arrayContaining(["Near", "Also", "Tiny"]));
    expect(found.results.every((r) => r.match === "close")).toBe(true);
    expect(found.results[0].reasons).toContain("From a similar artist");
    expect(found.results[0].reasons).not.toContain("Played by the same listeners");
  });

  it("puts artists of a similar size first and leaves out superstars", async () => {
    build({ artists });
    const names = (await discover("seedtrack", any)).results.map((r) => r.artist);
    expect(names.slice(0, 2)).toEqual(["Near", "Near"]);
    expect(names).not.toContain("Superstar");
    expect(names).not.toContain("Seeder");
  });

  it("is not used when there are plenty of similar songs", async () => {
    const calls = build({ similar: 30, artists });
    await discover("seedtrack", any);
    expect(calls.some((c) => c.includes("lb-radio/artist") && !c.includes("max_similar_artists=1&"))).toBe(false);
  });

  it("keeps similar songs above songs from similar artists", async () => {
    build({ similar: 3, artists });
    const { results } = await discover("seedtrack", any);
    expect(results.slice(0, 3).every((r) => r.reasons.includes("Played by the same listeners"))).toBe(true);
    expect(results.length).toBeGreaterThan(3);
  });

  it("tops up a list that would come up short", async () => {
    build({ similar: 12, artists });
    expect((await discover("seedtrack", any)).results.length).toBeGreaterThan(12);
  });

  it("leaves out remixes, live versions and intros", async () => {
    const artistSongs = ["Hit (Tony Remix)", "Hit - Live", "Intro", "Hit"];
    build({ artists: { Near: 900 }, artistSongs });
    expect((await discover("seedtrack", any)).results.map((r) => r.title)).toEqual(["Hit"]);
  });

  it("accepts a sound from similar artists, without claiming the original has it", async () => {
    build({ seedTags: [], artists });
    const found = await discover("seedtrack", { ...any, sounds: ["trap"] });
    expect(found.results[0].reasons).toContain("Matches trap");
    expect(found.results[0].reasons.join()).not.toContain("Shares");
    await expect(discover("seedtrack", { ...any, sounds: ["polka"] })).rejects.toMatchObject({ code: "bad_request" });
  });

  it("works when the song is unknown but its artist is not", async () => {
    const calls = build({ matched: false, artists });
    const found = await discover("seedtrack", any);
    expect(found.results.length).toBeGreaterThan(0);
    expect(calls.find((c) => c.includes("/ws/2/url"))).toContain(encodeURIComponent("https://open.spotify.com/artist/spotify-Seeder"));
    expect(calls.some((c) => c.includes("similar-recordings"))).toBe(false);
  });
});

describe("discover from artists they have recorded with", () => {
  const artists = { Near: 1000, Also: 1000 };
  const recordedWith = { Duet: "Judeline" };
  const ownSongs = ["Duet", "Alone"];
  const others = (results: { artist: string; reasons: string[] }[]) => results.filter((r) => r.artist !== "Seeder");

  it("puts them ahead of similar artists, and says why", async () => {
    build({ artists, ownSongs, recordedWith, sizes: { Judeline: 1000 } });
    const found = others((await discover("seedtrack", any)).results);
    expect(found.slice(0, 2).map((r) => r.artist)).toEqual(["Judeline", "Judeline"]);
    expect(found[0].reasons).toContain("Has recorded with this artist");
    expect(found.map((r) => r.artist)).toContain("Near");
  });

  it("gives that reason when they are also listed as similar", async () => {
    build({ artists: { ...artists, Judeline: 1000 }, ownSongs, recordedWith });
    const found = others((await discover("seedtrack", any)).results);
    expect(found[0]).toMatchObject({ artist: "Judeline", reasons: expect.arrayContaining(["Has recorded with this artist"]) });
    expect(found.filter((r) => r.artist === "Judeline")).toHaveLength(2);
  });

  it("puts a far bigger star after similar artists of the same size", async () => {
    build({ artists, ownSongs, recordedWith, sizes: { Judeline: 60_000 } });
    const names = others((await discover("seedtrack", any)).results).map((r) => r.artist);
    expect(names[0]).not.toBe("Judeline");
    expect(names).toContain("Judeline");
  });

  it("ignores songs credited to a crowd", async () => {
    build({ artists, ownSongs, recordedWith: { Duet: "Judeline,B,C,D" }, sizes: { Judeline: 1000 } });
    expect((await discover("seedtrack", any)).results.map((r) => r.artist)).not.toContain("Judeline");
  });

  it("does not ask when there are plenty of similar songs", async () => {
    const calls = build({ similar: 30, ownSongs, recordedWith });
    await discover("seedtrack", any);
    expect(calls.some((c) => c.includes("mbid-Judeline"))).toBe(false);
    expect(calls.some((c) => c.includes("similar-artists"))).toBe(false);
  });
});

describe("discover from artists that ListenBrainz scores as similar", () => {
  const artists = { Radio: 1000 };
  const sizes = { Niche: 1000, Famous: 60_000, C: 50_000, D: 50_000, E: 50_000 };
  const scored = { Famous: 50, Niche: 40, C: 10, D: 10, E: 10 };

  it("puts them first, the ones that stand out for their size ahead", async () => {
    build({ artists, sizes, scored });
    const names = (await discover("seedtrack", any)).results.map((r) => r.artist);
    expect(names.slice(0, 4)).toEqual(["Niche", "Niche", "Famous", "Famous"]);
    expect(names).toContain("Radio");
  });

  it("asks only about the main artist of a collaboration", async () => {
    const calls = build({ artists, scored, sizes, partner: "Friend" });
    await discover("seedtrack", any);
    expect(calls.filter((c) => c.includes("similar-artists"))).toHaveLength(1);
  });

  it("ignores a list too short to trust, and manages without one", async () => {
    build({ artists, sizes, scored: { Famous: 50, C: 10 } });
    expect((await discover("seedtrack", any)).results.map((r) => r.artist)).not.toContain("Famous");
    resetHttp();
    resetListenBrainz();
    build({ artists, scoredStatus: 400 });
    expect((await discover("seedtrack", any)).results.map((r) => r.artist)).toContain("Radio");
  });
});

describe("discover from the same artist", () => {
  const ownSongs = ["One", "Two", "Three", "Four", "Five", "Two (Live)", "Seed"];
  const own = (results: { artist: string }[], name = "Seeder") => results.filter((r) => r.artist === name);

  it("includes the artist's other songs, even when plenty are similar", async () => {
    build({ similar: 60, ownSongs });
    const { results } = await discover("seedtrack", any);
    expect(results).toHaveLength(20);
    expect(own(results)).toHaveLength(4);
    expect(own(results)[0]).toMatchObject({ reasons: expect.arrayContaining(["Same artist"]) });
    expect(results.map((r) => r.title)).not.toContain("Seed");
    expect(results.map((r) => r.title)).not.toContain("Two (Live)");
  });

  it("also uses a second artist that only Spotify credits", async () => {
    build({ similar: 60, ownSongs, partner: "Friend" });
    const { results } = await discover("seedtrack", any);
    expect(own(results, "Friend")).toHaveLength(2);
    expect(own(results)).toHaveLength(2);
  });

  it("looks up both artists of a collaboration at the same time", async () => {
    const calls = build({ partner: "Friend", artists: { A: 900 } });
    await getTraits("seedtrack");
    const similar = calls.filter((c) => c.includes("lb-radio/artist/") && c.includes("max_similar_artists=40"));
    expect(similar).toHaveLength(4);
    const places = similar.map((c) => calls.indexOf(c));
    // Nothing but the same kind of lookup in between, so neither artist waits for the other.
    const between = calls.slice(places[0], places[3] + 1);
    expect(between.every((c) => c.includes("lb-radio/artist/") || c.includes("similar-artists"))).toBe(true);
  });

  it("still answers when the artist's songs can't be loaded", async () => {
    build({ similar: 30, ownStatus: 400 });
    expect((await discover("seedtrack", any)).results).toHaveLength(20);
  });

  it("falls back to the artist's songs on Spotify when nothing else is known", async () => {
    build({ seedTags: [], spotifySongs: ["Uno", "Dos", "Dos (Live)", "Seed"] });
    const found = await discover("seedtrack", any);
    expect(found.status).toBe("limited");
    expect(found.results.map((r) => r.title)).toEqual(["Uno", "Dos"]);
    expect(found.results[0]).toMatchObject({ match: "close", reasons: ["Same artist"] });
    expect(found.results[0]).not.toHaveProperty("artistIds");
  });

  it("does the same when neither the song nor the artist can be matched", async () => {
    build({ matched: false, artistLinked: false, spotifySongs: ["Uno"] });
    expect(await getTraits("seedtrack")).toEqual({ status: "limited", sounds: [], suggested: [], year: 2015 });
    expect((await discover("seedtrack", any)).results.map((r) => r.title)).toEqual(["Uno"]);
  });
});

describe("Spotify setup", () => {
  it("says so when the keys are missing or refused", async () => {
    build({});
    vi.stubEnv("SPOTIFY_CLIENT_SECRET", "");
    await expect(searchSongs("x")).rejects.toMatchObject({ code: "setup_missing" });
    vi.stubEnv("SPOTIFY_CLIENT_SECRET", "wrong");
    build({ spotify: 400 });
    await expect(searchSongs("x")).rejects.toMatchObject({ code: "setup_missing" });
  });
});
