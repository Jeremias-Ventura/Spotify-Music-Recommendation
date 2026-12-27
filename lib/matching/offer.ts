import type { PoolEntry } from "./rank";
import { saysSomething } from "./traits";
import { soundKey } from "./tags";
import { plain } from "./text";
import { hasFilters, type Category, type Option, type SongTraits } from "../types";

/** Enough genres to choose from without listing every one. */
const MOST_GENRES = 12;
/** One related artist or song could be chance. */
const ENOUGH = 2;
/** True of so much music that they say little about one song. */
const BROAD = new Set(["pop", "rock", "latin", "hip hop", "electronic", "indie", "dance", "rap", "r&b", "alternative", "folk", "soul"].map(soundKey));
const BROAD_SHARE = 0.4;
const ENERGY = ["Mellow", "Moderate", "Energetic", "Intense"];

/** Sources spell genres differently. Gives each one a single id, so that choosing it finds every song. */
function shareGenreIds(all: SongTraits[]) {
  const ids = new Map<string, string>();
  for (const { options } of all) {
    const seen = new Set<string>();
    options.genre = options.genre.filter((option) => {
      const key = soundKey(option.label);
      option.id = ids.get(key) ?? option.id;
      ids.set(key, option.id);
      return !seen.has(key) && Boolean(seen.add(key));
    });
  }
}

/** Genres at least two related artists play, the most common first. Broad ones count for less. */
function relatedGenres(own: Option[], pool: PoolEntry[], self: string): Option[] {
  const found = new Map<string, { label: string; artists: Set<string> }>();
  for (const { artist, traits } of pool) {
    for (const { id, label } of traits.options.genre) {
      if (own.some((o) => o.id === id)) continue;
      const genre = found.get(id) ?? { label, artists: new Set() };
      if (plain(artist) !== plain(self)) genre.artists.add(plain(artist));
      found.set(id, genre);
    }
  }
  const value = ({ label, artists }: { label: string; artists: Set<string> }) =>
    artists.size * (BROAD.has(soundKey(label)) ? BROAD_SHARE : 1);
  return [...found]
    .filter(([, { artists }]) => artists.size >= ENOUGH)
    .sort(([, a], [, b]) => value(b) - value(a) || a.label.localeCompare(b.label))
    .slice(0, Math.max(0, MOST_GENRES - own.length))
    .map(([id, { label }]) => ({ id, label, evidence: "related" }));
}

/** Labels the song doesn't have, but that enough of the pool does. */
function otherLabels(category: Category, own: Option[], pool: PoolEntry[], enough: number): Option[] {
  const counts = new Map<string, { label: string; count: number }>();
  for (const { id, label } of pool.flatMap(({ traits }) => traits.options[category])) {
    if (own.some((o) => o.id === id)) continue;
    counts.set(id, { label, count: (counts.get(id)?.count ?? 0) + 1 });
  }
  return [...counts]
    .filter(([, { count }]) => count >= enough)
    .sort(([, a], [, b]) => b.count - a.count || a.label.localeCompare(b.label))
    .map(([id, { label }]) => ({ id, label, evidence: "related" }));
}

/**
 * Everything someone can choose for a song: its own traits first, then what the songs related
 * to it have, so that no choice leads nowhere. Only the song's own traits are ever suggested.
 * Genre ids in `own` and `pool` are changed to match each other.
 */
export function offerTraits(own: SongTraits, pool: PoolEntry[], self = ""): SongTraits {
  shareGenreIds([own, ...pool.map((entry) => entry.traits)]);
  const { genre, vibe, energy, sound } = own.options;
  const options: SongTraits["options"] = {
    genre: [...genre, ...relatedGenres(genre, pool, self)],
    vibe: [...vibe, ...otherLabels("vibe", vibe, pool, ENOUGH)],
    energy: [...energy, ...otherLabels("energy", energy, pool, 1)]
      .sort((a, b) => ENERGY.indexOf(a.label) - ENERGY.indexOf(b.label)),
    sound: [...sound, ...otherLabels("sound", sound, pool, ENOUGH)],
  };
  const any = saysSomething(options);
  const status = !any ? "no_data" : own.status === "limited" || !hasFilters(own.suggested) ? "limited" : "ok";
  return { options, suggested: own.suggested, status };
}
