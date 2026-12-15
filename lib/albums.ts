import { remember } from "./http";
import { findArtist, findSongs, getDetails, getSimilarToAll, getSongsBy, getSpotifyIds } from "./listenbrainz";
import { PREFERRED, rank } from "./rank";
import { getAlbum, getAlbumsBy, getTracks, isAlbum, toAlbum, type AlbumDetails, type Release, type Track } from "./spotify";
import { checkSounds, findPartners, getRelated, MAX_ARTISTS, studySounds } from "./study";
import { albumKey, sameAlbum, shareArtist, similarSong } from "./text";
import { MAX_ALBUMS, type AlbumDiscovery, type AlbumResult, type Candidate, type Filters, type Sound, type Traits } from "./types";

const TEN_MINUTES = 10 * 60 * 1000;
const ENOUGH_STRONG = 5;
/** With this many similar songs, related artists aren't needed. */
const ENOUGH_SIMILAR = 100;
/** How much each song after the best one adds to an album's likeness. */
const PER_EXTRA_SONG = 0.15;
/** An album this much newer than its songs is a reissue. */
const REISSUE_YEARS = 2;
const PLACES = { perArtist: 1, byOriginal: 2 };

/** An album, described as if it were a song so that it can be ranked like one. Its mbid is its Spotify id. */
type AlbumCandidate = Candidate & { release: Release };

/** The artists on most of the songs, the most frequent first. Guests are rarely on more than half. */
function mainArtists(songs: Candidate[]): string[] {
  const times = new Map<string, number>();
  for (const id of songs.flatMap((song) => song.artistMbids)) times.set(id, (times.get(id) ?? 0) + 1);
  return [...times]
    .filter(([, count]) => count > songs.length / 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, MAX_ARTISTS)
    .map(([id]) => id);
}

/** Every sound on an album, weighing more the more of its songs have it. */
function averageSounds(songs: Candidate[]): Sound[] {
  const total = new Map<string, number>();
  for (const { name, weight } of songs.flatMap((song) => song.sounds)) total.set(name, (total.get(name) ?? 0) + weight);
  return [...total].map(([name, weight]) => ({ name, weight: weight / songs.length })).sort((a, b) => b.weight - a.weight);
}

/** Every sound on an album, with the strongest evidence for each. */
function strongestSounds(songs: Candidate[]): Sound[] {
  const best = new Map<string, number>();
  for (const { name, weight } of songs.flatMap((song) => song.sounds)) best.set(name, Math.max(best.get(name) ?? 0, weight));
  return [...best].map(([name, weight]) => ({ name, weight }));
}

/** When an album first came out. Spotify dates a reissue by the reissue, so its songs can say otherwise. */
function firstYear(release: Release, songs: Candidate[]): number | null {
  const newest = Math.max(...songs.map((song) => song.year ?? 0));
  if (!release.year) return newest || null;
  return newest > 0 && release.year - newest > REISSUE_YEARS ? newest : release.year;
}

/** The album someone picked. Null when neither its songs nor its artist can be matched with confidence. */
async function getSeed(album: AlbumDetails, songs: Candidate[]): Promise<Candidate | null> {
  const artistMbids = mainArtists(songs);
  if (artistMbids.length === 0 && album.artistIds[0]) {
    const found = await findArtist(album.artistIds[0]);
    if (found) artistMbids.push(found);
  }
  if (artistMbids.length === 0) return null;
  return {
    mbid: album.id,
    title: album.title,
    artist: album.artist,
    artistMbid: artistMbids[0],
    artistMbids,
    credits: album.artists,
    year: firstYear(album, songs),
    sounds: averageSounds(songs),
    listeners: null,
    similarity: 0,
    source: "similar",
  };
}

/** The id of the artist an album is by, from one of its songs. The song may credit someone else first. */
function artistOf(release: Release, song: Candidate): string {
  const place = song.credits.slice(1).findIndex((name) => shareArtist([name], release.artists));
  return song.artistMbids[place] ?? release.artists[0];
}

