import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetHttp } from "@/lib/http";
import { findSongs, getSimilarToAll } from "@/lib/listenbrainz";
import { getAlbum, getTracks, isAlbum, resetSpotify, searchAlbums } from "@/lib/spotify";
import { isOtherAlbum, sameAlbum } from "@/lib/text";

type Call = { url: string; body: never };
let calls: Call[];

function serve(answer: (url: URL, body: never) => unknown) {
  vi.stubGlobal("fetch", async (input: string, init?: { body?: unknown }) => {
    if (String(input).includes("accounts.spotify.com")) return Response.json({ access_token: "t", expires_in: 3600 });
    const body = (typeof init?.body === "string" ? JSON.parse(init.body) : null) as never;
    calls.push({ url: String(input), body });
    const reply = answer(new URL(input), body);
    return reply instanceof Response ? reply : Response.json(reply);
  });
}
const raw = (id: string, over: object = {}) => ({
  id, name: `Album ${id}`, album_type: "album", total_tracks: 10, release_date: "2020-05-01",
  images: [{ url: "big" }, { url: "mid" }], artists: [{ id: "x", name: "X" }],
  external_urls: { spotify: `https://open.spotify.com/album/${id}` }, ...over,
});

beforeEach(() => {
  calls = [];
  resetHttp();
  resetSpotify();
  vi.stubEnv("SPOTIFY_CLIENT_ID", "id");
  vi.stubEnv("SPOTIFY_CLIENT_SECRET", "secret");
  vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 500 });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("album titles", () => {
  it("treats editions of an album as the same one, and nothing else", () => {
    expect(sameAlbum("Currents", "Currents (Deluxe Edition)")).toBe(true);
    expect(sameAlbum("Rumours", "Rumours - 2004 Remaster")).toBe(true);
    expect(sameAlbum("MOTOMAMI", "MOTOMAMI +")).toBe(true);
    expect(sameAlbum("D>E>A>T>H>M>E>T>A>L", "D>E>A>T>H>M>E>T>A>L")).toBe(true);
    expect(sameAlbum("÷", "÷ (Deluxe)")).toBe(true);
    expect(sameAlbum("÷", "×")).toBe(false);
    expect(sameAlbum("Vol. 1", "Vol. 2")).toBe(false);
    expect(sameAlbum("Currents", "Currents (Live)")).toBe(false);
  });

  it("recognises live, remix and similar albums", () => {
    for (const title of ["MTV Unplugged", "Live at Wembley", "Pop (En Vivo)", "Nostalgia Banda (En Vivo)", "Home (Remixes)", "CLUB_REMIXED", "Blue - Instrumentals", "Encanto (Original Motion Picture Soundtrack)"]) {
      expect(isOtherAlbum(title), title).toBe(true);
    }
    for (const title of ["Alive", "Live Through This", "1989 (Taylor's Version)", "Currents (Deluxe Version)", "Demon Days", "Intro"]) {
      expect(isOtherAlbum(title), title).toBe(false);
    }
  });
});

describe("Spotify albums", () => {
  it("searches for albums and longer EPs, without singles or compilations", async () => {
    serve(() => ({
      albums: {
        items: [
          raw("a"), null, raw("ep", { album_type: "single", total_tracks: 5 }),
          raw("s", { album_type: "single", total_tracks: 1 }), raw("c", { album_type: "compilation" }),
        ],
      },
    }));
    const found = await searchAlbums("x");
    expect(found.map((a) => a.id)).toEqual(["a", "ep"]);
    expect(found[0]).toEqual({
      id: "a", title: "Album a", artist: "X", cover: "mid", year: 2020, songCount: 10,
      spotifyUrl: "https://open.spotify.com/album/a",
    });
  });

  it("doesn't recommend live albums or ones by various artists", () => {
    const release = { id: "a", title: "T", artist: "X", artists: ["X"], cover: null, year: 2020, songCount: 9, spotifyUrl: "", kind: "album" };
    expect(isAlbum(release)).toBe(true);
    expect(isAlbum({ ...release, title: "T (Live)" })).toBe(false);
    expect(isAlbum({ ...release, artists: ["Various Artists"] })).toBe(false);
  });

  it("reads an album's artists and songs, and refuses one that doesn't exist", async () => {
    serve((url) =>
      url.pathname.endsWith("/a")
        ? raw("a", { tracks: { items: [{ id: "t1", name: "One", artists: [{ name: "X" }, { name: "Y" }] }], next: null } })
        : new Response("{}", { status: url.pathname.endsWith("/bad") ? 400 : 404 }),
    );
    expect(await getAlbum("a")).toMatchObject({ artists: ["X"], artistIds: ["x"], tracks: [{ title: "One", artists: ["X", "Y"] }] });
    await expect(getAlbum("gone")).rejects.toMatchObject({ code: "bad_request" });
    await expect(getAlbum("bad")).rejects.toMatchObject({ code: "bad_request" });
  });

  it("asks for more than 50 songs in batches, and keeps what it can when one fails", async () => {
    const song = (id: string) => ({ id, name: id, artists: [{ id: "x", name: "X" }], album: raw("a") });
    serve((url) => {
      const ids = url.searchParams.get("ids")!.split(",");
      return ids.includes("t60") ? new Response("{}", { status: 400 }) : { tracks: ids.map(song) };
    });
    const found = await getTracks(Array.from({ length: 120 }, (_, i) => `t${i}`));
    expect(calls).toHaveLength(3);
    expect(found.size).toBe(70);
    expect(found.get("t0")?.on).toMatchObject({ id: "a", kind: "album", songCount: 10, artists: ["X"] });
    await expect(getTracks(["t60"])).rejects.toThrow();
  });
});

