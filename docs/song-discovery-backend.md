# Song discovery: backend design

Status: approved (2026-12-13)

## Why

Spotify recommends passively. This project is for **intentional** discovery: you
pick a song, get more like it, and say what you want more of. It is a portfolio
piece that people clone and run themselves, not a hosted product or a Spotify
replacement.

## Version 1

Enter a song → get up to 20 songs, each with a reason, using a suggested sound →
refine the sound, era or reach if you want to → save the ones you keep to a new Spotify playlist.

**Albums** came next and work the same way: see "How albums work".

**Not in version 1:** tempo, energy, vocals, lyrics,
moods, hosting, a database.

**It has failed if** it shows recommendations for the wrong song, or hides weak
matches behind confident ones.

## Approaches considered

| Source | Trade-off | Decision |
|---|---|---|
| ListenBrainz | Free, no key needed in testing. The similar-songs service is experimental. | **Chosen** |
| Last.fm | Similar songs and tags, but its terms require a paid Pro account ($4.99/month) for everyone running the project. | Rejected on cost |
| Spotify only | One service, but no similarity data on the free tier. | Rejected: not real discovery |

## The filters

| Filter | Options | Based on |
|---|---|---|
| Sound | Up to 3 of 8 choices. Up to 2 are suggested and start out chosen | Spotify's genres for the artist, MusicBrainz tags, and the sounds of similar artists |
| Era | Any, same (within 2 years), older, newer | Release year |
| Reach | Any, well known, deeper cuts | Listener counts, relative to the other matches |

People found it hard to say which sound fits a song before hearing any results, so the
app suggests one and shows songs first. It suggests a sound only when Spotify or
MusicBrainz lists it for the song or its artist, because what similar artists play isn't
proof. Otherwise nothing is chosen and the app says it isn't sure. Broad words such as
"pop" and "latin" count for less. Each choice names up to two artists, to help tell
sounds apart.

Only genre tags are shown. Duplicates are merged ("corridos tumbados" and "corrido tumbado"), and tags about
places or the artist's identity are dropped.

## What the frontend calls

| Call | Login? | Returns |
|---|---|---|
| `GET /api/songs?q=` | No | Up to 10 songs: id, title, artist, album, cover, year, Spotify link |
| `GET /api/songs/:id/traits` | No | `sounds[]` (each a `name`, and artists `like` it), `suggested[]`, `year`, and `status`: `ok`, `limited` or `no_data` |
| `POST /api/discover` with `songId`, `sounds`, `era`, `reach` | No | `results[]` and `status` |
| `GET /api/albums?q=` | No | Up to 10 albums and EPs: id, title, artist, cover, year, Spotify link, `songCount` |
| `GET /api/albums/:id/traits` | No | The same as for songs |
| `POST /api/albums/discover` with `albumId`, `sounds`, `era`, `reach` | No | Up to 12 albums in `results[]`, and `status` |
| `POST /api/playlists` with `name`, `trackIds` | Yes | Link to the new private playlist |
| `POST /api/library` with `albumIds` (1 to 12) | Yes | `saved`: how many albums were added to the library |
| `GET /api/auth/login`, `GET /api/auth/callback`, `POST /api/auth/logout` | | Spotify sign-in and disconnect |
| `GET /api/me` | No | `user`: name and picture, or `null` when signed out |

One result looks like this:

```json
{
  "id": "spotify-track-id",
  "title": "Space Song",
  "artist": "Beach House",
  "cover": "https://...",
  "spotifyUrl": "https://open.spotify.com/track/...",
  "match": "strong",
  "reasons": ["Shares dream pop", "Played by the same listeners"]
}
```

`match` is `strong` when a song shares at least one chosen sound and fits the chosen era
and reach; sharing more sounds ranks it higher. Everything else is `close`. If no sounds
are chosen, the original song's own sounds are used. `status` is `limited` when there are
fewer than 5 strong matches.

### States to design

Songs and albums share these, with a switch between the two.

