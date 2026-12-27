"use client";

import { useEffect, useRef, useState } from "react";
import type { useDiscovery } from "@/hooks/useDiscovery";
import type { Preview } from "@/hooks/usePreview";
import { categories, emptyFilters, hasFilters, MAX_PLAYLIST_TRACKS, type Category, type SongFilters, type SongMatch, type SongTraits } from "@/lib/types";
import { PreviewButton } from "./PreviewPlayer";
import styles from "./Results.module.css";
import { Bones, Cover, Pill, pillClass } from "./ui";

const NAMES: Record<Category, string> = { genre: "Genre", vibe: "Vibe", energy: "Energy", sound: "Sound" };
/** How many options each area shows before "Show more". */
const SHOWN = 7;

type Props = { d: ReturnType<typeof useDiscovery>; preview: Preview; samples: boolean };

/** A chosen song: its filters, the songs that match them, and the playlist being made. */
export function Results({ d, preview, samples, leave }: Props & { leave: () => void }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);

  const song = d.picked!;
  const matches = d.results;
  const loading = d.reading === "loading" || d.discovering === "loading";
  // Filters usually answer in a blink, so the last songs stay until the new ones arrive.
  const [last, setLast] = useState(matches);
  if (matches.length > 0 && matches !== last) setLast(matches);
  const songs = loading && matches.length === 0 && hasFilters(d.selection) ? last : matches;

  const noData = d.songTraits?.status === "no_data";
  const chosen = hasFilters(d.selection);

  return (
    <div className={styles.results}>
      <section className={styles.song} aria-labelledby="your-song">
        <h2 id="your-song" ref={heading} tabIndex={-1}>Your Song</h2>
        <div className={styles.seed}>
          <Cover src={song.cover} size="large" />
          <div className={styles.text}>
            <p className={styles.seedTitle}><a href={song.spotifyUrl} target="_blank" rel="noreferrer">{song.title}</a></p>
            <p className={styles.seedArtist}>{song.artist}</p>
          </div>
          <Pill look="solid" onClick={leave}>Change Song</Pill>
        </div>

        {d.reading === "loading" && (
          <div>
            <p className={styles.hint} role="status">Working out what this song sounds like. The first time can take up to 30 seconds.</p>
            {categories.map((c) => (
              <div key={c} className={styles.area}>
                <h3>{NAMES[c]}</h3>
                <div className={styles.chips}><Bones className={styles.chipBone} count={4} /></div>
              </div>
            ))}
          </div>
        )}
        {noData && (
          <div className={styles.empty} role="status">
            <p>We don’t know enough about this one yet.</p>
            <p>The music services we use have nothing on it, so we’d only be guessing. Try a different song.</p>
          </div>
        )}
        {d.songTraits && !noData && <Filters traits={d.songTraits} selection={d.selection} update={d.updateSelection} />}
      </section>

      {!noData && (
        <section className={styles.matches} aria-labelledby="recommendations" aria-busy={loading}>
          <div className={styles.matchesHeading}>
            <h2 id="recommendations">Recommendations</h2>
            {d.kept.length > 0 && <a className={pillClass("quiet")} href="#playlist">Playlist ({d.kept.length})</a>}
          </div>
          {d.discovery?.status === "limited" && !loading && (
            <div className={styles.limited}>
              <span>Some music services didn’t answer, so there may be more.</span>
              <Pill onClick={d.retry}>Try again</Pill>
            </div>
          )}
          {songs.length > 0 ? (
            <ul className={loading ? styles.updating : undefined}>
              {songs.map((match) => {
                const on = d.kept.some((k) => k.id === match.id || k.recordingKey === match.recordingKey);
                return (
                  <Row key={match.id} song={match} className={on ? styles.added : ""} detail={[match.artist, ...match.reasons]}>
                    <PreviewButton song={match} preview={preview} />
                    <Pill
                      look={on ? "solid" : "quiet"}
                      disabled={d.saving === "loading" || (!on && d.kept.length >= MAX_PLAYLIST_TRACKS)}
                      onClick={() => d.toggleKept(match)}
                      aria-label={`${on ? "Remove" : "Add"} ${match.title}`}
                    >
                      {on ? "Remove" : "+ Add"}
                    </Pill>
                  </Row>
                );
              })}
            </ul>
          ) : loading ? (
            <div className={styles.rows}><Bones className={styles.rowBone} count={8} /></div>
          ) : d.reading === "ready" && d.discovering !== "error" ? (
            <div className={styles.empty} role="status">
              <p>{chosen ? "Nothing matches all of that." : "Choose what you like about it."}</p>
              <p>{chosen ? "Try a different mix of filters." : "Pick any filter and songs that share it will show up here."}</p>
            </div>
          ) : null}
        </section>
      )}

      {!noData && <Playlist d={d} preview={preview} samples={samples} />}
    </div>
  );
}

