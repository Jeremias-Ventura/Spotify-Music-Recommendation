"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { singleFlight } from "@/lib/single-flight";
import {
  MAX_SOUNDS,
  type Album,
  type AlbumDiscovery,
  type ApiError,
  type Discovery,
  type Era,
  type Filters,
  type Reach,
  type Song,
  type Traits,
  type User,
} from "@/lib/types";

/** What someone is discovering. */
export type Mode = "songs" | "albums";

/** Only songs have an `album`, and only albums have a `songCount`. */
export type Item = Song | Album;
type Found = Discovery | AlbumDiscovery;

/** Where each mode asks, and what it calls things. */
const API = {
  songs: { search: "/api/songs", discover: "/api/discover", from: "songId" },
  albums: { search: "/api/albums", discover: "/api/albums/discover", from: "albumId" },
} as const;

/** idle: not started. loading: waiting. ready: has an answer. error: see `error`. */
export type Progress = "idle" | "loading" | "ready" | "error";

const NO_FILTERS: Filters = { sounds: [], era: "any", reach: "any" };
/** Change this whenever what is saved changes shape, so older data is ignored. */
const SAVED_KEY = "song-discovery-3";

class RequestError extends Error {
  constructor(readonly detail: ApiError) {
    super(detail.message);
  }
}

async function call<T>(path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method: body === undefined ? "GET" : "POST",
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new RequestError({ error: "busy", message: "Could not reach the app. Is it still running?" });
  }
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) {
    throw new RequestError(data ?? { error: "busy", message: "Something went wrong. Please try again." });
  }
  return data as T;
}

const toError = (cause: unknown): ApiError =>
  cause instanceof RequestError
    ? cause.detail
    : { error: "busy", message: "Something went wrong. Please try again." };

type Saved = {
  mode: Mode;
  picked: Item | null;
  traits: Traits | null;
  filters: Filters;
  used: Filters | null;
  discovery: Found | null;
  removed: string[];
  name: string;
  /** Albums added to the library. Missing in data saved by older versions. */
  added?: Record<string, Progress>;
};

/** What was on screen before leaving to sign in, if anything. */
function takeSaved(): Saved | null {
  const text = sessionStorage.getItem(SAVED_KEY);
  sessionStorage.removeItem(SAVED_KEY);
  try {
    return text ? (JSON.parse(text) as Saved) : null;
  } catch {
    return null;
  }
}

const sameFilters = (a: Filters, b: Filters) =>
  a.era === b.era && a.reach === b.reach && [...a.sounds].sort().join("\n") === [...b.sounds].sort().join("\n");

/**
 * Everything the discovery screen needs: its data, its progress and its actions. It works
 * the same way for songs and for albums.
 * Any interface can be built on top of this without touching the API.
 */
