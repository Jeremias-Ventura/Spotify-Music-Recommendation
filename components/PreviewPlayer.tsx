"use client";

import type { Preview } from "@/hooks/usePreview";
import styles from "./PreviewPlayer.module.css";

/** Sample songs aren't on Spotify, so they can't be played. */
export const isOnSpotify = (id: string) => /^[A-Za-z0-9]{22}$/.test(id);

/** Plays or pauses one song in the shared player. */
export function PreviewButton({ song, preview }: { song: { id: string; title: string }; preview: Preview }) {
  if (!isOnSpotify(song.id)) return null;
  const state = preview.id === song.id ? preview.state : "idle";
  const on = state === "playing" || state === "loading";
  return (
    <button
      type="button"
      className={`${styles.button} ${state === "loading" ? styles.loading : ""}`}
      aria-label={`${on ? "Pause" : "Play a preview of"} ${song.title}`}
      title={on ? "Pause" : "Play a preview"}
      onClick={() => void preview.toggle(song.id)}
    >
      <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
        {on ? <path d="M4 2.5h2.8v11H4zM9.2 2.5H12v11H9.2z" /> : <path d="M4.5 2.3v11.4L13.5 8z" />}
      </svg>
    </button>
  );
}

/** Spotify's player, in the corner while a song is chosen. It is shown exactly as Spotify makes it. */
export function PreviewPlayer({ preview }: { preview: Preview }) {
  const failed = preview.state === "failed";
  return (
    <section className={styles.player} hidden={!preview.id} aria-label="Song preview">
      <button type="button" className={styles.close} onClick={preview.close}>Close player</button>
      {failed && (
        <p role="alert" className={styles.failed}>
          Spotify’s player didn’t load. An ad blocker can cause this.{" "}
          <a href={`https://open.spotify.com/track/${preview.id}`} target="_blank" rel="noreferrer">Listen on Spotify</a>
        </p>
      )}
      <div ref={preview.host} className={styles.host} hidden={failed} />
    </section>
  );
}
