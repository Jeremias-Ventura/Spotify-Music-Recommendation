"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { singleFlight } from "@/lib/single-flight";
import {
  emptyFilters,
  hasFilters,
  MAX_PLAYLIST_TRACKS,
  type ApiError,
  type Song,
  type SongDiscovery,
  type SongFilters,
  type SongMatch,
  type SongTraits,
  type User,
} from "@/lib/types";

/** idle: not started. loading: waiting. ready: has an answer. error: see `error`. */
type Progress = "idle" | "loading" | "ready" | "error";

/** Change this whenever what is saved changes shape, so older data is ignored. */
const SAVED_KEY = "song-discovery-6";
/** Searching while typing waits for a pause, and for enough letters to be useful. */
const PAUSE = 300;
const FEWEST_LETTERS = 2;
/** Leaves out guests, as in "Pudgy (with Lil Uzi Vert)". */
const playlistNameFor = (title: string) =>
  `Songs Like ${title.replace(/\s*[([](feat|ft|with)\b.*$/i, "") || title}`.slice(0, 100);

class RequestError extends Error {
  constructor(readonly detail: ApiError) {
    super(detail.message);
  }
}

async function call<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      signal,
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

/** One song's playlist, before or after it is created on Spotify. */
type Draft = { kept: SongMatch[]; name: string; playlistUrl: string | null };

