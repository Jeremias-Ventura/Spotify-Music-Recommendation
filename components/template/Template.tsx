"use client";

import { useDiscovery, type Item, type Mode, type Progress } from "@/hooks/useDiscovery";
import { MAX_SOUNDS, type Era, type Reach } from "@/lib/types";

/** A plain page for testing the API. The real interface replaces this file. */

const list = new Intl.ListFormat("en", { type: "conjunction", style: "long" });

const ERAS: [Era, string][] = [["any", "Any era"], ["same", "Same era"], ["older", "Older"], ["newer", "Newer"]];
const REACHES: [Reach, string][] = [["any", "Any"], ["known", "Well known"], ["deeper", "Deeper cuts"]];

const MODES: [Mode, string][] = [["songs", "Songs"], ["albums", "Albums"]];
const WORDS = {
  songs: { one: "song", a: "a song", field: "Song", placeholder: "Song and artist" },
  albums: { one: "album", a: "an album", field: "Album", placeholder: "Album and artist" },
};

const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

/** The line under a title. Songs say which album they are on, and albums how many songs they have. */
const about = (item: Item) =>
  [item.artist, "album" in item ? item.album : null, item.year, "songCount" in item ? count(item.songCount, "song") : null]
    .filter(Boolean)
    .join(" · ");

function Cover({ item }: { item: Item }) {
  if (!item.cover) return null;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={item.cover} alt="" />;
}

