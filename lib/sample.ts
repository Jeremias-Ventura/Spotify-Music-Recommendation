import { cookies } from "next/headers";
import { AppError } from "./errors";
import { matchTraits } from "./matching/percentages";
import type { PoolEntry } from "./matching/rank";
import { mapTraits, type Evidence } from "./matching/traits";
import type { Song, User } from "./types";

/** Made-up responses for building the interface (USE_SAMPLE_DATA=true). Each sample song leads to a different state. */

const link = (title: string, artist: string) =>
  `https://open.spotify.com/search/${encodeURIComponent(`${title} ${artist}`)}`;

const song = (id: string, title: string, note: string): Song => ({
  id,
  title,
  artist: note,
  album: "Sample album",
  cover: null,
  year: 2018,
  spotifyUrl: link(title, note),
});

const SONGS: Song[] = [
  song("sample-ok", "Good match", "Plenty of results"),
  song("sample-close", "Mostly close", "Few strong results"),
  song("sample-gem", "Hidden gem", "Little known, so no sound is suggested"),
  song("sample-no-sounds", "No sounds", "Found, but nothing to choose from"),
  song("sample-no-data", "No data", "Nothing known about it"),
  song("sample-busy", "Service busy", "Fails when you discover"),
  song("sample-quota", "Limit reached", "Fails when you discover"),
];

const MUSIC: [title: string, artist: string, album: string, year: number][] = [
  ["Space Song", "Beach House", "Depression Cherry", 2015],
  ["Apocalypse", "Cigarettes After Sex", "Cigarettes After Sex", 2017],
  ["Dreams Tonite", "Alvvays", "Antisocialites", 2017],
  ["Jealous", "Eyedress", "Let's Skip to the Wedding", 2020],
  ["Lovers Rock", "TV Girl", "French Exit", 2014],
  ["Chamber of Reflection", "Mac DeMarco", "Salad Days", 2014],
  ["Dark Red", "Steve Lacy", "Steve Lacy's Demo", 2017],
  ["Only in My Dreams", "The Marías", "Superclean Vol. II", 2018],
  ["Bags", "Clairo", "Immunity", 2019],
  ["Eleven Weeks", "Vansire", "The Modern Western World", 2018],
  ["Mrs Magic", "Strawberry Guy", "Taking My Time to Be", 2019],
  ["I Can't Handle Change", "ROAR", "I Can't Handle Change", 2010],
];

const GENRES = ["dream pop", "bedroom pop", "shoegaze", "neo-psychedelia", "indie pop", "electronic"];

/** Any text returns every sample song, except "nothing", which returns none. */
export function sampleSearch(query: string): Song[] {
  return query.trim().toLowerCase() === "nothing" ? [] : SONGS;
}

function sampleEvidence(genres: string[], moods: string[], energy?: number, acousticness?: number) {
  const evidence: Evidence = {
    tags: { recording: [
      ...genres.map((tag, i) => ({ tag, genre_mbid: tag, count: genres.length - i })),
      ...moods.map((tag, i) => ({ tag, count: moods.length - i })),
    ] },
    features: { energy, acousticness },
  };
  return matchTraits(mapTraits(evidence), evidence, []);
}

export function sampleSongTraits(id: string) {
  if (!SONGS.some((s) => s.id === id)) throw new AppError("bad_request", "That is not a sample song.");
  if (id === "sample-no-data" || id === "sample-no-sounds") return mapTraits({});
  if (id === "sample-gem") return mapTraits({ tags: { artist: [{ tag: "indie pop", genre_mbid: "indie pop", count: 1 }] } });
  if (id === "sample-close") return sampleEvidence(["bedroom pop"], [], .7);
  return sampleEvidence(GENRES, ["dreamy","nostalgic","chill","romantic","bittersweet","vocal-led"], .27, .81);
}

export function samplePool(id: string): PoolEntry[] {
  if (id === "sample-busy") throw new AppError("busy", "The sample provider is busy. Try another song.");
  if (id === "sample-quota") throw new AppError("quota_exceeded", "The sample provider has reached its limit.");
  const styles = [
    ["dream pop", "shoegaze"], ["dream pop", "indie pop"], ["indie pop", "dream pop"],
    ["bedroom pop"], ["indie pop", "bedroom pop"], ["neo-psychedelia","electronic"],
    ["bedroom pop"], ["indie pop", "dream pop"], ["bedroom pop", "indie pop"],
    ["dream pop"], ["neo-psychedelia", "dream pop"], ["indie pop"],
  ];
  const moods = ["dreamy", "romantic", "nostalgic", "chill", "bittersweet", "dreamy"];
  return MUSIC.map(([title, artist, album, year], i) => {
    const key = "sample-result-" + (i+1);
    const tags = [moods[i % moods.length], ...(i % 3 ? ["vocal-led"] : [])];
    return {
      song: { ...song(key, title, artist), album, year }, recordingKey: key, artist, position: i,
      traits: sampleEvidence(styles[i], tags, [.31,.24,.53,.71][i % 4], i % 3 === 1 ? .86 : .25),
    };
  });
}

/** A pretend sign-in, so signed-in and signed-out screens can be built. */
const SIGNED_IN = "sample_signed_in";

export async function sampleUser(): Promise<User | null> {
  return (await cookies()).has(SIGNED_IN) ? { name: "Sample listener", picture: null } : null;
}

export async function setSampleUser(signedIn: boolean): Promise<void> {
  const jar = await cookies();
  if (signedIn) jar.set(SIGNED_IN, "1", { httpOnly: true, sameSite: "lax", path: "/" });
  else jar.delete(SIGNED_IN);
}
