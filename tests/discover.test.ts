import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { discover, getTraits } from "@/lib/matching/discover";
import { resetHttp } from "@/lib/services/http";
import { resetListenBrainz } from "@/lib/services/listenbrainz";
import { resetSpotify, searchSongs } from "@/lib/services/spotify";
import { emptyFilters } from "@/lib/types";
import { POST } from "@/app/api/discover/route";

const seedId = "7eqoqGkKwgOaWNNHx90uEZ";
const soul = { ...emptyFilters(), genre: ["soul"] };
const post = (filters: unknown) => POST(new Request("http://localhost/api/discover", {
  method: "POST", body: JSON.stringify({ songId: seedId, filters }),
}));

type World = {
  matched?: boolean;
  rbStatus?: number;
  rbSongs?: number;
  lbStatus?: number;
  similar?: number;
  seedTags?: string[];
  overlap?: boolean;
  /** MusicBrainz and ListenBrainz can't be reached. */
  brainzDown?: boolean;
  /** The broader list of related artists never arrives. */
  slowRadio?: boolean;
  /** MusicBrainz knows the general recommendations too. */
  rbKnown?: boolean;
  /** What Spotify really has under a linked id. */
  linkedAs?: Record<string, [title: string, artist: string]>;
  spotify?: number;
  /** Similar artists, with how many listeners each has. The original artist has 1000. */
  artists?: Record<string, number>;
  artistTags?: string[];
  /** The genres Spotify lists, by artist name. */
  listed?: Record<string, string[]>;
  ownSongs?: string[];
  recordedWith?: Record<string, string>;
  /** Made-up lyrics, by artist or by "Artist/Title". */
  lyrics?: Record<string, string>;
  /** How instrumental every song measures. */
  instrumental?: number;
};

const SPANISH = "yo no sé si tú me quieres pero no puedo dormir cuando la noche es larga y el mar está solo con la luna";
const ENGLISH = "i do not know if you want me but the night is long and all of the sea is alone with the moon for you";

const track = (id: string, title: string, artist: string) => ({
  id,
  name: title,
  artists: [{ id: `spotify-${artist}`, name: artist }],
  album: { name: "Album", release_date: "2015-01-01", images: [{ url: "http://img/big" }, { url: "http://img/mid" }] },
  external_ids: { isrc: "USAAA1500001" },
  external_urls: { spotify: `https://open.spotify.com/track/${id}` },
});
const meta = (title: string, artist: string, tags: string[]) => ({
  recording: { name: title, length: 200000 },
  artist: { name: artist, artists: [{ artist_mbid: `mbid-${artist}` }] },
  release: { year: 2015 },
  tag: { recording: tags.map((t) => ({ tag: t, count: 1, genre_mbid: t })) },
});