export function Template() {
  const d = useDiscovery();
  const word = WORDS[d.mode];
  const failed = d.reading === "error" || d.discovering === "error";
  const noData = d.traits?.status === "no_data" || d.discovery?.status === "no_data";

  return (
    <main>
      <header>
        <h1>Song discovery (template)</h1>
        {d.user ? (
          <div className="row">
            <span>{d.user.name}</span>
            <button onClick={d.signOut}>Disconnect Spotify</button>
          </div>
        ) : (
          <button onClick={d.signIn}>Sign in to Spotify</button>
        )}
      </header>

      {d.error && <p className="note" role="alert">{d.error.message} <span className="muted">({d.error.error})</span> {failed && <button onClick={d.retry}>Try again</button>}</p>}

      <nav className="row" aria-label="What to discover">
        {MODES.map(([value, label]) => (
          <button key={value} aria-pressed={d.mode === value} onClick={() => d.setMode(value)}>{label}</button>
        ))}
      </nav>

      {!d.picked && (
        <section>
          <h2>1. Pick {word.a}</h2>
          <form className="row" onSubmit={(e) => { e.preventDefault(); d.search(); }}>
            <input aria-label={word.field} placeholder={word.placeholder} value={d.query} onChange={(e) => d.setQuery(e.target.value)} />
            <button>Search</button>
          </form>
          {d.searching === "loading" && <p role="status">Searching…</p>}
          {d.searching === "ready" && d.found.length === 0 && <p role="status">No {word.one}s found. Try adding the artist.</p>}
          <ul>
            {d.found.map((item) => (
              <li key={item.id} className="song">
                <Cover item={item} />
                <div>
                  <p>{item.title}</p>
                  <p className="muted">{about(item)}</p>
                </div>
                <button onClick={() => d.pick(item)} aria-label={`Use ${item.title} by ${item.artist}`}>Use this</button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {d.picked && (
        <section>
          <h2>2. Your {word.one}</h2>
          <div className="song">
            <Cover item={d.picked} />
            <div>
              <p><a href={d.picked.spotifyUrl}>{d.picked.title}</a></p>
              <p className="muted">{[d.picked.artist, d.traits?.year].filter(Boolean).join(" · ")}</p>
            </div>
            <button onClick={d.clear}>Change {word.one}</button>
          </div>

          {d.reading === "loading" && <p role="status">Working out what this {word.one} sounds like…</p>}
          {noData && <p className="note" role="status">We don’t know enough about this {word.one} to recommend from it. Try another.</p>}

          {d.traits && !noData && (
            <>
              <p>
                {d.traits.suggested.length > 0
                  ? <>We think it sounds like <strong>{list.format(d.traits.suggested)}</strong>.</>
                  : d.traits.sounds.length > 0
                    ? "We’re not sure how to describe this one, so these come from similar listeners and artists."
                    : "We’re not sure how to describe this one, so here’s what we could find."}
              </p>
              <details>
                <summary>Want something different?</summary>
                {d.traits.sounds.length > 0 && (
                  <fieldset>
                    <legend>Sound (up to {MAX_SOUNDS})</legend>
                    {d.traits.sounds.map(({ name, like }) => {
                      const on = d.filters.sounds.includes(name);
                      return (
                        <button key={name} aria-pressed={on} disabled={!on && d.filters.sounds.length >= MAX_SOUNDS} onClick={() => d.toggleSound(name)}>
                          {name}
                          {like.length > 0 && <small> like {list.format(like)}</small>}
                        </button>
                      );
                    })}
                  </fieldset>
                )}
                <fieldset>
                  <legend>Era</legend>
                  {ERAS.map(([value, label]) => (
                    <button key={value} aria-pressed={d.filters.era === value} disabled={value !== "any" && !d.traits?.year} onClick={() => d.setEra(value)}>{label}</button>
                  ))}
                </fieldset>
                <fieldset>
                  <legend>How known</legend>
                  {REACHES.map(([value, label]) => (
                    <button key={value} aria-pressed={d.filters.reach === value} onClick={() => d.setReach(value)}>{label}</button>
                  ))}
                </fieldset>
                <button onClick={d.discover} disabled={!d.outdated || d.discovering === "loading" || d.saving === "loading"}>Update {word.one}s</button>
              </details>
            </>
          )}
        </section>
      )}

      {d.discovering === "loading" && <p role="status">Finding {word.one}s like this…</p>}

      {d.results.length > 0 && (
        <section aria-busy={d.discovering === "loading"}>
          <h2>3. {d.mode === "songs" ? "Keep what you like" : "Add what you like to your library"}</h2>
          {d.mode === "albums" && !d.user && <p className="note">Adding an album takes you to Spotify to sign in first.</p>}
          {d.outdated && d.discovering !== "loading" && <p className="note">You changed what you want. Update the {word.one}s to see the difference.</p>}
          {d.discovery?.status === "limited" && <p className="note">{d.results.some((r) => r.match === "strong") ? "Only a few strong matches, so some of these are close instead." : "There isn’t enough data for strong matches, so these are close instead."}</p>}
          <ul>
            {d.results.map((item) => {
              const on = d.kept.some((k) => k.id === item.id);
              return (
                <li key={item.id} className={on ? "song" : "song removed"}>
                  <Cover item={item} />
                  <div>
                    <p><a href={item.spotifyUrl}>{item.title}</a></p>
                    <p className="muted">{about(item)}</p>
                    <p className="muted"><strong>{item.match}</strong>{item.reasons.length > 0 && `: ${item.reasons.join(", ")}`}</p>
                  </div>
                  {d.mode === "songs" ? (
                    <button disabled={d.saving === "loading"} onClick={() => d.toggleKept(item.id)} aria-label={`${on ? "Remove" : "Keep"} ${item.title}`}>{on ? "Remove" : "Keep"}</button>
                  ) : (
                    <AddButton title={item.title} state={d.added[item.id] ?? "idle"} onAdd={() => (d.user ? d.addAlbum(item.id) : d.signIn())} />
                  )}
                </li>
              );
            })}
          </ul>

          {d.mode === "songs" && (<>
          <h2>4. Save {count(d.kept.length, word.one)}</h2>
          <div className="row">
            <input aria-label="Playlist name" maxLength={100} disabled={d.saving === "loading"} value={d.name} onChange={(e) => d.setName(e.target.value)} />
            {d.playlistUrl ? (
              <a href={d.playlistUrl}>Open in Spotify</a>
            ) : d.user ? (
              <button onClick={d.save} disabled={d.saving === "loading" || d.discovering === "loading" || d.kept.length === 0 || !d.name.trim()}>
                {d.saving === "loading" ? "Saving…" : "Save as private playlist"}
              </button>
            ) : (
              <button onClick={d.signIn}>Sign in to Spotify to save</button>
            )}
          </div>
          </>)}
        </section>
      )}

      <p className="muted">
        Song details from <a href="https://open.spotify.com">Spotify</a>. Recommendations from{" "}
        <a href="https://listenbrainz.org">ListenBrainz</a> and <a href="https://musicbrainz.org">MusicBrainz</a>.
      </p>
    </main>
  );
}

/** One album's button: Add, then Adding…, then Added. After a failure it offers to try again. */
function AddButton({ title, state, onAdd }: { title: string; state: Progress; onAdd: () => void }) {
  const label = { idle: "Add", loading: "Adding…", ready: "Added", error: "Try again" }[state];
  return (
    <button onClick={onAdd} disabled={state === "loading" || state === "ready"} aria-label={`${label} ${title}`}>
      {label}
    </button>
  );
}