export function useDiscovery() {
  const [mode, changeMode] = useState<Mode>("songs");
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Item[]>([]);
  const [searching, setSearching] = useState<Progress>("idle");

  const [picked, setPicked] = useState<Item | null>(null);
  const [traits, setTraits] = useState<Traits | null>(null);
  const [reading, setReading] = useState<Progress>("idle");

  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  /** The filters behind the current results. */
  const [used, setUsed] = useState<Filters | null>(null);
  const [discovery, setDiscovery] = useState<Found | null>(null);
  const [discovering, setDiscovering] = useState<Progress>("idle");
  const [removed, setRemoved] = useState<string[]>([]);

  const [name, setPlaylistName] = useState("");
  const [saving, setSaving] = useState<Progress>("idle");
  const [playlistUrl, setPlaylistUrl] = useState<string | null>(null);

  /** Albums being added to the library, or already added, by id. Kept while refining. */
  const [added, setAdded] = useState<Record<string, Progress>>({});
  const addedNow = useRef<Record<string, Progress>>({});
  const markAdded = useCallback((next: Record<string, Progress>) => {
    addedNow.current = next;
    setAdded(next);
  }, []);

  const [user, setUser] = useState<User | null>(null);
  const [error, setError] = useState<ApiError | null>(null);

  // Only the newest request of each kind may change the screen.
  const latest = useRef({ search: 0, pick: 0, discover: 0, save: 0 });

  const results = useMemo<Found["results"][number][]>(() => discovery?.results ?? [], [discovery]);
  const kept = useMemo(() => results.filter((r) => !removed.includes(r.id)), [results, removed]);

  /** A change to the list or its name means what was saved no longer matches. */
  const resetSave = useCallback(() => {
    latest.current.save++;
    setSaving("idle");
    setPlaylistUrl(null);
  }, []);

  const search = useCallback(async () => {
    if (!query.trim()) return;
    const turn = ++latest.current.search;
    setSearching("loading");
    setError(null);
    try {
      const reply = await call<Partial<Record<Mode, Item[]>>>(`${API[mode].search}?q=${encodeURIComponent(query.trim())}`);
      if (turn !== latest.current.search) return;
      setFound(reply[mode] ?? []);
      setSearching("ready");
    } catch (cause) {
      if (turn !== latest.current.search) return;
      setError(toError(cause));
      setSearching("error");
    }
  }, [mode, query]);

  const clear = useCallback(() => {
    latest.current.pick++;
    latest.current.discover++;
    setPicked(null);
    setTraits(null);
    setReading("idle");
    setFilters(NO_FILTERS);
    setUsed(null);
    setDiscovery(null);
    setDiscovering("idle");
    setRemoved([]);
    setPlaylistName("");
    markAdded({});
    setError(null);
    resetSave();
  }, [resetSave, markAdded]);

  /** Switches between songs and albums, and starts over. What was typed stays. */
  const setMode = useCallback(
    (next: Mode) => {
      if (next === mode) return;
      clear();
      latest.current.search++;
      setSearching("idle");
      setFound([]);
      changeMode(next);
    },
    [mode, clear],
  );

  /** What was removed earlier stays removed, so refining doesn't bring them back. */
  const find = useCallback(
    async (kind: Mode, from: Item, wanted: Filters) => {
      const turn = ++latest.current.discover;
      setDiscovering("loading");
      setError(null);
      resetSave();
      try {
        const answer = await call<Found>(API[kind].discover, { [API[kind].from]: from.id, ...wanted });
        if (turn !== latest.current.discover) return;
        setDiscovery(answer);
        setUsed(wanted);
        setDiscovering("ready");
      } catch (cause) {
        if (turn !== latest.current.discover) return;
        setError(toError(cause));
        setDiscovering("error");
      }
    },
    [resetSave],
  );

  const start = useCallback(
    async (kind: Mode, item: Item) => {
      clear();
      const turn = ++latest.current.pick;
      setPicked(item);
      setPlaylistName(`More like ${item.title}`.slice(0, 100));
      setReading("loading");
      try {
        const answer = await call<Traits>(`${API[kind].search}/${encodeURIComponent(item.id)}/traits`);
        if (turn !== latest.current.pick) return;
        const wanted = { ...NO_FILTERS, sounds: answer.suggested };
        setTraits(answer);
        setFilters(wanted);
        setReading("ready");
        if (answer.status !== "no_data") await find(kind, item, wanted);
      } catch (cause) {
        if (turn !== latest.current.pick) return;
        setError(toError(cause));
        setReading("error");
      }
    },
    [clear, find],
  );
  /** Looks up a song or album, chooses the suggested sounds and finds more like it. */
  const pick = useCallback((item: Item) => start(mode, item), [start, mode]);

  const toggleSound = useCallback((sound: string) => {
    setFilters((now) => {
      if (now.sounds.includes(sound)) {
        return { ...now, sounds: now.sounds.filter((s) => s !== sound) };
      }
      return now.sounds.length >= MAX_SOUNDS ? now : { ...now, sounds: [...now.sounds, sound] };
    });
  }, []);
  const setEra = useCallback((era: Era) => setFilters((now) => ({ ...now, era })), []);
  const setReach = useCallback((reach: Reach) => setFilters((now) => ({ ...now, reach })), []);

  /** Finds matches again with the current filters. */
  const discover = useCallback(async () => {
    if (picked && saving !== "loading") await find(mode, picked, filters);
  }, [mode, picked, saving, filters, find]);

  /** Repeats whichever step failed. */
  const retry = useCallback(async () => {
    if (picked) await (traits ? find(mode, picked, filters) : start(mode, picked));
  }, [mode, picked, traits, filters, find, start]);

  // The list and name are locked while saving, so they always match the saved playlist.
  const toggleKept = useCallback(
    (id: string) => {
      if (saving === "loading") return;
      setRemoved((now) => (now.includes(id) ? now.filter((r) => r !== id) : [...now, id]));
      resetSave();
    },
    [saving, resetSave],
  );

  const setName = useCallback(
    (value: string) => {
      if (saving === "loading") return;
      setPlaylistName(value);
      resetSave();
    },
    [saving, resetSave],
  );

  const [createOnce] = useState(() =>
    singleFlight((title: string, ids: string[]) => call<{ url: string }>("/api/playlists", { name: title, trackIds: ids })),
  );

  /** Saves the kept songs as a private playlist. Albums are added one at a time with `addAlbum`. */
  const save = useCallback(async () => {
    if (mode !== "songs" || saving === "loading" || saving === "ready" || discovering === "loading") return;
    const turn = ++latest.current.save;
    setSaving("loading");
    setError(null);
    try {
      const made = await createOnce(name, kept.map((r) => r.id));
      if (turn !== latest.current.save) return;
      setPlaylistUrl(made.url);
      setSaving("ready");
    } catch (cause) {
      if (turn !== latest.current.save) return;
      const problem = toError(cause);
      if (problem.error === "not_signed_in" || problem.error === "not_allowed") setUser(null);
      setError(problem);
      setSaving("error");
    }
  }, [saving, discovering, createOnce, name, mode, kept]);

  /** Adds one album to the library. Adding it again, or while it is on its way, does nothing. */
  const addAlbum = useCallback(
    async (id: string) => {
      const now = addedNow.current[id];
      if (now === "loading" || now === "ready") return;
      const turn = latest.current.pick;
      markAdded({ ...addedNow.current, [id]: "loading" });
      setError(null);
      let outcome: Progress = "ready";
      try {
        await call<{ saved: number }>("/api/library", { albumIds: [id] });
      } catch (cause) {
        if (turn !== latest.current.pick) return;
        const problem = toError(cause);
        if (problem.error === "not_signed_in" || problem.error === "not_allowed") setUser(null);
        setError(problem);
        outcome = "error";
      }
      if (turn === latest.current.pick) markAdded({ ...addedNow.current, [id]: outcome });
    },
    [markAdded],
  );

  /** Leaves for Spotify. The current pick and its results are restored on return. */
  const signIn = useCallback(() => {
    const now: Saved = { mode, picked, traits, filters, used, discovery, removed, name, added };
    sessionStorage.setItem(SAVED_KEY, JSON.stringify(now));
    window.location.assign("/api/auth/login");
  }, [mode, picked, traits, filters, used, discovery, removed, name, added]);

  const signOut = useCallback(async () => {
    try {
      await call("/api/auth/logout", {});
      setUser(null);
    } catch (cause) {
      setError(toError(cause));
    }
  }, []);

  useEffect(() => {
    const before = takeSaved();
    if (before?.picked) changeMode(before.mode);
    if (before?.picked && !before.traits) {
      void start(before.mode, before.picked);
    } else if (before?.picked) {
      setPicked(before.picked);
      setTraits(before.traits);
      setFilters(before.filters);
      setUsed(before.used);
      setDiscovery(before.discovery);
      setRemoved(before.removed);
      setPlaylistName(before.name);
      // Only finished adds are kept: one still on its way when leaving may not have happened.
      markAdded(Object.fromEntries(Object.entries(before.added ?? {}).filter(([, state]) => state === "ready")));
      setReading("ready");
      setDiscovering(before.discovery ? "ready" : "idle");
      if (!before.discovery && before.traits?.status !== "no_data") void find(before.mode, before.picked, before.filters);
    }
    // Sign-in problems come back in the address, for example ?signin=cancelled
    const address = new URL(window.location.href);
    const problem = address.searchParams.get("signin");
    if (problem) {
      setError(
        problem === "setup_missing"
          ? { error: "setup_missing", message: "Spotify sign-in isn't set up. Check the settings in .env." }
          : problem === "cancelled"
            ? { error: "not_signed_in", message: "You cancelled signing in to Spotify." }
            : { error: "not_signed_in", message: "Signing in to Spotify didn't finish. Please try again." },
      );
      address.searchParams.delete("signin");
      window.history.replaceState(null, "", address);
    }
    call<{ user: User | null }>("/api/me")
      .then((me) => setUser(me.user))
      .catch((cause) => setError(toError(cause)));
  }, [start, find, markAdded]);

  const outdated = discovery !== null && used !== null && !sameFilters(used, filters);

  return {
    mode, setMode,
    query, setQuery, search, searching, found,
    picked, pick, clear, traits, reading,
    filters, toggleSound, setEra, setReach,
    discover, retry, discovering, discovery, results, outdated,
    kept, toggleKept,
    name, setName, save, saving, playlistUrl,
    added, addAlbum,
    user, signIn, signOut,
    error,
  };
}
