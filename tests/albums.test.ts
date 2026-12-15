import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { discoverAlbums, getAlbumTraits } from "@/lib/albums";
import { resetHttp } from "@/lib/http";
import { resetListenBrainz } from "@/lib/listenbrainz";
import { resetSpotify } from "@/lib/spotify";
import type { Filters } from "@/lib/types";

const any: Filters = { sounds: [], era: "any", reach: "any" };

/** "Artist/Album/Song", with guests as "Artist+Guest/Album/Song". Album options follow a colon. */
type World = {
  /** Songs on the original album, or [] when none can be matched. */
  matched?: string[];
  similar?: string[];
  /** Songs by the original artist. */
  own?: string[];
  /** Songs by similar artists. */
  related?: string[];
  tags?: Record<string, string[]>;
  genres?: Record<string, string[]>;
  genresStatus?: number;
  relatedStatus?: number;
  /** Type, number of songs and year of an album, by name. */
  albums?: Record<string, { type?: string; songs?: number; year?: number }>;
  years?: Record<string, number>;
  listeners?: Record<string, number>;
  /** What Spotify really has for a song. */
  linkedAs?: Record<string, string>;
  artistLinked?: boolean;
  /** The original artist's albums, straight from Spotify. */
  onSpotify?: string[];
  seedArtists?: string[];
};

const parse = (id: string) => {
  const [artists, album, title] = id.split("/");
  return { artists: artists.split("+"), album, title };
};

function build(world: World) {
  const { matched = ["Seeder/Debut/One", "Seeder/Debut/Two"], similar = [], own = [], related = [], linkedAs = {}, albums = {} } = world;
  const calls: string[] = [];
  const albumOf = (name: string, artists: string[]) => ({
    id: `album-${artists[0]}-${name}`, name, album_type: albums[name]?.type ?? "album", total_tracks: albums[name]?.songs ?? 10,
    release_date: `${albums[name]?.year ?? 2015}-01-01`, images: [], artists: artists.map((a) => ({ id: `sp-${a}`, name: a })),
  });
  const seedArtists = world.seedArtists ?? ["Seeder"];

  vi.stubGlobal("fetch", async (input: string, init?: { body?: unknown }) => {
    const url = new URL(input);
    calls.push(decodeURIComponent(String(url)));
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
    const ok = (data: unknown, status = 200) => Response.json(data, { status });
    const path = url.pathname;

    if (url.host === "accounts.spotify.com") return ok({ access_token: "t", expires_in: 3600 });
    if (path.startsWith("/v1/albums/")) {
      const items = ["One", "Two"].map((name) => ({ id: name, name, artists: seedArtists.map((a) => ({ name: a })) }));
      return ok({ ...albumOf("Debut", seedArtists), tracks: { items, next: null } });
    }
    if (path === "/v1/tracks") {
      return ok({
        tracks: url.searchParams.get("ids")!.split(",").map((id) => {
          const { artists, album, title } = parse(linkedAs[id] ?? id);
          return { id, name: title, artists: artists.map((a) => ({ id: `sp-${a}`, name: a })), album: albumOf(album, artists.slice(0, 1)) };
        }),
      });
    }
    if (path === "/v1/artists") {
      const ids = url.searchParams.get("ids")!.split(",");
      return ok({ artists: ids.map((id) => ({ id, genres: world.genres?.[id.slice(3)] ?? [], popularity: 50 })) }, world.genresStatus);
    }
    if (path.startsWith("/v1/artists/")) return ok({ items: (world.onSpotify ?? []).map((name) => albumOf(name, ["Seeder"])) });
    if (path.includes("acr-lookup")) {
      return ok(matched.map((id, index) => ({
        index, recording_mbid: id, recording_name: parse(id).title, artist_credit_name: parse(id).artists[0],
      })));
    }
    if (path.includes("similar-recordings")) {
      return ok(similar.map((id, i) => ({ recording_mbid: id, reference_mbid: matched[0], score: 100 - i })));
    }
    if (path.includes("similar-artists")) return ok([]);
    if (path.includes("/ws/2/url")) {
      const artist = { id: "mbid-Seeder", name: "Seeder" };
      return (world.artistLinked ?? true) ? ok({ relations: [{ artist }] }) : ok({}, 404);
    }
    if (path.includes("lb-radio/artist/")) {
      const name = path.split("mbid-")[1];
      if (url.searchParams.get("max_similar_artists") === "1") {
        const songs = name === "Seeder" ? own : related.filter((id) => parse(id).artists[0] === name);
        return ok({ [`mbid-${name}`]: songs.map((id) => ({ recording_mbid: id })) });
      }
      const byArtist = Map.groupBy(related, (id) => `mbid-${parse(id).artists[0]}`);
      return ok(Object.fromEntries([...byArtist].map(([id, songs]) => [id, songs.map((s) => ({ recording_mbid: s }))])), world.relatedStatus);
    }
    if (path.includes("popularity/artist")) {
      return ok(body.artist_mbids.map((id: string) => ({ artist_mbid: id, total_user_count: 1000 })));
    }
    if (path.includes("popularity/recording")) {
      return ok(body.recording_mbids.map((id: string) => ({ recording_mbid: id, total_user_count: world.listeners?.[id] ?? 100 })));
    }
    if (path.includes("metadata/recording")) {
      return ok(Object.fromEntries(body.recording_mbids.map((id: string) => {
        const { artists, title } = parse(id);
        return [id, {
          recording: { name: title },
          artist: { name: artists.join(" & "), artists: artists.map((name) => ({ artist_mbid: `mbid-${name}`, name })) },
          release: { year: world.years?.[id] ?? 2015 },
          tag: { recording: (world.tags?.[id] ?? []).map((tag) => ({ tag, count: 1, genre_mbid: tag })) },
        }];
      })));
    }
    if (path.includes("spotify-id-from-mbid")) {
      return ok(body.map(({ recording_mbid: id }: { recording_mbid: string }) => ({ recording_mbid: id, spotify_track_ids: [id] })));
    }
    throw new Error(`unexpected request: ${url}`);
  });
  return calls;
}

