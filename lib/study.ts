import { AppError } from "./errors";
import { getFromSimilarArtists, getSpotifyIds } from "./listenbrainz";
import { highestOf, likeness } from "./rank";
import { getArtistGenres, getTracks } from "./spotify";
import { suggest } from "./suggest";
import { soundKey } from "./tags";
import { shareArtist } from "./text";
import type { Candidate, Sound, SoundChoice } from "./types";

/** What songs and albums have in common: finding related artists and working out the sound. */

/** At most this many of the original artists are looked into. */
export const MAX_ARTISTS = 2;
/** With more artists than this on a song, they may never have worked together. */
const MOST_CREDITED = 4;
/** Spotify's genres are looked up for this many of the closest artists, 50 at most with the original's own. */
const ARTISTS_STUDIED = 40;

/**
 * The chosen sounds as they were offered. After a restart the choices can differ a little
 * from the ones still on screen.
 */
export function checkSounds(chosen: string[], offered: SoundChoice[], what: "song" | "album"): string[] {
  return chosen.map((name) => {
    const match = offered.find((s) => soundKey(s.name) === soundKey(name));
    if (!match) throw new AppError("bad_request", `The sounds for this ${what} have changed. Pick the ${what} again.`);
    return match.name;
  });
}

/** Everyone else credited on an artist's songs, the most frequent first. */
export function findPartners(songs: Candidate[], artistMbids: string[]): string[] {
  const times = new Map<string, number>();
  const shared = songs.filter((song) => song.artistMbids.length <= MOST_CREDITED);
  for (const id of shared.flatMap((song) => song.artistMbids)) {
    if (!artistMbids.includes(id)) times.set(id, (times.get(id) ?? 0) + 1);
  }
  return [...times].sort((a, b) => b[1] - a[1]).map(([id]) => id);
}

/** Songs by artists related to each of these. */
export async function getRelated(artistMbids: string[], main: string, own: Promise<Candidate[][]>): Promise<Candidate[]> {
  const songs = await Promise.all(
    artistMbids.map((id, i) =>
      getFromSimilarArtists(id, main, own.then((found) => findPartners(found[i], artistMbids))),
    ),
  );
  return songs.flat();
}

/**
 * Adds the genres Spotify lists for each artist, and works out which sounds to offer.
 * `track` is the song or album itself, as Spotify credits it.
 */
export async function studySounds(
  seed: Candidate,
  pool: Candidate[],
  own: Candidate[],
  artistMbids: string[],
  track: { artists: string[]; artistIds: string[] },
) {
  const highest = highestOf(pool);
  const artists = new Map<string, { name: string; close: number; songs: Candidate[] }>();
  for (const song of pool) {
    if (!song.artistMbid || artistMbids.includes(song.artistMbid)) continue;
    const artist = artists.get(song.artistMbid) ?? { name: song.credits[1] ?? song.artist, close: 0, songs: [] };
    artist.close = Math.max(artist.close, likeness(song, seed, highest));
    artist.songs.push(song);
    artists.set(song.artistMbid, artist);
  }
  const closest = new Map([...artists].sort(([, a], [, b]) => b.close - a.close).slice(0, ARTISTS_STUDIED));

  // Genres are an extra, so without them the sounds come from MusicBrainz alone.
  const spotifyIds = await findOnSpotify(closest).catch(() => new Map<string, string>());
  const known = await getArtistGenres([...track.artistIds.slice(0, MAX_ARTISTS), ...spotifyIds.values()]);
  const genresOf = (id = "") => known.get(id)?.genres ?? [];

  // One spelling for each sound, so that a chosen one matches however it was written.
  const spellings = new Map<string, string>();
  const merge = (sounds: Sound[], genres: string[]): Sound[] => {
    const merged = new Map<string, Sound>();
    for (const { name, weight } of [...sounds, ...genres.map((genre) => ({ name: genre, weight: 1 }))]) {
      const key = soundKey(name);
      if (!spellings.has(key)) spellings.set(key, name);
      if (!merged.has(key)) merged.set(key, { name: spellings.get(key)!, weight });
    }
    return [...merged.values()];
  };

  const tags = merge(seed.sounds, []);
  const credited = (song: Candidate) =>
    track.artistIds.slice(0, MAX_ARTISTS).filter((_, i) => shareArtist([track.artists[i]], song.credits));
  const studied = {
    seed: { ...seed, artistMbids, sounds: merge(tags, genresOf(track.artistIds[0])) },
    pool: pool.map((song) => ({ ...song, sounds: merge(song.sounds, genresOf(spotifyIds.get(song.artistMbid))) })),
    own: own.map((song) => ({ ...song, sounds: merge(song.sounds, credited(song).flatMap(genresOf)) })),
  };

  const heard = new Map<string, string[]>();
  for (const song of studied.pool) {
    heard.set(song.artistMbid, [...(heard.get(song.artistMbid) ?? []), ...song.sounds.map((s) => s.name)]);
  }
  const neighbors = [...closest].map(([mbid, { name, close }]) => ({
    name,
    close,
    popularity: known.get(spotifyIds.get(mbid) ?? "")?.popularity ?? 0,
    sounds: heard.get(mbid) ?? [],
    listed: genresOf(spotifyIds.get(mbid)),
  }));
  return { ...studied, ...suggest({ listed: genresOf(track.artistIds[0]), tags }, neighbors) };
}

/** Spotify artist ids by MusicBrainz id, found through one song by each artist. */
async function findOnSpotify(artists: Map<string, { name: string; songs: Candidate[] }>): Promise<Map<string, string>> {
  const links = await getSpotifyIds([...artists.values()].flatMap((a) => a.songs.map((s) => s.mbid)));
  const picks = new Map<string, string>();
  for (const [mbid, { songs }] of artists) {
    const linked = songs.find((song) => links.has(song.mbid));
    if (linked) picks.set(mbid, links.get(linked.mbid)!);
  }
  const tracks = await getTracks([...new Set(picks.values())]);
  const found = new Map<string, string>();
  for (const [mbid, trackId] of picks) {
    const track = tracks.get(trackId);
    const place = track?.artists.findIndex((name) => shareArtist([name], [artists.get(mbid)!.name])) ?? -1;
    if (track?.artistIds[place]) found.set(mbid, track.artistIds[place]);
  }
  return found;
}