/** The seed, numbered songs s0, s1… and optional related artists. */
function build(world: World) {
  const { matched = true, similar = 0, seedTags = ["soul"], linkedAs = {} } = world;
  const { artists = {}, artistTags = ["trap", "latin"], ownSongs = [] } = world;
  const artistSongs = ["Hit", "Single"];
  const calls: string[] = [];
  // Songs by similar artists are numbered like "Judeline/Hit".
  const nameOf = (id: string): [title: string, artist: string] =>
    id.includes("/") ? [id.split("/")[1], id.split("/")[0]] : [`Title ${id}`, `Artist ${id}`];
  const details = (id: string) => {
    const song = id === "seed" ? meta("Seed", "Seeder", seedTags) :
      meta(...nameOf(id), id.includes("/") ? artistTags : ["soul"]);
    const guest = id.startsWith("Seeder/") ? world.recordedWith?.[id.split("/")[1]] : undefined;
    for (const name of guest?.split(",") ?? []) song.artist.artists.push({ artist_mbid: `mbid-${name}` });
    return song;
  };

  vi.stubGlobal("fetch", async (input: string, init?: { body?: unknown }) => {
    const url = String(input);
    calls.push(url);
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
    const ok = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });

    if (world.brainzDown && url.includes("brainz.org")) throw new TypeError("fetch failed");
    if (world.slowRadio && url.includes("mode=medium")) return new Promise<Response>(() => {});
    if (url.includes("reccobeats.com")) {
      const ids = new URL(url).searchParams.get("ids")?.split(",") ?? [];
      const href = (id: string) => "https://open.spotify.com/track/" + id;
      if (url.includes("/audio-features")) return ok({ content: ids.map(id => ({ id, href: href(id), energy: 0.5, instrumentalness: world.instrumental })) });
      if (url.includes("/recommendation")) {
        const content = Array.from({ length: world.rbSongs ?? 0 }, (_, i) => ({
          trackTitle: world.overlap ? "Title s0" : "RB " + i, id: "rb" + i, artists: [{ name: world.overlap ? "Artist s0" : "Artist" }],
          durationMs: 200000, href: href(String(i).padStart(22, "a")), isrc: i < 2 ? "USAAA1500002" : "USAAA1500001",
        }));
        return ok({ content }, world.rbStatus);
      }
      return ok({ content: [] });
    }
    if (url.includes("acr-lookup")) {
      return ok(world.rbKnown ? Array.from({ length: world.rbSongs ?? 0 }, (_, i) => ({ index: i, recording_mbid: `Artist/RB ${i}`, recording_name: `RB ${i}`, artist_credit_name: "Artist" })) : []);
    }
    if (url.includes("accounts.spotify.com")) return ok({ access_token: "t", expires_in: 3600 }, world.spotify);
    if (url.includes("/v1/artists?")) {
      const ids = new URL(url).searchParams.get("ids")!.split(",");
      return ok({ artists: ids.map(id => ({ id, genres: world.listed?.[id.slice(8)] ?? [], popularity: 50 })) });
    }
    if (url.includes("/v1/tracks/")) return ok(track(seedId, "Seed", "Seeder"));
    if (url.includes("/v1/tracks?")) {
      const ids = new URL(url).searchParams.get("ids")!.split(",");
      return ok({ tracks: ids.map((id) => track(id, ...(linkedAs[id] ?? nameOf(id.slice(3))))) });
    }
    if (url.includes("/ws/2/isrc/")) return matched ? ok({ recordings: [{ id: "seed", title: "Seed" }] }) : ok({}, 404);
    if (url.includes("/ws/2/recording?")) return ok({ recordings: [] });
    if (url.includes("similar-recordings/")) {
      return ok(Array.from({ length: similar }, (_, i) => ({ recording_mbid: `s${i}`, score: 100 - i })), world.lbStatus);
    }
    if (url.includes("similar-artists")) return ok([]);
    if (url.includes("/ws/2/artist/")) return ok({ genres: [{ name: "soul", count: 2, id: "soul" }] });
    if (url.includes("/ws/2/url")) {
      const name = decodeURIComponent(url).split("spotify-")[1];
      return ok({ relations: [{ artist: { id: `mbid-${name}`, name } }] });
    }
    if (url.includes("lb-radio/artist/") && url.includes("max_similar_artists=1&")) {
      const name = url.split("mbid-")[1].split("?")[0];
      const songs = name === "Seeder" ? ownSongs : ["Duet", "Solo"];
      return ok({ [`mbid-${name}`]: songs.map((title) => ({ recording_mbid: title.includes("/") ? title : `${name}/${title}` })) });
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
        total_user_count: id === "mbid-Seeder" ? 1000 : (artists[id.slice(5)] ?? 900),
      })));
    }
    if (url.includes("metadata/recording")) {
      return ok(Object.fromEntries(body.recording_mbids.map((id: string) => [id, details(id)])));
    }
    if (url.includes("popularity/recording")) return ok([]);
    if (url.includes("spotify-id-from-mbid")) {
      return ok(body.map(({ recording_mbid: id }: { recording_mbid: string }) => ({
        recording_mbid: id,
        spotify_track_ids: world.overlap && id === "s0" ? ["a".repeat(21) + "0"] : [`sp-${id}`],
      })));
    }
    if (url.includes("lrclib.net")) {
      const asked = new URL(url).searchParams;
      const [title, artist] = [asked.get("track_name")!, asked.get("artist_name")!];
      const words = world.lyrics?.[`${artist}/${title}`] ?? world.lyrics?.[artist];
      return ok(words ? [{ trackName: title, artistName: artist, instrumental: false, plainLyrics: words }] : []);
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
  vi.stubEnv("USE_SAMPLE_DATA", "false");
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

describe("song discovery", () => {
  it("reads the song's own genres", async () => {
    build({ seedTags: ["soul", "funk", "neo soul"] });
    const traits = await getTraits(seedId);
    expect(traits.options.genre.map(o => o.id)).toEqual(["funk", "neo soul", "soul"]);
    expect(traits.suggested.genre).toEqual(["funk"]);
  });

  it("offers genres from related artists that then find their songs", async () => {
    build({ seedTags: [], artists: { Judeline: 900, Feid: 800 }, artistTags: [], listed: { Judeline: ["flamenco"], Feid: ["flamenco"] } });
    const { options } = await getTraits(seedId);
    const flamenco = options.genre.find(o => o.label === "flamenco")!;
    expect(flamenco).toMatchObject({ evidence: "related", match: expect.any(Number) });
    const { results } = await discover(seedId, { ...emptyFilters(), genre: [flamenco.id] });
    expect(new Set(results.map(r => r.artist))).toEqual(new Set(["Judeline", "Feid"]));
  });

  it("has the songs ready once the filters are, so finding them asks for nothing more", async () => {
    const calls = build({ similar: 12 });
    await getTraits(seedId);
    const count = calls.length;
    expect((await discover(seedId, soul)).results).toHaveLength(10);
    expect(calls).toHaveLength(count);
  });

  it("returns empty with no network work for zero selected filters", async () => {
    const calls = build({});
    expect(await (await post(emptyFilters())).json()).toEqual({ status: "ok", results: [] });
    expect(calls).toEqual([]);
  });

  it.each([null, ["soul"], { ...soul, vibe: 0 }, { ...soul, year: "1999" }])(
    "rejects malformed choices before candidate lookup %#", async filters => {
      const calls = build({});
      expect((await post(filters)).status).toBe(400);
      expect(calls.some(u => /similar-|lb-radio|recommendation/.test(u))).toBe(false);
    });

  it("rejects a choice that was never offered", async () => {
    build({ similar: 3 });
    expect((await post({ ...soul, sound: ["bogus"] })).status).toBe(400);
  });

  it("shares a single pool across concurrent calls and filter changes", async () => {
    const calls = build({ seedTags: ["soul", "funk"], similar: 65 });
    const [a,b] = await Promise.all([discover(seedId, soul), discover(seedId, soul)]);
    expect(a.results).toHaveLength(10);
    expect(a).toEqual(b);
    const count = calls.length;
    const c = await discover(seedId, { ...soul, genre: ["funk"] });
    expect(c.results).toEqual([]);
    expect(calls).toHaveLength(count);
    expect(calls.filter(u => u.includes("/similar-recordings/"))).toHaveLength(1);
  });

  it("excludes wrong versions and credits under linked IDs", async () => {
    build({ similar: 12, linkedAs: { "sp-s0": ["Title s0 (Live)", "Artist s0"], "sp-s1": ["Title s1", "Someone"] } });
    const { results } = await discover(seedId, soul);
    expect(results).toHaveLength(10);
    expect(results.some(r => ["sp-s0","sp-s1"].includes(r.id))).toBe(false);
  });

  it("uses related and original artists and scores every one", async () => {
    build({ similar: 1, artists: { Judeline: 900 }, ownSongs: ["Solo"], artistTags: ["soul"] });
    const { results } = await discover(seedId, soul);
    expect(results.some(r => r.artist === "Judeline")).toBe(true);
    expect(results.some(r => r.artist === "Seeder")).toBe(true);
    expect(results.every(r => r.reasons.includes("soul"))).toBe(true);
  });

  it("adds the artist's own songs and related artists even with plenty of similar songs", async () => {
    build({ similar: 40, artists: { Judeline: 900 }, ownSongs: ["Solo"], artistTags: ["soul", "funk"], seedTags: ["soul", "funk"] });
    const { results } = await discover(seedId, { ...soul, genre: ["funk"] });
    expect(results.map(r => [r.artist, r.reasons[0]])).toEqual(expect.arrayContaining([
      ["Seeder", "Also by Seeder"], ["Judeline", "Similar to Seeder"],
    ]));
  });

  it("counts songs the original artist guests on towards their two places", async () => {
    build({ similar: 3, ownSongs: ["Solo", "Host A/One", "Host B/Two"], artistTags: ["soul"] });
    const { results } = await discover(seedId, soul);
    expect(results.filter(r => r.reasons.includes("Also by Seeder"))).toHaveLength(2);
  });

  it("says when a song is played by the same listeners or the artists have recorded together", async () => {
    build({ similar: 2, ownSongs: ["Duet"], recordedWith: { Duet: "Guest" }, artistTags: ["soul"] });
    const { results } = await discover(seedId, soul);
    const reason = (artist: string) => results.find(r => r.artist === artist)?.reasons[0];
    expect(reason("Artist s0")).toBe("Played by the same listeners");
    expect(reason("Guest")).toBe("Has recorded with Seeder");
  });

  it("asks for general recommendations only when the closer sources find fewer than 10 songs", async () => {
    const plenty = build({ similar: 12, rbSongs: 3 });
    await discover(seedId, soul);
    expect(plenty.some(u => u.includes("/recommendation"))).toBe(false);
    resetHttp();
    const few = build({ similar: 5, rbSongs: 3 });
    await discover(seedId, soul);
    expect(few.some(u => u.includes("/recommendation"))).toBe(true);
  });

  it("does not return unscored tracks to fill the list", async () => {
    build({ ownSongs: ["Solo"], artistTags: ["funk"] });
    expect((await discover(seedId, soul)).results).toEqual([]);
  });

  it("keeps matches if the recommendation provider is unavailable", async () => {
    build({ similar: 5, rbStatus: 400 });
    const result = await discover(seedId, soul);
    expect(result.status).toBe("limited");
    expect(result.results).toHaveLength(5);
  });

  it("can refresh a partial pool without switching songs", async () => {
    build({ similar: 4, rbStatus: 400 });
    await discover(seedId, soul);
    const calls = build({ similar: 4 });
    expect((await discover(seedId, soul)).status).toBe("limited");
    expect(calls).toHaveLength(0);
    expect((await discover(seedId, soul, false, true)).status).toBe("ok");
    expect(calls.some(u => u.includes("/recommendation"))).toBe(true);
  });

  it("offers only labelled artist context for unknown recordings", async () => {
    build({ matched: false });
    const traits = await getTraits(seedId);
    expect(traits.options.genre).toEqual([expect.objectContaining({ label: "soul", id: "soul", evidence: "artist" })]);
    expect(traits.suggested.genre).toEqual([]);
  });

  it("merges overlapping provider rows and keeps both tags and features", async () => {
    build({ similar: 5, rbSongs: 1, overlap: true });
    const { results } = await discover(seedId, { ...soul, energy: ["moderate"] });
    expect(results[0].recordingKey).toBe("USAAA1500002");
    expect(results[0].reasons).toEqual(["Played by the same listeners", "soul", "Moderate"]);
    expect(new Set(results.map(r => r.recordingKey)).size).toBe(results.length);
  });

  it("uses collaborators only if the track also matches the chosen filter", async () => {
    build({ ownSongs: ["Duet"], recordedWith: { Duet: "Guest" }, artistTags: ["soul"] });
    const { results } = await discover(seedId, soul);
    expect(results.some(r => r.artist === "Guest")).toBe(true);
    expect(results.every(r => r.reasons.includes("soul"))).toBe(true);
  });

  it("doesn't pass general recommendations off as closer songs when the closer sources fail", async () => {
    const calls = build({ lbStatus: 400, rbSongs: 3 });
    await expect(discover(seedId, { ...emptyFilters(), energy: ["moderate"] })).rejects.toMatchObject({ code: "busy" });
    expect(calls.some(u => u.includes("/recommendation"))).toBe(false);
  });

  it("says it's busy when the artist can't be looked up, and recovers on the next try", async () => {
    const moderate = { ...emptyFilters(), energy: ["moderate"] };
    build({ brainzDown: true, rbSongs: 3 });
    expect((await getTraits(seedId)).options.energy).toHaveLength(1);
    await expect(discover(seedId, moderate)).rejects.toMatchObject({ code: "busy" });
    build({ similar: 12 });
    expect((await discover(seedId, soul)).results).toHaveLength(10);
  });

  it("keeps related artists when the broader list of them is slow", async () => {
    build({ slowRadio: true, artists: { Judeline: 900 }, artistTags: ["soul"] });
    const { status, results } = await discover(seedId, soul);
    expect(status).toBe("ok");
    expect(results.map(r => r.artist)).toContain("Judeline");
  });

  it("doesn't claim a connection for general recommendations", async () => {
    build({ rbSongs: 1, rbKnown: true, artistTags: ["soul"] });
    const { results } = await discover(seedId, soul);
    expect(results.map(r => [r.title, r.reasons])).toContainEqual(["RB 0", ["soul"]]);
  });

  it("puts songs in the original's language first, checking each likely result", async () => {
    build({ artists: { Ana: 900, Bob: 900 }, artistTags: ["soul"], lyrics: { Seeder: SPANISH, Ana: SPANISH, "Ana/Single": ENGLISH, Bob: ENGLISH } });
    const { results } = await discover(seedId, soul);
    const others = results.filter(r => r.artist !== "Seeder");
    expect(`${others[0].artist}/${others[0].title}`).toBe("Ana/Hit");
    expect(others[0].reasons).toContain("Also in Spanish");
    expect(others.slice(1).flatMap(r => r.reasons)).not.toContain("Also in Spanish");
  });

  it("doesn't call a song with lyrics instrumental", async () => {
    build({ artists: { Ana: 900 }, instrumental: .92, lyrics: { Seeder: SPANISH } });
    const { options, suggested } = await getTraits(seedId);
    expect(options.sound.find(o => o.id === "with vocals")?.evidence).toBe("feature");
    expect(suggested.sound).toEqual([]);
  });

  it("works without the lyrics service", async () => {
    build({ artists: { Ana: 900 }, artistTags: ["soul"] });
    expect((await discover(seedId, soul)).results.length).toBeGreaterThan(0);
  });

  it("drops duplicate ISRCs and the original from ReccoBeats", async () => {
    build({ rbSongs: 3 });
    const { results } = await discover(seedId, { ...emptyFilters(), energy: ["moderate"] });
    expect(results.map(r => r.recordingKey)).toEqual(["USAAA1500002"]);
  });

  it("does not cache a total outage", async () => {
    build({ lbStatus: 400, rbStatus: 400 });
    await expect(discover(seedId, soul)).rejects.toMatchObject({ code: "busy" });
    build({ similar: 13 });
    expect((await discover(seedId, soul)).results).toHaveLength(10);
  });

  it("exercises the actual sample route and scores a different list after changing filters", async () => {
    const calls = build({});
    vi.stubEnv("USE_SAMPLE_DATA", "true");
    const request = (filters: unknown) => POST(new Request("http://localhost/api/discover", {
      method: "POST", body: JSON.stringify({ songId: "sample-ok", filters }),
    })).then(r => r.json());
    const genre = await request({ ...emptyFilters(), genre: ["dream pop"] });
    const vibe = await request({ ...emptyFilters(), vibe: ["romantic"] });
    expect(genre.results[0].id).not.toBe(vibe.results[0].id);
    expect(calls).toEqual([]);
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