- Searching, and finding songs (several seconds the first time, about a second when refining)
- A suggested sound, with songs already showing
- Refined, but not updated yet
- No data for this song
- Not sure of the sound: choices from similar artists, with none suggested
- Not sure of the sound, and no choices either
- Mostly close matches
- Only close matches, from similar artists
- Signed out when saving
- A service is busy, or Spotify's limit has been reached

## How a search works

1. **Match the song.** Look up the Spotify track's recording code (ISRC) in
   MusicBrainz. If that finds nothing, require the title and artist to match. If
   there are several versions, use the most played. When the code leads to a version with
   few similar songs, also check for a better known one. If nothing matches, start from the
   artist, found by the Spotify link listed in MusicBrainz. If that fails too, return
   `no_data`; never guess.
2. **Get candidates.** Ask ListenBrainz for similar songs (up to 100), then get their
   tags, years and listener counts.
3. **Work out the sound.** Look up Spotify's genres for the original artist and the 40
   closest ones, in one request for songs and one for artists. Merge them with the
   MusicBrainz tags. This is remembered for 10 minutes, so every sound offered is accepted.
   If Spotify's genres fail, continue with MusicBrainz alone.
4. **Rank.** Start from similarity, then raise songs that meet the chosen filters.
   Filters reorder rather than remove. Allow 2 songs per artist. Hold up to 4 places,
   spread through the list, for songs by the original artist that fit the filters, and
   share them between two artists on a collaboration. These say "Same artist".
5. **Fill gaps.** With fewer than 25 candidates, add songs by related artists. Up to 5
   they have recorded with come first, with the reason "Has recorded with this artist".
   Then come similar artists, with the reason "From a similar artist": up to 8 that
   ListenBrainz scores as having the same listeners, then others from its artist radio.
   Artists of a similar size rank higher, and those with 100 times the listeners are left out. If there are still fewer than 10, add songs that
   share the chosen sounds. All of these are `close`. If nothing is found at all, show the
   artist's other songs from Spotify.
6. **Link to Spotify.** Use ListenBrainz's Spotify ids, then Spotify search for the
   rest. Drop songs that can't be found.

## How albums work

1. **Match the album.** Look up its first 50 songs at once by exact title and artists,
   trying the usual ways to credit guests ("A & B", "A feat. B").
   The artists on most of those songs are the album's artists. If no songs match, find the
   artist by the Spotify link listed in MusicBrainz. If that fails too, show the artist's
   other albums on Spotify, or return `no_data`.
2. **Get candidates.** Ask for songs similar to every matched song in one request and keep
   the best 150. A song that goes with several of the album's songs counts for more. With
   fewer than 100, add songs by related artists, as in step 5 above. Guests on the album
   count as artists they have recorded with.
3. **Group them.** Spotify says which album each song is on. Editions of the same album
   are merged. Left out: anything under 4 songs, compilations, live and remix albums,
   soundtracks, and albums by various artists.
4. **Rank.** The same rules and filters as songs, with each album scored by its best
   matching song plus a little for each further one. One album per artist, with 2 places
   held for others by the original artist. A reissue is dated by its songs.
5. **Add.** Each album has its own Add button, which adds just that album to the person's
   Spotify library. Adding one twice changes nothing, and nothing is removed or saved at the end. This needs the `user-library-modify` permission, so
   anyone who signed in before it was asked for is asked to sign in again.

The song lookup is another experimental ListenBrainz service (`acr-lookup`). It needs no
account and takes about a second, which is why albums don't wait for MusicBrainz. It could
speed up songs too, but that hasn't been tried.

## What testing showed

- Matching worked for 5 of 6 songs. Bolden's "Pop Out" correctly returned nothing.
- The five matches returned 25 to 100 similar songs each.
- Raw results contain oddities: Drake's "Furthest Thing" returned a Drake Bell song
  first. Ranking must not rely on similarity alone.
- MusicBrainz turned away about half of requests, even 3 seconds apart. Waiting longer
  didn't help, so retries keep to its limit of one a second.
- For one song, 16 of 19 similar songs had Spotify ids.
- Songs with fewer than about 1,000 ListenBrainz listeners had 0 to 5 similar songs each,
  which covers many Spanish-language songs. Similar artists gave 16 of 17 of them a full
  list. The exception, Ciarán's "Houston", has no similar artists listed, so it shows the
  artist's other songs.
