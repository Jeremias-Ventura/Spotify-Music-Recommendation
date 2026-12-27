import { AppError } from "../errors";
import { judge } from "./fit";
import { forgetAnswer, remember } from "../services/http";
import { languageOfPlace, type Language } from "./language";
import { readLyrics, type Sung } from "../services/lyrics";
import {
  artistTags, findArtist, findRecording, findSongs, getDetails, getRelated, getSimilar, getSongsBy, getSpotifyIds, type RecordingDetails,
} from "../services/listenbrainz";
import { getFeatures, recommend, resolveTrack, type Recording } from "../services/reccobeats";
import { audioDistance, checkSelection, rankSongs, type PoolEntry } from "./rank";
import { matchTraits } from "./percentages";
import { mapTraits, type Features } from "./traits";
import { offerTraits } from "./offer";
import { getArtistGenres, getTrack, getTracks, toSong, type Track } from "../services/spotify";
import { sameSong } from "./text";
import { hasFilters, type Song, type SongDiscovery, type SongFilters, type SongTraits } from "../types";
import { samplePool, sampleSongTraits } from "../sample";

const TTL = 10 * 60 * 1000;
const busy = () => new AppError("busy", "Music data is temporarily unavailable. Please try again.");

type Identity = { title: string; artists: string[]; isrc?: string | null; duration?: number };
function compatible(r: RecordingDetails, track: Identity) {
  if (!sameSong({ title: r.title, artists: r.credits }, track)) return false;
  if (track.duration && r.duration && Math.abs(r.duration - track.duration) > 4000) return false;
  return !track.isrc || !r.isrcs?.length || r.isrcs.includes(track.isrc);
}

async function metadata(track: Identity) {
  const mbid = await findRecording({ title: track.title, artist: track.artists[0], isrc: track.isrc ?? null });
  if (!mbid) return;
  const recording = (await getDetails([mbid], false)).get(mbid);
  if (recording && compatible(recording, track)) return recording;
}

const guess = (area?: string | null): Language | undefined => {
  const main = languageOfPlace(area);
  return main ? { main } : undefined;
};
/** A song with words isn't instrumental, whatever was measured. */
const heard = <T extends Features>(features: T | undefined, lyrics?: Sung | null): T | undefined =>
  features && lyrics?.sung ? { ...features, instrumentalness: undefined } : features;

const seedKey = (id: string) => `traits:v7:live:${id}`;

// Resolve the selected public track, never a listener's profile or audio.
function readSeed(id: string) {
  return remember(seedKey(id), TTL, async () => {
    const [resolved, audio] = await Promise.allSettled([resolveTrack(id), getFeatures([id])]);
    const rb = resolved.status === "fulfilled" ? resolved.value : undefined;
    const features = audio.status === "fulfilled" ? audio.value.byId.get(id) : undefined;
    const identity = rb ? asIdentity(rb) : await getTrack(id);
    const words = bounded(readLyrics(identity), 6000).catch(() => null);
    const [lookup] = await Promise.allSettled([bounded(metadata(identity))]);
    const recording = lookup.status === "fulfilled" ? lookup.value : undefined;
    let partial = lookup.status === "rejected" || resolved.status === "rejected" ||
      audio.status === "rejected" || audio.value.partial;
    let unidentified = lookup.status === "rejected";
    const artistId = "artistIds" in identity ? identity.artistIds[0] : identity.artistId;
    // An extra, so it is empty when Spotify doesn't answer.
    const listed = artistId ? (await getArtistGenres([artistId])).get(artistId) : undefined;
    const lyrics = await words;
    const sung = lyrics?.sung;
    let traits = mapTraits({ ...recording, features, listed, sung });
    let artist = recording?.artistMbid;
    let tags = recording?.tags;
    if ((!artist || !traits.options.genre.length) && (artist || artistId)) {
      try {
        if (!artist && artistId) artist = (await bounded(findArtist(artistId), 5000)) ?? undefined;
        unidentified = false;
        if (artist) {
          tags = { ...recording?.tags, ...await bounded(artistTags(artist), 5000) };
          traits = mapTraits({ features, listed, sung, ...recording, artistMbid: artist, tags });
        }
      } catch { partial = true; unidentified = true; }
    }
    if (partial && traits.status === "no_data") throw busy();
    if (partial && traits.status === "ok") traits.status = "limited";
    const language = lyrics?.language ?? guess(recording?.area);
    return { id, identity, recording, artist, rb, features: heard(features, lyrics), traits, language, sung, tags, listed, unidentified: unidentified && !artist };
  });
}