/** The albums these songs are on, other than the original. Different editions count as one album. */
function groupAlbums(songs: Candidate[], tracks: Map<string, Track>, original: AlbumDetails, seed: Candidate): AlbumCandidate[] {
  const groups = new Map<string, { releases: Release[]; songs: Candidate[] }>();
  for (const song of songs) {
    const track = tracks.get(song.mbid);
    const release = track?.on;
    if (!release || !isAlbum(release)) continue;
    const named = { title: song.title, artists: song.credits };
    // An album by someone else is a compilation, whatever Spotify calls it.
    if (!similarSong(track, named) || !shareArtist(release.artists, [...song.credits, ...track.artists])) continue;
    if (sameAlbum(release.title, original.title) && shareArtist(release.artists, original.artists)) continue;
    const key = `${albumKey(release.artists[0])} ${albumKey(release.title)}`;
    const group = groups.get(key) ?? { releases: [], songs: [] };
    group.releases.push(release);
    if (!group.songs.some((known) => known.mbid === song.mbid)) group.songs.push(song);
    groups.set(key, group);
  }

  return [...groups.values()].map(({ releases, songs }) => {
    const release = releases.reduce((best, r) => (r.songCount < best.songCount ? r : best));
    const byOriginal = shareArtist(release.artists, original.artists);
    // A song by the original artist on someone else's album means the two have worked together.
    const sourceOf = (song: Candidate) => (byOriginal ? "own" : song.source === "own" ? "partner" : song.source);
    const source = PREFERRED.find((from) => songs.some((song) => sourceOf(song) === from))!;
    const likeness = songs.filter((song) => sourceOf(song) === source).map((song) => song.similarity);
    const best = Math.max(...likeness);
    const total = likeness.reduce((sum, value) => sum + value, 0);
    const artistMbid = byOriginal ? seed.artistMbid : artistOf(release, songs[0]);
    return {
      mbid: release.id,
      title: release.title,
      artist: release.artist,
      artistMbid,
      artistMbids: [artistMbid],
      credits: release.artists,
      year: firstYear(release, songs),
      sounds: strongestSounds(songs),
      listeners: songs.reduce<number | null>((most, { listeners }) => (listeners === null ? most : Math.max(most ?? 0, listeners)), null),
      similarity: best + PER_EXTRA_SONG * (total - best),
      source,
      release,
    };
  });
}

/** Spotify's record of each song, by MusicBrainz id. */
async function findTracks(songs: Candidate[]): Promise<Map<string, Track>> {
  const ids = await getSpotifyIds(songs.map((song) => song.mbid));
  const tracks = await getTracks([...new Set(ids.values())]);
  return new Map([...ids].flatMap(([mbid, id]) => (tracks.has(id) ? [[mbid, tracks.get(id)!] as const] : [])));
}

/** Everything known about an album before any choices are made. It is remembered, as songs are. */
const study = (albumId: string) =>
  remember(`album ${albumId}`, TEN_MINUTES, async () => {
    const album = await getAlbum(albumId);
    const mbids = await findSongs(album.tracks);
    const [details, similar] = await Promise.all([getDetails(mbids), getSimilarToAll(mbids)]);
    const songs = [...details.values()];
    const seed = await getSeed(album, songs);
    if (!seed) return { album, seed, albums: [], sounds: [], suggested: [] };

    const { artistMbid, artistMbids } = seed;
    // These are extras, so a failure here shouldn't cost the rest.
    const ownSongs = Promise.all(artistMbids.map((id) => getSongsBy(id).catch(() => [])));
    const [own, related] = await Promise.all([
      ownSongs,
      similar.length < ENOUGH_SIMILAR
        ? getRelated(artistMbids, artistMbid, ownSongs.then((found) => found.map((by) => [...songs, ...by]))).catch((cause) => {
            if (similar.length === 0) throw cause;
            return [];
          })
        : [],
    ]);
    const pool = [...similar, ...related];
    const tracks = await findTracks([...pool, ...own.flat()]);
    const studied = await studySounds(seed, pool, own.flat(), artistMbids, album);
    const albums = groupAlbums([...studied.pool, ...studied.own], tracks, album, studied.seed);
    return { album, seed: studied.seed, albums, sounds: studied.sounds, suggested: studied.suggested };
  });

/** The last resort: the artist's other albums, straight from Spotify. */
async function otherAlbums(album: AlbumDetails): Promise<AlbumResult[]> {
  const [artistId] = album.artistIds;
  const found: Release[] = [];
  for (const release of artistId ? await getAlbumsBy(artistId) : []) {
    if (![album, ...found].some((known) => sameAlbum(known.title, release.title))) found.push(release);
  }
  return found.map((release) => ({ ...toAlbum(release), match: "close", reasons: ["Same artist"] }));
}

export async function getAlbumTraits(albumId: string): Promise<Traits> {
  const { album, seed, albums, sounds, suggested } = await study(albumId);
  if (!seed || albums.length === 0) {
    const some = (await otherAlbums(album)).length > 0;
    return { status: some ? "limited" : "no_data", sounds: [], suggested: [], year: some ? album.year : null };
  }
  return { status: suggested.length ? "ok" : "limited", sounds, suggested, year: seed.year };
}

export async function discoverAlbums(albumId: string, filters: Filters): Promise<AlbumDiscovery> {
  const { album, seed, albums, sounds } = await study(albumId);
  if (!seed || albums.length === 0) {
    const others = await otherAlbums(album);
    return { status: others.length ? "limited" : "no_data", results: others };
  }

  const chosen = checkSounds(filters.sounds, sounds, "album");
  const releases = new Map(albums.map((a) => [a.mbid, a.release]));
  const results = rank(seed, albums, { ...filters, sounds: chosen }, MAX_ALBUMS, PLACES).map(
    ({ mbid, year, match, reasons }): AlbumResult => ({ ...toAlbum(releases.get(mbid)!), year, match, reasons }),
  );
  const strong = results.filter((r) => r.match === "strong").length;
  return { status: strong >= ENOUGH_STRONG ? "ok" : "limited", results };
}