describe("findSongs", () => {
  const row = (index: number, title: string, artist: string, id: string) => ({
    index, artist_credit_arg: artist, recording_name: title, artist_credit_name: artist, recording_mbid: id, artist_mbids: [`m-${artist}`],
  });

  it("matches a whole track list at once, refusing other titles and artists", async () => {
    serve(() => [row(1, "Two", "X", "r2"), row(0, "one", "X", "r1"), row(2, "Three (live)", "X", "r3"), row(3, "Four", "Z", "r4")]);
    const songs = ["One (feat. Y)", "Two", "Three", "Four", "Five"].map((title) => ({ title, artists: ["X"] }));
    expect(await findSongs(songs)).toEqual(["r1", "r2"]);
    expect(calls).toHaveLength(1);
    expect((calls[0].body as { recording_name: string }[])[0].recording_name).toBe("One");
  });

  it("finds songs with guests under each way of crediting them, once per song", async () => {
    serve((_, body) =>
      (body as { artist_credit_name: string; recording_name: string }[]).flatMap((asked, index) =>
        ["X & Y", "X feat. Z", "X"].includes(asked.artist_credit_name) && !(asked.recording_name === "Two" && asked.artist_credit_name === "X")
          ? [row(index, asked.recording_name, asked.artist_credit_name, `${asked.recording_name} by ${asked.artist_credit_name}`)]
          : [],
      ),
    );
    const songs = [{ title: "One", artists: ["X", "Y"] }, { title: "Two", artists: ["X", "Z"] }, { title: "Three", artists: ["X"] }, { title: "Four", artists: ["X", "Y", "Z"] }];
    expect(await findSongs(songs)).toEqual(["One by X & Y", "Two by X feat. Z", "Three by X", "Four by X"]);
    expect((calls[0].body as { artist_credit_name: string }[]).map((asked) => asked.artist_credit_name)).toContain("X, Y & Z");
  });

  it("asks nothing when there are no songs", async () => {
    serve(() => []);
    expect(await findSongs([])).toEqual([]);
    expect(calls).toHaveLength(0);
  });
});

describe("getSimilarToAll", () => {
  it("adds up what each song on the album leads to, leaving the album's own songs out", async () => {
    serve((url) => {
      if (url.pathname.includes("similar-recordings")) {
        return [
          { reference_mbid: "a", recording_mbid: "only-a", score: 100 }, { reference_mbid: "a", recording_mbid: "both", score: 80 },
          { reference_mbid: "b", recording_mbid: "both", score: 10 }, { reference_mbid: "b", recording_mbid: "a", score: 5 },
        ];
      }
      if (url.pathname.includes("popularity")) return [];
      return Object.fromEntries(["only-a", "both", "a"].map((id) => [id, { recording: { name: id }, artist: { name: "X", artists: [{ artist_mbid: "x" }] } }]));
    });
    const found = await getSimilarToAll(["a", "b"]);
    expect(found.map((s) => [s.mbid, s.similarity])).toEqual([["both", 1.8], ["only-a", 1]]);
    expect(calls.filter((c) => c.url.includes("similar-recordings"))).toHaveLength(1);
  });
});
