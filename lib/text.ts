/** Compares songs from services that write titles and artists differently. */

type Named = { title: string; artists: string[] };

const FEATURED = /\s*[([]\s*(?:feat|ft|featuring)\b[^)\]]*[)\]]/gi;
/** Stops before anything that follows the names, such as " - Remix" or "(Live)". */
const FEATURED_AT_END = /\s+(?:feat|ft|featuring)\b\.?\s.*?(?=\s+-\s|\s*[([]|$)/i;
const REMASTER = /\s*[([][^)\]]*\bremaster(?:ed)?\b[^)\]]*[)\]]/gi;
const REMASTER_AT_END = /\s+-\s+[^-]*\bremaster(?:ed)?\b.*$/i;
/** Words that mean a different recording, even when it was also remastered. */
const OTHER_RECORDING = /\b(?:live|remix|mix|acoustic|demo|instrumental|unplugged|edit|rework|sessions?)\b/i;

/** What follows the name in a title: "(…)", "[…]" or " - …". */
const NOTES = /[([][^)\]]*[)\]]|\s[-–]\s.*$/g;
const OTHER_VERSION = /\b(?:live|en vivo|directo|remix|mix|acoustic|demo|instrumental|unplugged|edit|rework|sessions?|version|sped up|slowed)\b/i;
const NOT_A_SONG = /^(?:intro|outro|interlude|skit)\b|[([]\s*(?:intro|outro|interlude|skit)\b/i;

/** True for remixes, live versions, intros and the like. */
export const isOtherVersion = (title: string): boolean =>
  NOT_A_SONG.test(title) || (title.match(NOTES) ?? []).some((note) => OTHER_VERSION.test(note));

const dropRemaster = (note: string) => (OTHER_RECORDING.test(note) ? note : "");

/** The title without featured artists or remaster notes. Live versions and remixes are kept apart. */
export function baseTitle(title: string): string {
  const base = title
    .replace(FEATURED, "")
    .replace(FEATURED_AT_END, "")
    .replace(REMASTER, dropRemaster)
    .replace(REMASTER_AT_END, dropRemaster)
    .trim();
  return base || title.trim();
}

/** Lowercase, without accents. */
export const plain = (text: string) =>
  text.normalize("NFKD").replace(/[̀-ͯ]/g, "").normalize("NFC").toLowerCase();

const lettersOnly = (text: string) => plain(text).replace(/[^\p{L}\p{N}\p{M}]+/gu, "") || plain(text).trim();

export const normalizeTitle = (title: string): string => lettersOnly(baseTitle(title));

const EDITION = /\b(?:deluxe|edition|expanded|extended|remaster(?:ed)?|anniversary|bonus|explicit|reissue)\b/i;
const OTHER_ALBUM = /\b(?:live|remix(?:es|ed)?|acoustic|demos?|instrumentals?|karaoke|commentary|sped up|slowed)\b/i;
const OTHER_ALBUM_ANYWHERE = /^live (?:at|in|from|on)\b|\ben (?:vivo|directo)\b|\bunplugged\b|\bsoundtrack\b|(?:\b|_)remix(?:es|ed)\b/i;

/** True for live, remix, acoustic and similar albums, and for soundtracks. */
export const isOtherAlbum = (title: string): boolean =>
  OTHER_ALBUM_ANYWHERE.test(title) || (title.match(NOTES) ?? []).some((note) => OTHER_ALBUM.test(note));

/** The same for every edition of an album, such as deluxe and remastered ones. */
export const albumKey = (title: string): string =>
  lettersOnly(title.replace(NOTES, (note) => (EDITION.test(note) ? "" : note)).trim() || title);

export const sameAlbum = (a: string, b: string): boolean => albumKey(a) === albumKey(b);

/** True when both songs credit at least one of the same artists, by full name. */
export function shareArtist(a: string[], b: string[]): boolean {
  const names = new Set(a.map(lettersOnly).filter(Boolean));
  return b.some((name) => names.has(lettersOnly(name)));
}

export function sameSong(a: Named, b: Named): boolean {
  return normalizeTitle(a.title) === normalizeTitle(b.title) && shareArtist(a.artists, b.artists);
}

/** Looser than `sameSong`: one title may be a longer way of writing the other. */
export function similarSong(a: Named, b: Named): boolean {
  const [x, y] = [normalizeTitle(a.title), normalizeTitle(b.title)];
  return (x.includes(y) || y.includes(x)) && shareArtist(a.artists, b.artists);
}
