import { requestJson } from "./http";
import { toSounds, type RawTags } from "./tags";
import { baseTitle, isOtherVersion, sameSong } from "./text";
import type { Candidate, Reach } from "./types";

const MUSICBRAINZ = "https://musicbrainz.org/ws/2";
const LISTENBRAINZ = "https://api.listenbrainz.org/1";
/** Experimental ListenBrainz services. They could change without notice. */
const LABS = "https://labs.api.listenbrainz.org";
const SIMILARITY =
  "session_based_days_7500_session_300_contribution_5_threshold_15_limit_50_skip_30";
const ARTIST_SIMILARITY =
  "session_based_days_7500_session_300_contribution_5_threshold_10_limit_100_filter_True_skip_30";
const DAY = 24 * 60 * 60 * 1000;

/**
 * MusicBrainz allows one request per second, and turns away about half of them at random.
 * Waiting longer doesn't help, so retries keep to the same pace.
 */
const slow = { cacheMs: DAY, lane: "musicbrainz", spacingMs: 1100, retries: 7, retryMs: 0 };
const normal = { cacheMs: DAY };

type Recording = {
  id: string;
  title: string;
  "artist-credit"?: { name: string; joinphrase?: string }[];
};
type Popularity = {
  recording_mbid: string;
  total_listen_count: number | null;
  total_user_count: number | null;
};
type Metadata = {
  recording: { name: string; first_release_date?: string | null };
  artist: { name: string; artists: { artist_mbid: string; name?: string }[] };
  release?: { year?: number | null };
  tag?: RawTags;
};

async function getPopularity(mbids: string[]): Promise<Map<string, Popularity>> {
  if (mbids.length === 0) return new Map();
  const found = await requestJson<Popularity[]>(`${LISTENBRAINZ}/popularity/recording`, {
    ...normal,
    method: "POST",
    body: { recording_mbids: mbids },
  });
  return new Map((found ?? []).map((p) => [p.recording_mbid, p]));
}

async function mostPlayed(recordings: Recording[]): Promise<string | null> {
  if (recordings.length < 2) return recordings[0]?.id ?? null;
  const popularity = await getPopularity(recordings.map((r) => r.id));
  const plays = (r: Recording) => popularity.get(r.id)?.total_listen_count ?? 0;
  return recordings.reduce((best, r) => (plays(r) > plays(best) ? r : best)).id;
}

/** Each credited artist, plus the whole credit as written. */
function creditsOf(r: Recording): string[] {
  const credit = r["artist-credit"] ?? [];
  return [...credit.map((c) => c.name), credit.map((c) => c.name + (c.joinphrase ?? "")).join("")];
}

const quoted = (text: string) => `"${text.replace(/["\\]/g, "\\$&")}"`;

type SongName = { title: string; artist: string };

/**
 * Finds the MusicBrainz id for a song, first by its recording code and then by exact
 * title and artist. Returns null rather than guessing.
 */
export async function findRecording(song: SongName & { isrc: string | null }): Promise<string | null> {
  if (song.isrc && /^[A-Z0-9]{12}$/i.test(song.isrc)) {
    const byCode = await requestJson<{ recordings?: Recording[] }>(
      `${MUSICBRAINZ}/isrc/${song.isrc.toUpperCase()}?fmt=json`,
      slow,
    );
    const match = await mostPlayed(byCode?.recordings ?? []);
    if (match) return match;
  }
  return findByName(song);
}

/** The most played recording with exactly this title and artist. */
export async function findByName(song: SongName): Promise<string | null> {
  const query = `recording:${quoted(baseTitle(song.title))} AND artist:${quoted(song.artist)}`;
  const byName = await requestJson<{ recordings?: Recording[] }>(
    `${MUSICBRAINZ}/recording?fmt=json&limit=100&query=${encodeURIComponent(query)}`,
    slow,
  );
  const wanted = { title: song.title, artists: [song.artist] };
  return mostPlayed(
    (byName?.recordings ?? []).filter((r) => sameSong(wanted, { title: r.title, artists: creditsOf(r) })),
  );
}

type Found = { index: number; recording_mbid: string; recording_name: string; artist_credit_name: string };

/** The usual ways to write who a song is by, the most exact first. */
function waysToCredit([main = "", ...guests]: string[]): string[] {
  if (guests.length === 0) return [main];
  const last = guests[guests.length - 1];
  const everyone = `${[main, ...guests.slice(0, -1)].join(", ")} & ${last}`;
  return [everyone, `${main} feat. ${[guests.slice(0, -1).join(", "), last].filter(Boolean).join(" & ")}`, main];
}

/**
 * The MusicBrainz ids of many songs at once, by exact title and artists. Songs that
 * aren't found are left out. An experimental service, but far faster than MusicBrainz.
 */