type Seed = Awaited<ReturnType<typeof readSeed>>;
type Row = { song: Song; position: number; general?: boolean; mb?: RecordingDetails; rb?: Recording };
const asIdentity = (r: Recording) => ({ ...r, title: r.song.title });

/** Resolve ReccoBeats-only tracks to recording tags in two batch requests. */
async function moreMetadata(rows: Row[]) {
  const missing = rows.flatMap(row => !row.mb && row.rb ? [row.rb] : []);
  if (!missing.length) return;
  const ids = await findSongs(missing.map(asIdentity));
  const details = [...(await getDetails(ids, false)).values()];
  for (const row of rows) {
    if (row.mb || !row.rb) continue;
    const identity = asIdentity(row.rb);
    const matches = details.filter(r => compatible(r, identity) &&
      ((identity.isrc && r.isrcs?.includes(identity.isrc)) || (r.duration && identity.duration)));
    if (matches.length === 1) row.mb = matches[0];
  }
}

/** Stop waiting on slow optional data. Shared requests can finish in the HTTP cache. */
async function bounded<T>(work: Promise<T>, ms = 12000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([work, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(busy()), ms);
    })]);
  } finally { clearTimeout(timer); }
}

/** Lyrics are looked up for one song by each of this many of the closest artists, and then for the likeliest results. */
const ARTISTS_READ = 18;
const RESULTS_READ = 14;

/** Looks lyrics up for as long as allowed, and keeps whatever has arrived by then. */
async function readAll(songs: { key: string; title: string; artists: string[] }[], into: Map<string, Sung>, ms: number) {
  const reading = Promise.all(songs.map(async ({ key, ...song }) => {
    const lyrics = await readLyrics(song);
    if (lyrics) into.set(key, lyrics);
  }));
  await bounded(reading, ms).catch(() => {});
}

/** One song each by the closest artists. Their language says what the rest of their songs are likely in. */
function closestSongs(songs: RecordingDetails[]): RecordingDetails[] {
  const highest = new Map<string, number>();
  const scale = (s: RecordingDetails) => (s.source === "similar" ? "similar" : "artist");
  for (const s of songs) highest.set(scale(s), Math.max(highest.get(scale(s)) ?? 0, s.similarity));
  const closeness = (s: RecordingDetails) => s.similarity / (highest.get(scale(s)) || 1);
  const artists = new Set<string>();
  return songs.filter((s) => s.source !== "own").sort((a, b) => closeness(b) - closeness(a))
    .filter((s) => !artists.has(s.artistMbid) && artists.add(s.artistMbid)).slice(0, ARTISTS_READ);
}

/** Below this, general recommendations fill in. They are often unrelated, so they never stand in for a failed lookup. */
const ENOUGH = 10;

