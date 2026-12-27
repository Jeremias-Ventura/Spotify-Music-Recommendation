"use client";

import { useEffect, useRef, useState } from "react";
import { useDiscovery } from "@/hooks/useDiscovery";
import { usePreview } from "@/hooks/usePreview";
import { useScene } from "@/hooks/useScene";
import { useTopSongs } from "@/hooks/useTopSongs";
import type { Song, User } from "@/lib/types";
import { AlbumBackground } from "./AlbumBackground";
import styles from "./Discoverify.module.css";
import { Home, SHOWN } from "./Home";
import { isOnSpotify, PreviewPlayer } from "./PreviewPlayer";
import { Results } from "./Results";
import { Pill } from "./ui";

/** The whole page: home until a song is chosen, then what matches it. */
export function Discoverify({ samples = false }: { samples?: boolean }) {
  const d = useDiscovery();
  const preview = usePreview();
  const { top, reload } = useTopSongs();
  const scene = useScene(d.picked, top?.songs.slice(0, SHOWN) ?? []);
  /** Whether someone has been to a song, so coming home can put them back in the search box. */
  const visited = useRef(false);

  useEffect(() => {
    if (!d.picked) return;
    visited.current = true;
    window.scrollTo({ top: 0, behavior: "instant" });
  }, [d.picked]);

  /** Finding matches can take a while, so the chosen song plays meanwhile. */
  const pick = (song: Song) => {
    if (isOnSpotify(song.id)) void preview.play(song.id);
    void d.pick(song);
  };
  const leave = () => {
    if (preview.id === d.picked?.id) preview.close();
    d.clear();
  };

  const failed = d.reading === "error" || d.discovering === "error";

  return (
    <>
      <AlbumBackground scene={scene} />
      <header className={styles.header}>
        <h1>
          <button type="button" className={styles.logo} onClick={leave} aria-label="Discoverify, go to the start">
            discoverify
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo-mark.svg" alt="" width={29.65} height={26.87} />
          </button>
        </h1>
        {d.user
          ? <Profile user={d.user} signOut={async () => { await d.signOut(); await reload(); }} />
          : <Pill onClick={d.signIn}>Sign in to Spotify</Pill>}
      </header>

      <main className={styles.main}>
        {samples && <p className={styles.note}>Sample data. Try “Good match”. Playlists aren’t really saved.</p>}
        {d.error && (
          <div className={styles.note} role="alert">
            <span>{d.error.message}</span>
            {failed && <Pill onClick={d.retry}>Try again</Pill>}
          </div>
        )}
        {d.picked
          ? <Results key={d.picked.id} d={d} preview={preview} samples={samples} leave={leave} />
          : <Home d={d} pick={pick} top={top} focus={visited.current} />}
      </main>

      <footer className={`${styles.footer} ${preview.id ? styles.raised : ""}`}>
        Song details from <a href="https://open.spotify.com">Spotify</a>. Recommendations from{" "}
        <a href="https://listenbrainz.org">ListenBrainz</a>, <a href="https://musicbrainz.org">MusicBrainz</a>,{" "}
        <a href="https://reccobeats.com">ReccoBeats</a> and <a href="https://lrclib.net">LRCLIB</a>.
      </footer>
      <PreviewPlayer preview={preview} />
    </>
  );
}

function Profile({ user, signOut }: { user: User; signOut: () => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  // Listens on the whole page, because Safari doesn't focus a button when it is clicked.
  useEffect(() => {
    if (!open) return;
    const leave = (e: Event) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const escape = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); button.current?.focus(); } };
    document.addEventListener("pointerdown", leave);
    document.addEventListener("focusin", leave);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", leave);
      document.removeEventListener("focusin", leave);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  return (
    <div ref={box} className={styles.profile}>
      <button ref={button} type="button" className={styles.avatar} aria-expanded={open} aria-label={`Account: ${user.name}`} onClick={() => setOpen(!open)}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {user.picture ? <img src={user.picture} alt="" /> : user.name.slice(0, 1).toUpperCase()}
      </button>
      {open && (
        <div className={styles.menu}>
          <p>{user.name}</p>
          <Pill onClick={signOut}>Disconnect Spotify</Pill>
        </div>
      )}
    </div>
  );
}
