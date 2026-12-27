"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { loadPlayerApi, type Controller } from "@/lib/services/spotify-player";

/** paused also covers a song that hasn't started, for example because Spotify has no preview of it. */
type PreviewState = "idle" | "loading" | "playing" | "paused" | "failed";

/** The player's compact size, from Spotify's guidelines. */
const HEIGHT = 152;
const PATIENCE = 8_000;
const uriOf = (id: string) => `spotify:track:${id}`;

/** One Spotify player for the whole page. Nothing is loaded from Spotify until a song is chosen or played. */
export function usePreview() {
  const [now, setNow] = useState<{ id: string | null; state: PreviewState }>({ id: null, state: "idle" });
  const current = useRef(now);
  const show = useCallback((id: string | null, state: PreviewState) => {
    current.current = { id, state };
    setNow(current.current);
  }, []);

  const element = useRef<HTMLElement | null>(null);
  const controller = useRef<Controller | null>(null);
  /** Goes up each time a player is asked for or closed, so late ones can be told apart. */
  const turn = useRef(0);
  const opening = useRef(false);
  const ended = useRef(false);
  /** Whether the song started by itself. It then leaves quietly when it ends or can't play. */
  const unasked = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const wait = useCallback((id: string) => {
    show(id, "loading");
    ended.current = false;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      if (current.current.id === id && current.current.state === "loading") show(id, "paused");
    }, PATIENCE);
  }, [show]);

  const close = useCallback(() => {
    turn.current++;
    opening.current = false;
    clearTimeout(timer.current);
    controller.current?.destroy();
    controller.current = null;
    show(null, "idle");
  }, [show]);

  const open = useCallback(async (first: string) => {
    const mine = ++turn.current;
    opening.current = true;
    try {
      const api = await loadPlayerApi();
      if (mine !== turn.current || !element.current) return;
      // Spotify swaps this element for its own, so React must not own it.
      const place = document.createElement("div");
      element.current.replaceChildren(place);
      api.createController(place, { uri: uriOf(first), width: "100%", height: HEIGHT }, (made) => {
        if (mine !== turn.current) return made.destroy();
        controller.current = made;
        opening.current = false;
        made.addListener("playback_update", ({ data }) => {
          const { id } = current.current;
          if (!id || data.playingURI !== uriOf(id)) return;
          // A finished preview reaches its full length, but Spotify doesn't call it paused.
          ended.current = data.duration > 0 && data.position >= data.duration - (data.isPaused ? 500 : 0);
          // Spotify ends with an advert, which is a lot for a song nobody pressed play on.
          if (ended.current && unasked.current) return close();
          const state = data.isPaused || ended.current ? "paused" : data.isBuffering ? "loading" : "playing";
          if (state !== current.current.state) show(id, state);
        });
        const wanted = current.current.id ?? first;
        if (wanted !== first) made.loadEntity(uriOf(wanted));
        made.play();
      });
    } catch {
      if (mine !== turn.current) return;
      opening.current = false;
      if (unasked.current) show(null, "idle");
      else if (current.current.id) show(current.current.id, "failed");
    }
  }, [show, close]);

  /** Plays a song, or pauses it if it is already playing. */
  const toggle = useCallback(async (id: string) => {
    unasked.current = false;
    const player = controller.current;
    const same = current.current.id === id;
    if (player && same) {
      if (current.current.state === "playing") return player.pause();
      if (current.current.state === "loading") return;
      if (ended.current) player.restart();
      else player.resume();
      return;
    }
    if (same && opening.current) return;
    wait(id);
    if (player) {
      player.loadEntity(uriOf(id));
      player.play();
    } else if (!opening.current) {
      await open(id);
    }
  }, [open, wait]);

  /** Plays a song that was chosen rather than played. One that is already playing carries on. */
  const play = useCallback(async (id: string) => {
    const { id: now, state } = current.current;
    if (now === id && (state === "playing" || state === "loading")) return;
    const playing = toggle(id);
    unasked.current = true;
    await playing;
  }, [toggle]);

  useEffect(() => () => clearTimeout(timer.current), []);
  const host = useCallback((node: HTMLElement | null) => { element.current = node; }, []);

  return { ...now, toggle, play, close, host };
}
export type Preview = ReturnType<typeof usePreview>;