- ListenBrainz's similar songs didn't include the original artist's own (0 of 100 for each
  of three artists checked), so those are looked up separately.
- Lesser-known songs by the same artist get much the same list, because the data is about
  the artist. Three by rusowsky shared 15 to 18 of 20.
- Spotify's audio features are closed to this app. Its artist genres are marked as
  deprecated, and 10 of 27 test songs had an artist with none. Adding MusicBrainz tags gave
  21 of 27 a suggestion. The other 6 were by rusowsky (3), Ralphie Choo, HUMBE and Ciarán.
- ListenBrainz's artist radio alone felt random for small artists. It left out people they
  had recorded with, such as Judeline for rusowsky, so those are now looked up.
- ListenBrainz's artist radio picks at random: the same request twice shared 39 of about 220
  songs. Lists for lesser-known songs and albums therefore change between searches, once the
  10 minutes they are remembered for have passed. About three quarters of the artists stay.
- First searches for 15 albums took up to 9 seconds, and usually about 5.
- "Last Christmas" matched a copy with 803 listeners and no similar songs. The main version
  has 81,431 listeners and 94 similar songs. It was the only one of the 27 affected.
- First searches took 3 to 13 seconds for those 27 songs, and refining about a second.
  Most of the wait is MusicBrainz turning requests away.
- Albums: matching by songs alone gave rich results for well-known albums and nothing for
  rusowsky, Ralphie Choo, Ivan Cornejo or Junior H. Adding related artists gave all 12 test
  albums a full list. Asking for guests by their usual credits raised matched songs on
  *SUPERNOVA* from 7 to 13 of 14.
- ListenBrainz offers an artist's exact top songs and albums only with an account. This
  uses the open artist lookup, sorted by listeners. Worth revisiting for albums.

## How it's built

One Next.js app (App Router, Node 22) holds both the pages and the API.

| Folder | What's in it | Owner |
|---|---|---|
| `app/` pages, `components/` | Screens and interface | Design |
| `app/api/` | The calls listed above, plus Spotify sign-in | Backend |
| `lib/spotify` | Sign-in, search, saving playlists | Backend |
| `lib/listenbrainz` | Song matching, similar songs, tags | Backend |
| `lib/albums` | Matching, grouping and ranking albums | Backend |
| `lib/study` | What songs and albums share: related artists and their sounds | Backend |
| `lib/suggest` | Which sounds to offer and suggest. No network calls | Backend |
| `lib/rank` | Filters, ordering and reasons. No network calls, so it can be tested alone | Backend |

- **Why not Express:** the interface has many changing states, which suit React, and one
  project is easier to clone and run. The cost is a slightly heavier setup.
- **Sample data first.** The API returns sample responses when `USE_SAMPLE_DATA=true`,
  covering each state in "States to design", so screens can be built before the real
  search works.
- **Secrets stay on the server.** The Spotify secret is only read in `app/api` and `lib`,
  and never uses a `NEXT_PUBLIC_` name.
- **Sign-in** uses a one-time `state` check. Tokens are kept in encrypted cookies that
  page scripts can't read, because Next.js can clear its memory during development.
  Signing out deletes them.
- **Address:** it runs at `http://127.0.0.1:4000`, not `localhost`, because Spotify
  rejects `localhost`. The Spotify dashboard needs
  `http://127.0.0.1:4000/api/auth/callback`.
- **Old code:** `app.js`, `ouath.js`, `features.js` and `spotify-web-api-node` are
  replaced. That library adds tracks through an address Spotify has removed.
- **Setup files:** `package.json` at the top level and a `.env.example` listing the
  settings, with no real values.
- **Tests** cover song matching, ranking, tag cleanup and the empty states.

## Rules to respect

- Covers and song details from Spotify must link back to Spotify and carry its
  branding. The design needs room for that, and for a disconnect button.
- Spotify's policy bans apps "integrated with streams or any other content from
  another service". This project uses ListenBrainz only to choose songs, not to
  supply music. That is an interpretation, not a guarantee.
- Each person needs their own Spotify app, and its owner needs Premium.