let clock: NodeJS.Timeout;
beforeEach(() => {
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

const find = async (filters: Partial<Filters> = {}) => (await discoverAlbums("seed", { ...any, ...filters })).results;
const titles = async (filters: Partial<Filters> = {}) => (await find(filters)).map((a) => a.title);

describe("discoverAlbums", () => {
  it("returns the albums that similar songs are on, with reasons", async () => {
    const soul = { "Seeder/Debut/One": ["soul"], "A/First/x": ["soul"] };
    build({ similar: ["A/First/x", "B/Second/y"], tags: soul });
    expect((await find())[0]).toEqual({
      id: "album-A-First", title: "First", artist: "A", cover: null, year: 2015, songCount: 10,
      spotifyUrl: "https://open.spotify.com/album/album-A-First",
      match: "strong", reasons: ["Shares soul", "Played by the same listeners"],
    });
    expect((await find())[1]).toMatchObject({ title: "Second", match: "close" });
  });

  it("puts an album with several similar songs above one with a single song", async () => {
    build({ similar: ["A/First/x", "B/Second/y", "B/Second/z", "B/Second/w"] });
    expect(await titles()).toEqual(["Second", "First"]);
  });

  it("counts editions as one album, and never returns the original in any edition", async () => {
    build({ similar: ["A/First/x", "A/First (Deluxe)/y", "Seeder/Debut (Deluxe Edition)/z", "Seeder/Debut/w"] });
    expect(await titles()).toEqual(["First"]);
  });

  it("leaves out singles, compilations, live albums and songs linked to someone else's version", async () => {
    build({
      similar: ["A/Single/x", "B/Hits/y", "C/Tour (Live)/z", "D/Real/q", "E/Good/w"],
      albums: { Single: { type: "single", songs: 1 }, Hits: { type: "compilation" } },
      linkedAs: { "D/Real/q": "Karaoke/Real/q" },
    });
    expect(await titles()).toEqual(["Good"]);
  });

  it("returns at most 12, one for each artist", async () => {
    const many = Array.from({ length: 30 }, (_, i) => `Artist ${i % 20}/Album ${i}/x`);
    build({ similar: many });
    const found = await find();
    expect(found).toHaveLength(12);
    expect(new Set(found.map((a) => a.artist)).size).toBe(12);
  });

  it("holds places for two other albums by the same artist", async () => {
    const similar = Array.from({ length: 20 }, (_, i) => `Artist ${i}/Album ${i}/x`);
    build({ similar, own: ["Seeder/Second/a", "Seeder/Third/b", "Seeder/Fourth/c", "Seeder/Debut/One"] });
    const own = (await find()).filter((a) => a.artist === "Seeder");
    expect(own).toHaveLength(2);
    expect(own.every((a) => a.reasons.includes("Same artist"))).toBe(true);
  });

  it("says someone else's album with a song by the artist is by a collaborator, not the artist", async () => {
    build({
      own: ["Friend+Seeder/Theirs/a", "Seeder/Second/b", "Seeder+Pal/Pals/c"],
      linkedAs: { "Seeder+Pal/Pals/c": "Pal+Seeder/Pals/c" },
    });
    expect((await find()).map((a) => [a.title, a.artist, a.reasons[0]]).sort()).toEqual([
      ["Pals", "Pal", "Has recorded with this artist"],
      ["Second", "Seeder", "Same artist"],
      ["Theirs", "Friend", "Has recorded with this artist"],
    ]);
  });

  it("uses related artists when no songs are similar, guests on the album first", async () => {
    build({
      matched: ["Seeder/Debut/One", "Seeder+Guest/Debut/Two"],
      related: ["Other/Theirs/x", "Guest/Solo/y"],
    });
    expect((await find()).map((a) => [a.title, a.match, a.reasons])).toEqual([
      ["Solo", "close", ["Has recorded with this artist"]],
      ["Theirs", "close", ["From a similar artist"]],
    ]);
  });

  it("doesn't look for related artists when there are plenty of similar songs", async () => {
    const calls = build({ similar: Array.from({ length: 120 }, (_, i) => `Artist ${i}/Album ${i}/x`) });
    await find();
    expect(calls.some((c) => c.includes("lb-radio") && !c.includes("max_similar_artists=1&"))).toBe(false);
  });

  it("raises albums with the chosen sound, era and reach", async () => {
    build({
      similar: ["A/First/x", "B/Second/y", "C/Third/z"],
      tags: { "Seeder/Debut/One": ["soul", "funk"], "C/Third/z": ["funk"], "A/First/x": ["soul"] },
      albums: { Second: { year: 1990 } }, years: { "B/Second/y": 1990 },
      listeners: { "A/First/x": 5, "B/Second/y": 900, "C/Third/z": 800 },
    });
    expect((await find({ sounds: ["funk"] }))[0]).toMatchObject({ title: "Third", reasons: ["Shares funk", "Played by the same listeners"] });
    expect((await find({ era: "older" }))[0]).toMatchObject({ title: "Second", year: 1990 });
    expect((await find({ reach: "deeper" }))[0]).toMatchObject({ title: "First" });
    expect(await titles({ era: "older" })).toHaveLength(3);
  });

  it("dates a reissue by its songs", async () => {
    build({ similar: ["A/First/x", "B/Second/y"], years: { "A/First/x": 1994, "B/Second/y": 2014 } });
    expect((await find()).map((a) => a.year)).toEqual([1994, 2015]);
  });

  it("refuses a sound that wasn't offered", async () => {
    build({ similar: ["A/First/x"] });
    await expect(find({ sounds: ["polka"] })).rejects.toMatchObject({ code: "bad_request", message: expect.stringContaining("album") });
  });

  it("starts from the artist when no songs are matched", async () => {
    const calls = build({ matched: [], related: ["Other/Theirs/x"] });
    expect(await titles()).toEqual(["Theirs"]);
    expect(calls.some((c) => c.includes("/ws/2/url"))).toBe(true);
  });

  it("falls back to the artist's other albums, and then says there is no data", async () => {
    build({ matched: [], artistLinked: false, onSpotify: ["Debut", "Other", "Tour (Live)"] });
    expect(await discoverAlbums("seed", any)).toMatchObject({
      status: "limited", results: [{ title: "Other", match: "close", reasons: ["Same artist"] }],
    });
    expect(await getAlbumTraits("seed")).toMatchObject({ status: "limited", sounds: [], year: 2015 });
    resetHttp();
    build({ matched: [], artistLinked: false });
    expect(await discoverAlbums("seed", any)).toEqual({ status: "no_data", results: [] });
    expect(await getAlbumTraits("seed")).toEqual({ status: "no_data", sounds: [], suggested: [], year: null });
  });

  it("still answers when genres or related artists can't be loaded", async () => {
    build({ similar: ["A/First/x"], genresStatus: 403, relatedStatus: 400 });
    expect(await titles()).toEqual(["First"]);
  });

  it("remembers an album, so refining asks for nothing new", async () => {
    const calls = build({ similar: ["A/First/x"], tags: { "Seeder/Debut/One": ["soul"] } });
    await getAlbumTraits("seed");
    const before = calls.length;
    await find({ sounds: ["soul"] });
    expect(calls).toHaveLength(before);
  });
});

describe("getAlbumTraits", () => {
  it("suggests the sounds most of the album has", async () => {
    build({ similar: ["A/First/x"], tags: { "Seeder/Debut/One": ["funk", "disco", "polka"], "Seeder/Debut/Two": ["funk", "disco"] } });
    expect(await getAlbumTraits("seed")).toMatchObject({ status: "ok", suggested: ["disco", "funk"], year: 2015 });
  });

  it("uses the genres Spotify lists for the artist", async () => {
    build({ genres: { Seeder: ["latin r&b"], A: ["latin r&b"], B: ["latin r&b"] }, similar: ["A/First/x", "B/Second/y"] });
    const traits = await getAlbumTraits("seed");
    expect(traits.suggested).toEqual(["latin r&b"]);
    expect(traits.sounds[0].like).toEqual(["A", "B"]);
    expect((await find({ sounds: ["latin r&b"] }))[0]).toMatchObject({ match: "strong" });
  });
});
