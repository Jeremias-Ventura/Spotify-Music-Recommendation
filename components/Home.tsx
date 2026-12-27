"use client";

import { useEffect, useRef, useState } from "react";
import type { useDiscovery } from "@/hooks/useDiscovery";
import type { Song, TopSongs } from "@/lib/types";
import styles from "./Home.module.css";
import { Bones, Cover } from "./ui";

/** Covers shown above the search bar. Their colours also light the page. */
export const SHOWN = 4;
const FOUND = 7;

type Props = { d: ReturnType<typeof useDiscovery>; pick: (song: Song) => void; top: TopSongs | null; focus: boolean };

export function Home({ d, pick, top, focus }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [active, setActive] = useState(-1);
  const [closed, setClosed] = useState(false);

  useEffect(() => { if (focus) input.current?.focus({ preventScroll: true }); }, [focus]);
  useEffect(() => setActive(-1), [d.found]);

  const found = d.found.slice(0, FOUND);
  const typed = d.query.trim().length > 1;
  const nothing = d.searching === "ready" && found.length === 0;
  const open = typed && !closed && (found.length > 0 || nothing || d.searching === "loading");

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") { setClosed(true); setActive(-1); }
    if (!found.length) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setClosed(false);
      const step = e.key === "ArrowDown" ? 1 : -1;
      setActive((now) => (now < 0 && step < 0 ? found.length - 1 : (now + step + found.length) % found.length));
    }
  };

  return (
    <div className={`${styles.home} ${open ? styles.searching : ""}`}>
      {(!top || top.songs.length > 0) && (
        <section className={styles.top}>
          <div className={styles.heading}>
            <h2>{top?.source === "yours" ? "Your top songs" : "Start with one of these"}</h2>
            {top?.needsSignIn && <button type="button" onClick={d.signIn}>Use my top songs</button>}
          </div>
          <ul className={styles.covers}>
            {top
              ? top.songs.slice(0, SHOWN).map((song) => (
                <li key={song.id}>
                  <button type="button" onClick={() => pick(song)}>
                    <Cover src={song.cover} size="tile" />
                    <span className={styles.title}>{song.title}</span>
                    <span className={styles.artist}>{song.artist}</span>
                  </button>
                </li>
              ))
              : <Bones className={styles.bone} count={SHOWN} />}
          </ul>
        </section>
      )}

      <form
        role="search"
        className={styles.search}
        onSubmit={(e) => {
          e.preventDefault();
          if (open && found[active]) pick(found[active]);
          else { setClosed(false); void d.search(); }
        }}
      >
        <div className={styles.bar} onClick={() => input.current?.focus()}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/search.svg" alt="" width={17} height={17} />
          <input
            ref={input}
            role="combobox"
            aria-label="Search a song"
            aria-expanded={open && found.length > 0}
            aria-controls="found"
            aria-autocomplete="list"
            aria-activedescendant={open && active >= 0 ? `found-${active}` : undefined}
            autoComplete="off"
            spellCheck={false}
            enterKeyHint="search"
            maxLength={200}
            placeholder="Search a song"
            value={d.query}
            onChange={(e) => { setClosed(false); d.setQuery(e.target.value); }}
            onKeyDown={onKeyDown}
          />
          {top && top.songs.length > 0 && (
            <button
              type="button"
              className={styles.surprise}
              aria-label="Surprise me with a song"
              title="Surprise me"
              onClick={(e) => { e.stopPropagation(); pick(top.songs[Math.floor(Math.random() * top.songs.length)]); }}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/surprise.svg" alt="" width={30} height={30} />
            </button>
          )}
        </div>
        {open && (
          <div className={styles.panel}>
            {found.length > 0 ? (
              <ul id="found" role="listbox" aria-label="Songs found" aria-busy={d.searching === "loading"}>
                {found.map((song, i) => (
                  <li
                    key={song.id}
                    id={`found-${i}`}
                    role="option"
                    aria-selected={i === active}
                    className={i === active ? styles.active : undefined}
                    onMouseMove={() => setActive(i)}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => pick(song)}
                  >
                    <Cover src={song.cover} size="small" />
                    <span>
                      <span className={styles.foundTitle}>{song.title}</span>
                      <span className={styles.foundArtist}>Song • {song.artist}</span>
                    </span>
                  </li>
                ))}
              </ul>
            ) : <p role="status">{nothing ? "No songs found. Try adding the artist." : "Searching…"}</p>}
          </div>
        )}
      </form>
    </div>
  );
}