/** Similar songs, the artist's own and those by related artists, all in one pool for the filters to rank. */
async function loadPool(seed: Seed) {
  // Without the artist there is nothing close to look for, which is not the same as finding nothing.
  if (seed.unidentified) throw busy();
  let partial = false;
  async function optional<T>(promise: Promise<T>, fallback: T) {
    try { return await bounded(promise); }
    catch { partial = true; return fallback; }
  }

  const { artist, recording } = seed;
  const own = artist ? optional(getSongsBy(artist), []) : Promise.resolve([]);
  const [similar, same, related] = await Promise.all([
    recording ? optional(getSimilar(recording.mbid, 50), []) : [],
    own,
    artist ? optional(getRelated(artist, own), []) : [],
  ]);
  const found = new Map<string, RecordingDetails>();
  for (const song of [...similar, ...related, ...same]) {
    const source = song.artistMbid && song.artistMbid === artist ? "own" as const : song.source;
    const known = found.get(song.mbid);
    if (!known) found.set(song.mbid, { ...song, source });
    else if (known.source === "similar") known.source = source;
  }
  const songs = [...found.values()];

  const providerId = seed.rb?.providerId ?? seed.features?.id;
  const distinct = new Set(songs.map(s => s.isrcs?.[0] ?? s.mbid));
  const tracks = providerId && !partial && distinct.size < ENOUGH ? await optional(recommend(providerId), []) : [];

  const lyrics = new Map<string, Sung>();
  const reading = readAll(closestSongs(songs).map((s) => ({ key: s.mbid, title: s.title, artists: [s.credits[1] ?? s.artist] })), lyrics, 9000);

  const links = await optional(getSpotifyIds(songs.map(s => s.mbid)), new Map<string,string>());
  const ids = [...new Set([...links.values(), ...tracks.map(t => t.song.id)])];
  const catalog = await optional(getTracks(ids), new Map<string, Track>());
  const rows: Row[] = tracks.map((rb, i) => {
    const track = catalog.get(rb.song.id);
    return { rb, general: true, position: songs.length + i, song: track && sameSong(track, asIdentity(rb)) ? toSong(track) : rb.song };
  });
  for (const [position, mb] of songs.entries()) {
    const id = links.get(mb.mbid);
    const overlap = rows.find(row => row.rb && (row.song.id === id ||
      (row.rb.isrc && mb.isrcs?.includes(row.rb.isrc))) && compatible(mb, asIdentity(row.rb)));
    if (overlap) {
      overlap.position = Math.min(position, overlap.position);
      overlap.mb = mb;
      overlap.general = false;
      continue;
    }
    if (!id) continue;
    const track = catalog.get(id);
    if (track && !compatible(mb, track)) continue;
    const song = track ? toSong(track) : {
      id, title: mb.title, artist: mb.artist, album: "", year: mb.year, cover: null,
      spotifyUrl: `https://open.spotify.com/track/${id}`,
    };
    rows.push({ mb, position, song });
  }
  const [audio] = await Promise.all([
    optional(getFeatures(rows.map(r => r.song.id)), { partial: true, byId: new Map<string, never>() }),
    optional(moreMetadata(rows), undefined),
  ]);
  const mainArtist = (row: Row) => catalog.get(row.song.id)?.artistIds[0];
  const genres = await getArtistGenres([...rows].sort((a, b) => a.position - b.position).flatMap(row => mainArtist(row) ?? []));
  partial ||= audio.partial;
  const seen = new Set([seed.id, seed.recording?.mbid, seed.identity.isrc, ...(seed.recording?.isrcs ?? [])].filter(Boolean));
  const kept: { row: Row; codes: string[]; feature?: Features }[] = [];
  for (const row of rows.sort((a,b) => a.position - b.position)) {
    const { song, mb, rb } = row;
    const feature = audio.byId.get(song.id);
    const codes = [rb?.isrc, ...(mb?.isrcs ?? []), feature?.isrc].filter((v): v is string => !!v);
    const keys = [song.id, ...codes, ...(mb ? [mb.mbid] : [])];
    if (keys.some(k => seen.has(k)) || sameSong(seed.identity, { title: song.title, artists: rb?.artists ?? mb!.credits })) continue;
    keys.forEach(k => seen.add(k));
    kept.push({ row, codes, feature });
  }
  await reading;
  const keyOf = ({ mb, song }: Row) => mb?.mbid ?? song.id;
  const describe = () => {
    const spoken = new Map(kept.flatMap(({ row }) => {
      const language = lyrics.get(keyOf(row))?.language;
      return language && row.mb ? [[row.mb.artistMbid, language] as const] : [];
    }));
    if (artist && seed.language) spoken.set(artist, seed.language);
    return judge({ name: seed.identity.artists[0], traits: seed.traits, language: seed.language }, kept.map(({ row, codes, feature }): PoolEntry => {
      const { song, position, mb, rb, general } = row;
      const words = lyrics.get(keyOf(row));
      const features = heard(feature, words);
      const language = words ? words.language ?? undefined : spoken.get(mb?.artistMbid ?? "") ?? guess(mb?.area);
      return {
        song, position, recordingKey: codes[0] ?? mb?.mbid ?? song.id,
        traits: mapTraits({ ...mb, features, sung: words?.sung, listed: genres.get(mainArtist(row) ?? "") }),
        artist: mb?.source === "own" ? seed.identity.artists[0] : mb?.credits[1] ?? rb?.artists[0] ?? song.artist,
        distance: audioDistance(seed.features, features),
        source: general ? undefined : mb?.source, similarity: mb?.similarity,
        language, guessed: !words, general,
      };
    }));
  };
  let entries = describe();
  // The likeliest results are worth checking one by one, since artists sing in more than one language.
  const place = new Map(kept.map(({ row }) => [row.song.id, row]));
  const unread = [...entries].sort((a, b) => b.fit! - a.fit!).slice(0, RESULTS_READ).filter((e) => e.guessed);
  await readAll(unread.map((e) => ({ key: keyOf(place.get(e.song.id)!), title: e.song.title, artists: [e.artist] })), lyrics, 5000);
  entries = describe();
  if (!entries.length && partial) throw busy();
  return { entries, partial };
}