function Filters({ traits, selection, update }: { traits: SongTraits; selection: SongFilters; update: (next: SongFilters) => void }) {
  const [expanded, setExpanded] = useState<Partial<Record<Category, boolean>>>({});
  const unmeasured = categories.some((c) => traits.options[c].some((o) => o.match === undefined));
  const toggle = (c: Category, id: string) => {
    const chosen = selection[c];
    update({ ...selection, [c]: chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id] });
  };
  return (
    <>
      <p className={styles.legend}>The percentages show how well each one describes this song. Genres are estimates from tags and similar artists.{unmeasured && " No number means it hasn’t been measured."}</p>
      {categories.map((c) => {
        const options = traits.options[c];
        if (!options.length) return null;
        const more = options.length > SHOWN;
        return (
          <fieldset key={c} className={styles.area}>
            <legend>{NAMES[c]}</legend>
            <div className={styles.chips}>
              {options.map((option, i) => {
                const on = selection[c].includes(option.id);
                if (i >= SHOWN && !expanded[c] && !on) return null;
                return (
                  <button key={option.id} type="button" className={styles.chip} aria-pressed={on} onClick={() => toggle(c, option.id)}>
                    <span className={styles.chipLabel}>
                      {option.label}
                      {option.match !== undefined && <b>{option.match}%<span className="sr-only"> match</span></b>}
                    </span>
                  </button>
                );
              })}
              {more && (
                <button type="button" className={styles.more} aria-expanded={!!expanded[c]} onClick={() => setExpanded({ ...expanded, [c]: !expanded[c] })}>
                  {expanded[c] ? "Show less" : "Show more"}<span className="sr-only"> {NAMES[c]} options</span>
                </button>
              )}
            </div>
          </fieldset>
        );
      })}
      {hasFilters(selection)
        ? <button type="button" className={styles.clear} onClick={() => update(emptyFilters())}>Clear filters</button>
        : hasFilters(traits.suggested) && <button type="button" className={styles.clear} onClick={() => update(traits.suggested)}>Use our picks</button>}
    </>
  );
}

function Row({ song, detail, className = "", children }: { song: SongMatch; detail: string[]; className?: string; children: React.ReactNode }) {
  const line = detail.join(" · ");
  return (
    <li className={`${styles.row} ${className}`}>
      <Cover src={song.cover} size="row" />
      <div className={styles.text}>
        <p className={styles.rowTitle}><a href={song.spotifyUrl} target="_blank" rel="noreferrer">{song.title}</a></p>
        <p className={styles.rowDetail} title={line}>{line}</p>
      </div>
      {children}
    </li>
  );
}

function Playlist({ d, preview, samples }: Props) {
  const saving = d.saving === "loading";
  const full = d.kept.length >= MAX_PLAYLIST_TRACKS;
  const count = `${d.kept.length} ${d.kept.length === 1 ? "song" : "songs"}`;
  return (
    <section id="playlist" className={styles.playlist} aria-labelledby="your-playlist">
      <h2 id="your-playlist">Your Playlist</h2>
      <div className={styles.seed}>
        <Cover src={d.picked!.cover} size="large" />
        <div className={styles.text}>
          <input className={styles.name} aria-label="Playlist name" title="Rename" maxLength={100} disabled={saving} value={d.name} placeholder="Name your playlist" onChange={(e) => d.setName(e.target.value)} />
          <p className={styles.seedArtist}>Private{d.user && ` • ${d.user.name}`}{d.kept.length > 0 && ` • ${count}`}</p>
        </div>
        {d.playlistUrl ? (
          samples
            ? <span role="status" className={styles.hint}>Created (sample)</span>
            : <a className={pillClass("solid")} href={d.playlistUrl} target="_blank" rel="noreferrer">Open in Spotify</a>
        ) : d.user ? (
          <Pill look="solid" onClick={d.save} disabled={saving || d.discovering === "loading" || d.kept.length === 0 || !d.name.trim()}>
            {saving ? "Creating…" : "Create"}
          </Pill>
        ) : (
          <Pill look="solid" onClick={d.signIn} disabled={d.kept.length === 0}>Sign in to create</Pill>
        )}
      </div>
      {full && <p className={styles.hint} role="status">Your playlist is full at {MAX_PLAYLIST_TRACKS} songs. Remove one to add another.</p>}
      {d.kept.length > 0 ? (
        <ul>
          {d.kept.map((song) => (
            <Row key={song.recordingKey} song={song} detail={[song.artist, ...song.reasons]}>
              <PreviewButton song={song} preview={preview} />
              <Pill disabled={saving} onClick={() => d.toggleKept(song)} aria-label={`Remove ${song.title} from the playlist`}>Remove</Pill>
            </Row>
          ))}
        </ul>
      ) : <p className={styles.hint}>Songs you add will show up here.</p>}
    </section>
  );
}
