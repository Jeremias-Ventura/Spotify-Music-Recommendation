import { remember } from "./http";
import { fillBySound, findArtist, findByName, findRecording, getDetails, getSimilar, getSongsBy, getSpotifyIds } from "./listenbrainz";
import { rank, type Ranked } from "./rank";
import { getTrack, getTracks, searchTracks, toSong, type Track } from "./spotify";
import { checkSounds, findPartners, getRelated, MAX_ARTISTS, studySounds } from "./study";
import { isOtherVersion, sameSong, similarSong } from "./text";
import {
  MAX_RESULTS, MAX_SOUNDS, type Candidate, type Discovery, type Filters, type Result, type Traits,
} from "./types";

const TEN_MINUTES = 10 * 60 * 1000;
const ENOUGH = 10;
const ENOUGH_STRONG = 5;
/** A few extra, because some songs aren't on Spotify. */
const RANKED = MAX_RESULTS + 5;
const MAX_SEARCHES = 5;

/**
 * What is known about a Spotify song. When only its artist is known, the song has no mbid.
 * Null when neither can be matched with confidence.
 */
async function getSeed(track: Track): Promise<Candidate | null> {
  const mbid = await findRecording({ title: track.title, artist: track.artists[0] ?? "", isrc: track.isrc });
  const details = mbid ? (await getDetails([mbid])).get(mbid) : null;
  if (details) return { ...details, year: details.year ?? track.year };

  const artistMbid = track.artistIds[0] ? await findArtist(track.artistIds[0]) : null;
  if (!artistMbid) return null;
  return {
    mbid: "",
    title: track.title,
    artist: track.artist,
    artistMbid,
    artistMbids: [artistMbid],
    credits: track.artists,
    year: track.year,
    sounds: [],
    listeners: null,
    similarity: 0,
    source: "similar",
  };
}

/**
 * The same song can be listed several times, and a recording code can lead to a copy that
 * few people have played. Returns the better known one when more songs are similar to it.
 */
async function findBetterKnown(seed: Candidate, similar: Candidate[], track: Track) {
  const mbid = await findByName({ title: track.title, artist: track.artists[0] ?? "" });
  if (!mbid || mbid === seed.mbid) return null;
  const [details, found] = await Promise.all([getDetails([mbid]), getSimilar(mbid)]);
  const other = details.get(mbid);
  if (!other || found.length <= similar.length) return null;
  const years = [seed.year, other.year].filter((year) => year !== null);
  return { seed: { ...other, year: years.length ? Math.min(...years) : null }, similar: found };
}

/** The last resort: other songs by the same artist, straight from Spotify. */
async function otherSongs(track: Track): Promise<Result[]> {
  const [artistId] = track.artistIds;
  if (!artistId) return [];
  const found = await searchTracks(`artist:"${track.artists[0].replace(/"/g, "")}"`);
  const songs: Track[] = [];
  for (const song of found) {
    const known = [track, ...songs].some((s) => sameSong(s, song));
    if (song.artistIds.includes(artistId) && !known && !isOtherVersion(song.title)) songs.push(song);
  }
  return songs.map((song) => ({ ...toSong(song), match: "close", reasons: ["Same artist"] }));
}

/** The artists to look for more songs by: up to two, main artist first. */
async function getArtists(seed: Candidate, track: Track): Promise<string[]> {
  const known = seed.artistMbids.slice(0, MAX_ARTISTS);
  const partner = track.artistIds[1];
  if (known.length >= MAX_ARTISTS || !partner) return known;
  // ListenBrainz sometimes leaves out the second artist. Not worth failing over.
  const found = await findArtist(partner).catch(() => null);
  return found && !known.includes(found) ? [...known, found] : known;
}

/**
 * Everything known about a song before any choices are made. It is remembered, so that the
 * sounds someone was offered are the ones `discover` accepts.
 */