type Saved = {
  picked: Song | null;
  discovery: SongDiscovery | null;
  kept: SongMatch[];
  songTraits: SongTraits | null;
  selection: SongFilters;
  name: string;
  /** Which song `kept` and `name` belong to, and the playlists of other songs. */
  draftOf?: string | null;
  drafts?: [string, Draft][];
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

/** Everything the page knows and can do: searching, the chosen song and its filters, the playlist, and signing in. */
export function useDiscovery() {
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Song[]>([]);
  const [searching, setSearching] = useState<Progress>("idle");

  const [picked, setPicked] = useState<Song | null>(null);
  const [reading, setReading] = useState<Progress>("idle");

  const [discovery, setDiscovery] = useState<SongDiscovery | null>(null);
  const [discovering, setDiscovering] = useState<Progress>("idle");
  const [kept, setKept] = useState<SongMatch[]>([]);
  const [songTraits, setSongTraits] = useState<SongTraits | null>(null);
  const [selection, setSelection] = useState<SongFilters>(emptyFilters);
  const pending = useRef<AbortController | null>(null);

  const [name, setPlaylistName] = useState("");
  const [saving, setSaving] = useState<Progress>("idle");
  const [playlistUrl, setPlaylistUrl] = useState<string | null>(null);

  const [user, setUser] = useState<User | null>(null);
  const [error, setError] = useState<ApiError | null>(null);

  // Only the newest request of each kind may change the screen.
  const latest = useRef({ search: 0, pick: 0, discover: 0, save: 0 });

  const results = useMemo(() => discovery?.results ?? [], [discovery]);

  /** A change to the list or its name means what was saved no longer matches. */
  const resetSave = useCallback(() => {
    latest.current.save++;
    setSaving("idle");
    setPlaylistUrl(null);
  }, []);

  const waiting = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const search = useCallback(async () => {
    clearTimeout(waiting.current);
    if (!query.trim()) return;
    const turn = ++latest.current.search;
    setSearching("loading");
    setError(null);
    try {
      const reply = await call<{ songs: Song[] }>(`/api/songs?q=${encodeURIComponent(query.trim())}`);
      if (turn !== latest.current.search) return;
      setFound(reply.songs);
      setSearching("ready");
    } catch (cause) {
      if (turn !== latest.current.search) return;
      setError(toError(cause));
      setSearching("error");
    }
  }, [query]);

  // Searches while someone types. Pressing Enter searches at once and cancels the wait.
  const text = query.trim();
  const newest = useRef(search);
  newest.current = search;
  useEffect(() => {
    if (text.length < FEWEST_LETTERS) {
      latest.current.search++;
      setFound([]);
      setSearching("idle");
      return;
    }
    waiting.current = setTimeout(() => void newest.current(), PAUSE);
    return () => clearTimeout(waiting.current);
  }, [text]);

  const clear = useCallback(() => {
    latest.current.pick++;
    latest.current.discover++;
    setPicked(null);
    setReading("idle");
    setDiscovery(null);
    setDiscovering("idle");
    pending.current?.abort();
    setSongTraits(null);
    setSelection(emptyFilters());
    setError(null);
  }, []);

  const find = useCallback(async (songId: string, filters: SongFilters, retryPool = false) => {
    const turn = ++latest.current.discover;
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    setError(null);
    setDiscovery(null);
    if (!hasFilters(filters)) {
      setDiscovering("idle");
      return;
    }
    setDiscovering("loading");
    try {
      const answer = await call<SongDiscovery>("/api/discover", { songId, filters, ...(retryPool && { retryPool }) }, controller.signal);
      if (turn !== latest.current.discover) return;
      setDiscovery(answer);
      setDiscovering("ready");
    } catch (cause) {
      if (turn !== latest.current.discover) return;
      setError(toError(cause));
      setDiscovering("error");
    }
  }, []);

  // Every song has its own playlist. The one on screen lives in state, and the others wait here.
  const drafts = useRef(new Map<string, Draft>());
  const draftOf = useRef<string | null>(null);
  const draft = useRef<Draft>({ kept, name, playlistUrl });
  draft.current = { kept, name, playlistUrl };

  const openDraft = useCallback((song: Song) => {
    if (draftOf.current === song.id) return;
    if (draftOf.current) drafts.current.set(draftOf.current, draft.current);
    draftOf.current = song.id;
    const own = drafts.current.get(song.id) ?? { kept: [], name: playlistNameFor(song.title), playlistUrl: null };
    resetSave();
    setKept(own.kept);
    setPlaylistName(own.name);
    setPlaylistUrl(own.playlistUrl);
    if (own.playlistUrl) setSaving("ready");
  }, [resetSave]);

  const pick = useCallback(async (song: Song) => {
    clear();
    const turn = ++latest.current.pick;
    setPicked(song);
    setQuery("");
    openDraft(song);
    setReading("loading");
    try {
      const answer = await call<SongTraits>(`/api/songs/${encodeURIComponent(song.id)}/traits`);
      if (turn !== latest.current.pick) return;
      setSongTraits(answer);
      setSelection(answer.suggested);
      setReading("ready");
      if (hasFilters(answer.suggested)) await find(song.id, answer.suggested);
    } catch (cause) {
      if (turn !== latest.current.pick) return;
      setError(toError(cause));
      setReading("error");
    }
  }, [clear, find, openDraft]);

  const updateSelection = useCallback(async (next: SongFilters) => {
    if (!picked) return;
    setSelection(next);
    await find(picked.id, next);
  }, [picked, find]);

  const retry = useCallback(async () => {
    if (!picked) return;
    if (songTraits) return find(picked.id, selection, true);
    await pick(picked);
  }, [picked, find, pick, songTraits, selection]);

  const toggleKept = useCallback((item: SongMatch) => {
    if (saving === "loading") return;
    setKept(now => {
      const matches = (s: SongMatch) => s.recordingKey === item.recordingKey || s.id === item.id;
      if (now.some(matches)) return now.filter(s => !matches(s));
      return now.length < MAX_PLAYLIST_TRACKS ? [...now, item] : now;
    });
    resetSave();
  }, [saving, resetSave]);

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

  /** Saves the kept songs as a private playlist. */
  const save = useCallback(async () => {
    if (!kept.length || !name.trim() || saving === "loading" || saving === "ready" || discovering === "loading") return;
    const turn = ++latest.current.save;
    const owner = draftOf.current;
    setSaving("loading");
    setError(null);
    try {
      const made = await createOnce(name, kept.map((r) => r.id));
      if (turn !== latest.current.save) {
        // They moved to another song meanwhile. Note it was created, unless its songs or name changed since.
        const own = owner === draftOf.current ? draft.current : owner && drafts.current.get(owner);
        if (!own || own.kept !== kept || own.name !== name) return;
        if (owner !== draftOf.current) return void drafts.current.set(owner!, { ...own, playlistUrl: made.url });
      }
      setPlaylistUrl(made.url);
      setSaving("ready");
    } catch (cause) {
      if (turn !== latest.current.save) return;
      const problem = toError(cause);
      if (problem.error === "not_signed_in" || problem.error === "not_allowed") setUser(null);
      setError(problem);
      setSaving("error");
    }
  }, [saving, discovering, createOnce, name, kept]);

  /** Leaves for Spotify. The current pick and its results are restored on return. */
  const signIn = useCallback(() => {
    const now: Saved = { picked, discovery, kept, songTraits, selection, name, draftOf: draftOf.current, drafts: [...drafts.current] };
    sessionStorage.setItem(SAVED_KEY, JSON.stringify(now));
    window.location.assign("/api/auth/login");
  }, [picked, discovery, kept, songTraits, selection, name]);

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
    if (before) {
      setKept(before.kept ?? []);
      setPlaylistName(before.name);
      draftOf.current = before.draftOf ?? before.picked?.id ?? null;
      drafts.current = new Map(before.drafts);
      if (before.picked && !before.songTraits) {
        void pick(before.picked);
      } else if (before.picked) {
        setPicked(before.picked);
        setSongTraits(before.songTraits);
        setSelection(before.selection ?? emptyFilters());
        setDiscovery(before.discovery);
        setReading("ready");
        setDiscovering(before.discovery ? "ready" : "idle");
        if (!before.discovery && hasFilters(before.selection)) void find(before.picked.id, before.selection);
      }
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
  }, [pick, find]);

  return {
    query, setQuery, search, searching, found,
    picked, pick, clear, reading,
    selection, updateSelection, songTraits,
    retry, discovering, discovery, results,
    kept, toggleKept,
    name, setName, save, saving, playlistUrl,
    user, signIn, signOut,
    error,
  };
}