export async function findSongs(songs: { title: string; artists: string[] }[]): Promise<string[]> {
  if (songs.length === 0) return [];
  const asked = songs.flatMap((song, i) => waysToCredit(song.artists).map((credit) => ({ song: i, title: song.title, credit })));
  const found = await requestJson<Found[]>(`${LABS}/acr-lookup/json`, {
    ...normal,
    method: "POST",
    body: asked.map(({ title, credit }) => ({ artist_credit_name: credit, recording_name: baseTitle(title) })),
  });
  const mbids = new Map<number, string>();
  for (const { index, recording_mbid, recording_name, artist_credit_name } of (found ?? []).sort((a, b) => a.index - b.index)) {
    const match = asked[index];
    if (!match || mbids.has(match.song)) continue;
    if (sameSong({ title: match.title, artists: [match.credit] }, { title: recording_name, artists: [artist_credit_name] })) {
      mbids.set(match.song, recording_mbid);
    }
  }
  return [...new Set(mbids.values())];
}

/** The listed release is sometimes a reissue, so the earliest known year wins. */
function firstYear(m: Metadata): number | null {
  const years = [Number(m.recording.first_release_date?.slice(0, 4)), Number(m.release?.year)];
  const known = years.filter((year) => year > 0);
  return known.length ? Math.min(...known) : null;
}

/** Looks up names, years, sounds and listeners. Unknown songs are left out. */
export async function getDetails(mbids: string[]): Promise<Map<string, Candidate>> {
  if (mbids.length === 0) return new Map();
  const [metadata, popularity] = await Promise.all([
    requestJson<Record<string, Metadata>>(`${LISTENBRAINZ}/metadata/recording/`, {
      ...normal,
      method: "POST",
      body: { recording_mbids: mbids, inc: "artist tag release" },
    }),
    getPopularity(mbids),
  ]);
  const details = new Map<string, Candidate>();
  for (const [mbid, m] of Object.entries(metadata ?? {})) {
    if (!m?.recording?.name || !m.artist?.name) continue;
    details.set(mbid, {
      mbid,
      title: m.recording.name,
      artist: m.artist.name,
      artistMbid: m.artist.artists?.[0]?.artist_mbid ?? "",
      artistMbids: (m.artist.artists ?? []).map((a) => a.artist_mbid),
      credits: [m.artist.name, ...(m.artist.artists ?? []).flatMap((a) => a.name ?? [])],
      year: firstYear(m),
      sounds: toSounds(m.tag),
      listeners: popularity.get(mbid)?.total_user_count ?? null,
      similarity: 0,
      source: "similar",
    });
  }
  return details;
}

/** Songs played by the same listeners, up to 100, most similar first. */
export async function getSimilar(mbid: string): Promise<Candidate[]> {
  const found = await requestJson<{ recording_mbid: string; score: number }[]>(
    `${LABS}/similar-recordings/json?recording_mbids=${mbid}&algorithm=${SIMILARITY}`,
    normal,
  );
  const scores = new Map((found ?? []).map((s) => [s.recording_mbid, s.score]));
  const details = await getDetails([...scores.keys()]);
  return [...details.values()]
    .map((song) => ({ ...song, similarity: scores.get(song.mbid) ?? 0 }))
    .sort((a, b) => b.similarity - a.similarity);
}

/** The most similar songs to keep for a whole album. */
const SIMILAR_TO_ALBUM = 150;

/**
 * Songs played by the same listeners as the songs on an album, most similar first. Each of
 * the album's songs gives up to 1, so songs that go with more of the album come first.
 */
export async function getSimilarToAll(mbids: string[]): Promise<Candidate[]> {
  if (mbids.length === 0) return [];
  const found = await requestJson<{ recording_mbid: string; reference_mbid: string; score: number }[]>(
    `${LABS}/similar-recordings/json`,
    { ...normal, method: "POST", body: [{ recording_mbids: mbids, algorithm: SIMILARITY }] },
  );
  const highest = new Map<string, number>();
  for (const { reference_mbid: from, score } of found ?? []) highest.set(from, Math.max(highest.get(from) ?? 1, score));
  const scores = new Map<string, number>();
  for (const { recording_mbid: id, reference_mbid: from, score } of found ?? []) {
    if (!mbids.includes(id)) scores.set(id, (scores.get(id) ?? 0) + score / highest.get(from)!);
  }
  const best = [...scores].sort((a, b) => b[1] - a[1]).slice(0, SIMILAR_TO_ALBUM);
  const details = await getDetails(best.map(([id]) => id));
  return best.flatMap(([id, similarity]) => (details.has(id) ? [{ ...details.get(id)!, similarity }] : []));
}