const study = (songId: string) =>
  remember(`song ${songId}`, TEN_MINUTES, async () => {
    const track = await getTrack(songId);
    let seed = await getSeed(track);
    if (!seed) return { track, seed, pool: [], own: [], sounds: [], suggested: [] };

    const artistMbids = await getArtists(seed, track);
    // The artist's songs are an extra, so a failure here shouldn't cost the rest.
    const ownSongs = Promise.all(artistMbids.map((id) => getSongsBy(id).catch(() => [])));
    let pool = seed.mbid ? await getSimilar(seed.mbid) : [];
    const { mbid, artistMbid } = seed;
    const [own, better, related] = await Promise.all([
      ownSongs,
      mbid && pool.length < ENOUGH ? findBetterKnown(seed, pool, track).catch(() => null) : null,
      pool.length < RANKED ? getRelated(artistMbids, artistMbid, ownSongs) : [],
    ]);
    if (better) ({ seed, similar: pool } = better);
    if (pool.length < RANKED) pool = [...pool, ...related];
    return { track, ...(await studySounds(seed, pool, own.flat(), artistMbids, track)) };
  });

export async function getTraits(songId: string): Promise<Traits> {
  const { track, seed, pool, own, sounds, suggested } = await study(songId);
  if (!seed || (!seed.mbid && pool.length + own.length === 0)) {
    const some = (await otherSongs(track)).length > 0;
    return { status: some ? "limited" : "no_data", sounds: [], suggested: [], year: some ? track.year : null };
  }
  return { status: suggested.length ? "ok" : "limited", sounds, suggested, year: seed.year };
}

/** Finds each song on Spotify, dropping the ones that can't be found. */
async function link(songs: Ranked[]): Promise<Result[]> {
  const ids = await getSpotifyIds(songs.map((s) => s.mbid));
  const tracks = await getTracks([...new Set(ids.values())]);

  let searches = 0;
  async function findTrack(song: Ranked): Promise<Track | undefined> {
    const wanted = { title: song.title, artists: song.credits };
    const linked = tracks.get(ids.get(song.mbid) ?? "");
    if (linked && sameSong(linked, wanted)) return linked;
    if (searches < MAX_SEARCHES) {
      searches += 1;
      // One failed search shouldn't cost the other songs.
      const found = await searchTracks(`${song.title} ${song.artist}`).catch(() => []);
      const exact = found.find((track) => sameSong(track, wanted));
      if (exact) return exact;
    }
    return linked && similarSong(linked, wanted) ? linked : undefined;
  }

  const linked = await Promise.all(
    songs.map(async (song): Promise<Result | null> => {
      const track = await findTrack(song);
      if (!track) return null;
      return { ...toSong(track), year: song.year ?? track.year, match: song.match, reasons: song.reasons };
    }),
  );

  const seen = new Set<string>();
  return linked
    .filter((r): r is Result => r !== null && !seen.has(r.id) && Boolean(seen.add(r.id)))
    .slice(0, MAX_RESULTS);
}

export async function discover(songId: string, filters: Filters): Promise<Discovery> {
  const { track, seed, pool, own, sounds } = await study(songId);
  const chosen = checkSounds(filters.sounds, sounds, "song");

  const results = seed ? await findMatches(seed, pool, own, { ...filters, sounds: chosen }) : [];
  if (results.length === 0) {
    const others = await otherSongs(track);
    return { status: others.length ? "limited" : "no_data", results: others };
  }
  const strong = results.filter((r) => r.match === "strong").length;
  return { status: strong >= ENOUGH_STRONG ? "ok" : "limited", results };
}

async function findMatches(seed: Candidate, pool: Candidate[], own: Candidate[], filters: Filters): Promise<Result[]> {
  let extra: Candidate[] = [];
  if (pool.length < ENOUGH) {
    const sounds = filters.sounds.length ? filters.sounds : seed.sounds.slice(0, MAX_SOUNDS).map((s) => s.name);
    extra = await fillBySound(sounds, filters.reach, RANKED);
  }
  return link(rank(seed, [...pool, ...extra, ...own], filters, RANKED));
}
