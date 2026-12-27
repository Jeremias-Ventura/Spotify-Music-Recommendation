import { remember, requestJson } from "./http";
import { languageOf, type Language } from "../matching/language";
import { sameSong } from "../matching/text";

/** What lyrics say about a song. sung: whether it has words at all. */
export type Sung = { sung: boolean; language: Language | null };

type Found = { trackName?: string; artistName?: string; instrumental?: boolean; plainLyrics?: string | null };
const DAY = 24 * 60 * 60 * 1000;

/**
 * Looks a song up in LRCLIB, a free lyrics library. The words are read once to find the
 * language and then dropped: they are never kept, sent to the browser or shown.
 * null when it isn't known.
 */
export function readLyrics({ title, artists }: { title: string; artists: string[] }): Promise<Sung | null> {
  const search = new URLSearchParams({ track_name: title, artist_name: artists[0] ?? "" });
  return remember(`lyrics ${search}`, DAY, async () => {
    // LRCLIB asks for a pause between requests. Retrying isn't worth the wait.
    const found = await requestJson<Found[]>(`https://lrclib.net/api/search?${search}`, { lane: "lrclib", spacingMs: 250, retries: 0 });
    const same = (Array.isArray(found) ? found : [])
      .filter((song) => song.trackName && song.artistName && sameSong({ title: song.trackName, artists: [song.artistName] }, { title, artists }));
    const words = same.find((song) => song.plainLyrics?.trim())?.plainLyrics;
    if (words) return { sung: true, language: languageOf(words) };
    return same.some((song) => song.instrumental) ? { sung: false, language: null } : null;
  }).catch(() => null);
}
