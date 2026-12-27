# Discoverify

Pick a song, say what you like about it, and get more songs like that. Keep the ones you want and save them to Spotify as a playlist.

> [!NOTE]
> **This is a rough draft and a work in progress.** The whole flow works, but the matching is an early version. The weights are hand-picked, nobody has measured how good the results are yet, and some lists are better than others. See [what's rough](#whats-rough-and-whats-next).

![Results for "B.I.L.L." by rusowsky: filters on the left, ten matches on the right, two of them added, and the song playing in the corner](docs/screenshots/bill.jpg)

## How it works

There is no machine learning in this code. It gathers candidates from five music services, scores them with a hand-written formula, and reranks them as you change filters.

```mermaid
flowchart LR
    Pick(["Your song"]) --> Facts["1. Identify<br/>tags, audio features, lyrics"]
    Facts --> Pool["2. Gather a pool<br/>about 100 songs"]
    Pool --> Fit["3. Score the fit"]
    Facts --> Filters["4. Build filters"]
    Pool --> Filters
    Fit --> Rank["5. Rank<br/>half fit, half filters"]
    Filters --> Rank
    Rank --> Ten(["Top 10"])
```

| Service | What it provides |
|---|---|
| [Spotify](https://developer.spotify.com) | Search, covers, artist genres, previews, playlists |
| [MusicBrainz](https://musicbrainz.org) | Recording identity, community tags, where an artist is from |
| [ListenBrainz](https://listenbrainz.org) | Songs and artists played in the same listening sessions, listener counts |
| [ReccoBeats](https://reccobeats.com) | Audio features: energy, valence (how positive it sounds), acousticness, danceability, instrumentalness, speechiness, tempo |
| [LRCLIB](https://lrclib.net) | Lyrics, read only to detect the language and whether anyone sings, then dropped |

### 1. Identify the song

Every service has its own IDs, so the song is looked up by its recording code (ISRC), then by exact title and artist. A match is rejected if the length is more than 4 seconds off or the ISRC disagrees. If the recording can't be found, the search starts from the artist instead. If that fails too, the app says it doesn't know enough rather than guessing.

### 2. Gather the pool

| Source | Limit |
|---|---|
| Songs from the same listening sessions | 50 songs |
| Artists they have recorded with | 5 artists |
| Similar artists | up to 30 artists, counting the ones above |
| The artist's own songs | 25 songs |
| General ReccoBeats suggestions | only when there are fewer than 10 songs |

Related artists add up to 6 songs each. Similar artists are compared by audience size, and one with 100 times more or fewer listeners is left out. Otherwise the biggest stars would turn up next to everyone. Duplicates are removed, along with these artists' remixes and live versions.

### 3. Score the fit

Fit says how well a song goes with yours before any filters, from 0 to 1:

```
fit = 0.35 × closeness + 0.25 × language + 0.20 × style + 0.20 × sound
```

- **Closeness** depends on how the song was found. Shared listeners give 0.6 to 1, collaborators 0.2 to 1 and similar artists 0 to 0.9. The same artist is fixed at 0.5, because this is for finding new ones.
- **Language** is detected by counting common small words in the lyrics. Reading every song would be too slow, so it reads one song from each of the 18 closest artists, then checks the 14 most likely results. The rest are inferred from the artist.
- **Style** is the cosine similarity between genre lists, with rare genres weighted higher, the same idea as TF-IDF in text search. Sharing "hyperpop" says far more than sharing "pop".
- **Sound** is the root mean square difference between audio features. Half and double tempo count as equal, since tempo detection often mixes them up.

Unknown values count as 0.4: worse than a good match, better than a bad one.

### 4. Build the filters

The song's own traits come first. Then come genres, vibes and sounds shared by at least two related artists or songs, so there is always somewhere to explore. Each filter gets a percentage for how well it describes your song:

- **Energy and vibe** fall off with distance on a bell curve. Moods sit on a map of valence and energy, so "Tense" is low valence with high energy.
- **Sound** mostly shows the measurement itself.
- **Genre** can't be measured, so its number is confidence in the sources: tags on the song count most, then its album, then the artist, plus how many close artists play it.

### 5. Rank

```
total = 0.5 × matched filters + 0.5 × fit
```

A matching genre counts double, and the energy level next to the one you chose counts for half. Two choices in the same category mean "either", and choices in different categories add up. Each artist gets at most two places. Every result lists the reasons it's there.

### Keeping it fast and steady

- **One pool, many rankings.** The pool is cached for ten minutes, so changing a filter only reranks it and needs no new requests to the music services.
- **Shared requests.** Identical lookups in progress are combined, and requests to MusicBrainz are spaced out to respect its limit of one per second.
- **Partial answers.** Optional lookups have time limits. If a service is slow or down, you get what the others found, and the app says some matches may be missing.
- **Late answers are ignored.** Only the newest search, song or filter change can update the screen.

### What's rough, and what's next

- **Quality isn't measured.** The weights were set by hand and checked on a handful of songs. Next is a rated test set, scored by how many of the top 10 are good.
- **The pool changes between visits.** ListenBrainz picks songs at random, so the same song can give a different list later. Combining several draws would steady it.
- **Filters are yes or no.** A danceability of 0.69 isn't "Danceable" and 0.70 is. The percentages are smooth, but the ranking doesn't use them yet.
- **Lesser-known music has less data.** Missing tags mean leaning on the artist, so different songs by one artist can get similar lists.
- **The first load is slow**, usually 5 to 15 seconds and sometimes 30.

## The design

The idea behind the interface is that **the page should feel like the song you picked**. Every background is worked out live from the album cover, and none are set by hand.

<table>
  <tr>
    <th width="33%">Neverita</th>
    <th width="33%">Blu Billy</th>
    <th width="33%">Self Love</th>
  </tr>
  <tr>
    <td><img src="docs/screenshots/neverita.jpg" alt="The Neverita page, red fading to purple"></td>
    <td><img src="docs/screenshots/blu-billy.jpg" alt="The Blu Billy page, dark green fading to teal"></td>
    <td><img src="docs/screenshots/self-love.jpg" alt="The Self Love page, amber fading to teal"></td>
  </tr>
</table>

```mermaid
flowchart LR
    Cover["Album cover"] --> Small["Shrink to<br/>48 × 48"]
    Small --> Hues["Group pixels<br/>by hue"]
    Hues --> Roles["Choose base, primary,<br/>secondary and accent"]
    Roles --> Check["Dim until white<br/>text is readable"]
    Check --> Glow["Four drifting glows"]
```

1. **Shrink.** The cover is halved step by step, so every pixel is blended in. Shrinking in one go skips most of them and muddies the colors.
2. **Group by hue.** Colors are compared in [OKLab](https://bottosson.github.io/posts/oklab/), where equal distances look equally different to the eye. Each pixel also counts a little towards nearby hues, so a few odd ones can't change the result.
3. **Give each color a job.** The strongest becomes the *primary* glow, the coolest of the rest the *secondary*, and the warmest the *accent*. If a cover has only one color, the others are shades near it.
4. **Keep it readable.** The main glows are darkened until white text on a selected filter reaches 4.5:1 contrast, the WCAG AA level.
5. **Bring it to life.** The glows sit where they do in the Figma file, drift slowly under a layer of grain, and fade into the next song's colors. They hold still if your device asks for less motion.

Black and white covers stay grey, and dull covers get a boost. Tests compare six covers with their palettes in the Figma file.

A few smaller touches: your song plays while its matches load, each song keeps its own playlist draft, and the home screen is lit by its four covers.

![The home screen, with four songs to start from and a search bar](docs/screenshots/home.jpg)

## Run it yourself

You need [Node.js](https://nodejs.org) 22.13 or newer.

**Without a Spotify account**, using made-up songs. Search anything and pick "Good match":

```bash
npm install
USE_SAMPLE_DATA=true npm run dev
```

**With real music**, you also need Spotify Premium, which Spotify requires of an app's owner:

1. Create an app in the [Spotify dashboard](https://developer.spotify.com/dashboard), choose **Web API**, and add this Redirect URI: `http://127.0.0.1:4000/api/auth/callback`
2. Run `cp .env.example .env`, then fill in your Client ID, your Client Secret, and a `SESSION_SECRET` made with `openssl rand -hex 32`.
3. Run `npm run dev` and open <http://127.0.0.1:4000>. Spotify doesn't accept `localhost`.

You only need to sign in to save playlists and see your own top songs. Run the tests with `npm test`.

## Project structure

Built with Next.js, React, TypeScript and CSS Modules.

| Folder | What's in it |
|---|---|
| [`app/api`](app/api) | The routes the page calls |
| [`lib/matching`](lib/matching) | Traits, filters, fit and ranking |
| [`lib/services`](lib/services) | Spotify, MusicBrainz, ListenBrainz, ReccoBeats and LRCLIB, with caching and retries |
| [`lib/background`](lib/background) | Turning a cover into a palette |
| [`components`](components), [`hooks`](hooks) | The interface and its state |

This is a personal project, not a hosted product, and it isn't affiliated with any of these services. A Spotify app in development mode works for its owner and up to five people they add.