/** Finds an artist by the Spotify link listed in MusicBrainz, so same-named artists can't be confused. */
export async function findArtist(spotifyId: string): Promise<string | null> {
  const link = encodeURIComponent(`https://open.spotify.com/artist/${spotifyId}`);
  const found = await requestJson<{ relations?: { artist?: { id: string } }[] }>(
    `${MUSICBRAINZ}/url?fmt=json&inc=artist-rels&resource=${link}`,
    slow,
  );
  return found?.relations?.find((r) => r.artist)?.artist?.id ?? null;
}

type Radio = Record<string, { recording_mbid: string }[]>;

/** Songs by an artist and similar ones, by artist id. Here 100 is the most popular end, the reverse of lb-radio/tags. */
async function getRadio(artistMbid: string, mode: string, artists: number, songs: number): Promise<Radio> {
  const query = `mode=${mode}&max_similar_artists=${artists}&max_recordings_per_artist=${songs}&pop_begin=50&pop_end=100`;
  return (await requestJson<Radio>(`${LISTENBRAINZ}/lb-radio/artist/${artistMbid}?${query}`, normal)) ?? {};
}

/** Details of the songs that are on Spotify, without remixes, live versions and the like. */
async function getPlayable(mbids: string[]): Promise<Candidate[]> {
  const [onSpotify, details] = await Promise.all([getSpotifyIds(mbids), getDetails(mbids)]);
  return [...details.values()].filter((song) => onSpotify.has(song.mbid) && !isOtherVersion(song.title));
}

const byListeners = (a: Candidate, b: Candidate) => (b.listeners ?? 0) - (a.listeners ?? 0);

/** An artist's better known songs. Similarity runs from 1 for the most played down towards 0. */
export async function getSongsBy(artistMbid: string): Promise<Candidate[]> {
  const radio = await getRadio(artistMbid, "easy", 1, 25);
  const songs = await getPlayable((radio[artistMbid] ?? []).map((s) => s.recording_mbid));
  return songs
    .sort(byListeners)
    .map((song, i) => ({ ...song, similarity: 1 - i / songs.length, source: "own" as const }));
}

const ARTISTS_ASKED = 40;
const ARTISTS_USED = 30;
const SONGS_PER_ARTIST = 6;
/** Artists looked up one by one, which is limited to about 30 requests every 10 seconds. */
const PARTNERS_USED = 5;
const SCORED_USED = 8;
/** A shorter list of scored artists is mostly chance. */
const SCORED_ENOUGH = 5;
/** Next to scored artists, the ones from the radio count for half. */
const UNSCORED = 0.5;

/** How close two artists are in size: 1 for equal, 0 when one has 100 times the listeners. */
const closeness = (a: number, b: number) => Math.max(0, 1 - Math.abs(Math.log10(a / b)) / 2);

/** Artists played by the same listeners, with scores. An extra, so it is empty when the service fails. */
async function getScoredArtists(artistMbid: string): Promise<Map<string, number>> {
  const found = await requestJson<{ artist_mbid: string; score: number }[]>(
    `${LABS}/similar-artists/json?artist_mbids=${artistMbid}&algorithm=${ARTIST_SIMILARITY}`,
    normal,
  ).catch(() => null);
  const others = (found ?? []).filter((a) => a.artist_mbid !== artistMbid);
  return new Map(others.length >= SCORED_ENOUGH ? others.map((a) => [a.artist_mbid, a.score]) : []);
}

/** How many listeners each artist has. */
async function getSizes(artistMbids: string[]): Promise<Map<string, number | null>> {
  const found = await requestJson<{ artist_mbid: string; total_user_count: number | null }[]>(
    `${LISTENBRAINZ}/popularity/artist`,
    { ...normal, method: "POST", body: { artist_mbids: [...new Set(artistMbids)] } },
  );
  return new Map((found ?? []).map((a) => [a.artist_mbid, a.total_user_count]));
}

type Relative = { id: string; close: number; source: "partner" | "artist" };

/**
 * Better known songs by artists related to this one: first those they have recorded with
 * (`partnersOf`, most often first), then those with the same listeners. Big stars turn up next
 * to almost everyone, so artists are judged against their size. For a collaboration, size is
 * measured against the main artist, and only that one's listeners are compared.
 */