/** Adds how well each filter describes the song. */
const measure = (seed: Seed, traits: SongTraits, entries: PoolEntry[] = []) =>
  matchTraits(traits, { ...seed, name: seed.identity.artists[0] }, entries);

type Study = { traits: SongTraits; entries: PoolEntry[]; partial: boolean };
const studyKey = (id: string) => `pool:v9:live:${id}`;

/** The songs to choose from and the filters they support. Remembered, so that every filter offered is accepted. */
const study = (id: string, seed: Seed): Promise<Study> => remember(studyKey(id), TTL, async () => {
  const { entries, partial } = await loadPool(seed);
  return { entries, partial, traits: measure(seed, offerTraits(structuredClone(seed.traits), entries, seed.identity.artists[0]), entries) };
});

/** Look the song up again next time, instead of remembering the failure. */
async function identify(id: string): Promise<Seed> {
  const reading = readSeed(id);
  const seed = await reading;
  if (seed.unidentified) forgetAnswer(seedKey(id), reading);
  return seed;
}

export async function getTraits(id: string): Promise<SongTraits> {
  const seed = await identify(id);
  try {
    const { traits, partial } = await study(id, seed);
    return partial && traits.status === "ok" ? { ...traits, status: "limited" } : traits;
  } catch (cause) {
    // The song's own traits are still worth showing when the related songs can't be loaded.
    if (seed.traits.status === "no_data") throw cause;
    return { ...measure(seed, seed.traits), status: "limited" };
  }
}

export async function discover(id: string, filters: SongFilters, samples = false, retryPool = false): Promise<SongDiscovery> {
  if (!hasFilters(filters)) return { status: "ok", results: [] };
  if (samples) {
    checkSelection(sampleSongTraits(id), filters);
    return { status: "ok", results: rankSongs(samplePool(id), filters) };
  }
  const seed = await identify(id);
  const pending = study(id, seed);
  let found = await pending;
  if (retryPool && found.partial) {
    forgetAnswer(studyKey(id), pending);
    found = await study(id, seed);
  }
  checkSelection(found.traits, filters);
  return { status: found.partial ? "limited" : "ok", results: rankSongs(found.entries, filters) };
}