export async function getFromSimilarArtists(
  artistMbid: string,
  mainMbid = artistMbid,
  partnersOf: Promise<string[]> = Promise.resolve([]),
): Promise<Candidate[]> {
  if (!artistMbid) return [];
  const [partners, scores, ...replies] = await Promise.all([
    partnersOf,
    artistMbid === mainMbid ? getScoredArtists(artistMbid) : new Map<string, number>(),
    ...["easy", "medium"].map((mode) => getRadio(artistMbid, mode, ARTISTS_ASKED, SONGS_PER_ARTIST)),
  ]);
  const songs = new Map(replies.flatMap((reply) => Object.entries(reply)));
  songs.delete(artistMbid);

  const sizes = await getSizes([mainMbid, ...songs.keys(), ...scores.keys(), ...partners]);
  const own = sizes.get(mainMbid);
  const size = (id: string) => sizes.get(id) ?? 0;
  const close = (id: string) => (own && size(id) ? closeness(own, size(id)) : 0.5);

  // A star shares some listeners with everyone, so a score counts for less the bigger the artist.
  const standOut = (id: string) => scores.get(id)! / Math.sqrt(size(id) || 1);
  const scored = [...scores.keys()]
    .filter((id) => !partners.includes(id) && close(id) > 0)
    .sort((a, b) => standOut(b) - standOut(a))
    .slice(0, SCORED_USED);
  const relatives: Relative[] = [
    ...partners.slice(0, PARTNERS_USED).map((id) => ({ id, close: close(id), source: "partner" as const })),
    ...scored.map((id, i) => ({ id, close: 1 - i / SCORED_USED / 2, source: "artist" as const })),
  ];
  const known = new Set(relatives.map((r) => r.id));
  const others = [...songs.keys()]
    .filter((id) => !known.has(id) && close(id) > 0)
    .map((id) => ({ id, close: close(id) * (scored.length ? UNSCORED : 1), source: "artist" as const }))
    .sort((a, b) => b.close - a.close);
  relatives.push(...others.slice(0, Math.max(0, ARTISTS_USED - relatives.length)));

  await Promise.all(
    relatives
      .filter(({ id }) => !songs.has(id))
      .map(async ({ id }) => {
        const radio = await getRadio(id, "easy", 1, SONGS_PER_ARTIST).catch(() => ({}) as Radio);
        songs.set(id, radio[id] ?? []);
      }),
  );
  const from = new Map(relatives.flatMap((r) => (songs.get(r.id) ?? []).map((s) => [s.recording_mbid, r] as const)));

  return (await getPlayable([...from.keys()]))
    .map((song) => ({ ...song, similarity: from.get(song.mbid)!.close, source: from.get(song.mbid)!.source }))
    .sort((a, b) => b.similarity - a.similarity || byListeners(a, b));
}

/** In ListenBrainz's tag radio, 0 is the most popular end and 100 the least. */
const POPULARITY: Record<Reach, [number, number]> = { any: [0, 50], known: [0, 50], deeper: [50, 100] };

/** Songs that share a sound, for when there are too few similar ones. */
export async function fillBySound(sounds: string[], reach: Reach, count: number): Promise<Candidate[]> {
  if (sounds.length === 0) return [];
  const [from, to] = POPULARITY[reach];
  const query = new URLSearchParams(sounds.map((sound) => ["tag", sound]));
  query.set("operator", "or");
  query.set("pop_begin", String(from));
  query.set("pop_end", String(to));
  query.set("count", String(count));
  const found = await requestJson<{ recording_mbid: string }[]>(`${LISTENBRAINZ}/lb-radio/tags?${query}`, normal);
  const details = await getDetails([...new Set((found ?? []).map((f) => f.recording_mbid))]);
  return [...details.values()].map((song) => ({ ...song, source: "fill" as const }));
}

const links = new Map<string, { until: number; id: string | null }>();

/** Forgets which songs are on Spotify. Used between tests. */
export const resetListenBrainz = (): void => links.clear();

/** Spotify track ids by MusicBrainz id. Songs without one are left out. Each is remembered, because this is slow. */
export async function getSpotifyIds(mbids: string[]): Promise<Map<string, string>> {
  if (mbids.length === 0) return new Map();
  const now = Date.now();
  for (const [mbid, saved] of links) if (saved.until <= now) links.delete(mbid);

  const missing = [...new Set(mbids)].filter((mbid) => !links.has(mbid));
  if (missing.length > 0) {
    const found = await requestJson<{ recording_mbid: string; spotify_track_ids?: string[] }[]>(
      `${LABS}/spotify-id-from-mbid/json`,
      { method: "POST", body: missing.map((recording_mbid) => ({ recording_mbid })) },
    );
    const ids = new Map((found ?? []).map((f) => [f.recording_mbid, f.spotify_track_ids?.[0] ?? null]));
    for (const mbid of missing) links.set(mbid, { until: now + DAY, id: ids.get(mbid) ?? null });
  }
  return new Map(mbids.flatMap((mbid) => (links.get(mbid)?.id ? [[mbid, links.get(mbid)!.id!] as const] : [])));
}
