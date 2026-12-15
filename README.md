# Song discovery

Spotify is good at guessing what you might play next. This project is for when you know what you want more of.

Pick a song or an album and get others like it straight away, each with a reason. Then refine: choose a different sound, an era, or how well known the results should be. Keep the songs you like and save them to a private Spotify playlist, or add albums you like to your library one at a time.

<!-- Add a demo GIF here: ![Finding songs like "Show Me How"](docs/demo.gif) -->

## How it works

Spotify [closed its own recommendation endpoints](https://developer.spotify.com/blog/2024-11-27-changes-to-the-web-api) to new apps in 2024. So Spotify is only used for what it still offers: searching, song and album details, genres, and saving. The recommendations come from open music data.

### The flow

```mermaid
flowchart LR
    A["Pick a song<br/>or an album"] --> B["Matches appear,<br/>each with a reason"]
    B --> C{"Want something<br/>different?"}
    C -- "Change sound, era<br/>or how known" --> B
    C -- "Happy with it" --> D["Songs: save the ones you keep<br/>as a private playlist"]
    C -- "Happy with it" --> E["Albums: add each one<br/>to your library"]
```

You get results straight away, using the sound the app suggests. Refining is optional, and anything you removed stays removed when the list updates.

### Where each piece of data comes from

```mermaid
flowchart TB
    subgraph Spotify
        S1["Search"]
        S2["Covers, links, years,<br/>popularity"]
        S3["Artist genres"]
        S4["Playlists and library"]
    end
    subgraph MusicBrainz
        M1["Who made the song,<br/>and its tags"]
    end
    subgraph ListenBrainz
        L1["Songs played by<br/>the same listeners"]
        L2["Similar artists"]
    end
    App(("Song<br/>discovery"))
    Spotify <--> App
    MusicBrainz --> App
    ListenBrainz --> App
```

Spotify and MusicBrainz describe the same song in different ways, so the first job is to match them. The app uses the song's recording code when there is one, or the exact title and artist. If there's no confident match, it says so instead of guessing.

### Finding candidates

```mermaid
flowchart LR
    Song(["Your song"]) --> P1["Played by the<br/>same listeners"]
    Song --> P2["Artists it was<br/>recorded with"]
    Song --> P3["Similar artists"]
    Song --> P4["More by the<br/>same artist"]
    P1 & P2 & P3 & P4 --> Pool[("Candidates")]
    Pool --> Rank["Rank"] --> List["20 songs"]
```

The first source is the best one: songs that the same people listen to. Well-known songs have plenty of these. Lesser-known songs often don't, so the other sources fill the gap:

- **Recorded with:** artists who appear on the same songs, which works well for scenes where everyone features on everyone's tracks.
- **Similar artists:** artists of a similar size come first, so big stars don't crowd out smaller ones.
- **Same artist:** up to 4 of every 20 places, so the list isn't all one artist.

### Suggesting a sound

Spotify no longer describes how a song sounds, so the app works it out from three places and scores what they agree on:

```mermaid
flowchart LR
    G["Genres Spotify lists<br/>for the artist"] --> Score["Score what<br/>they agree on"]
    T["The song's<br/>MusicBrainz tags"] --> Score
    N["What the closest<br/>similar artists play"] --> Score
    Score --> Out["Up to 2 suggested sounds,<br/>and up to 8 to choose from"]
```

For example, Ivan Cornejo's "Está Dañada" gets **corridos tumbados** and **corrido**, and Café Tacvba's "Eres" gets **latin rock** and **rock en español**. Each sound you can choose names two artists who play it, so it's easier to judge.

Broad words like "pop" or "latin" count for less than specific ones. A sound is only suggested when the song or its artist has it listed. Otherwise the app says it isn't sure, and you still get results from similar listeners and artists.

### Strong and close matches

```mermaid
flowchart TD
    C["A candidate"] --> Q1{"Shares at least one<br/>of your sounds?"}
    Q1 -- No --> Close["Close match"]
    Q1 -- Yes --> Q2{"Fits the era and<br/>how known you chose?"}
    Q2 -- No --> Close
    Q2 -- Yes --> Strong["Strong match"]
```

Filters reorder the list, but never empty it. Strong matches come first, and each song says why it's there, for example "Played by the same listeners" or "Has recorded with this artist".

### Albums

```mermaid
flowchart LR
    Album(["Your album"]) --> Songs["All of its songs"]
    Songs --> Similar["Songs like<br/>each of them"]
    Similar --> Group["Grouped by the<br/>album they're on"]
    Group --> Filter["Only full albums and EPs<br/>One per artist"]
    Filter --> Twelve["Up to 12 albums"]
```

All of an album's songs are matched at once, so an album that connects to many of them ranks higher. Singles, compilations, live and remix albums and soundtracks are left out. Up to 2 of the 12 places go to the original artist. Each album has an **Add** button that adds it to your Spotify library straight away.

## Run it yourself

You need [Node.js](https://nodejs.org) 22.13 or newer and a Spotify Premium account. Spotify requires Premium for the owner of an app.

1. Create an app in the [Spotify dashboard](https://developer.spotify.com/dashboard) and choose **Web API**. Add this exact Redirect URI:

   ```
   http://127.0.0.1:4000/api/auth/callback
   ```

2. Install the project and create your settings file:

   ```bash
   npm install
   cp .env.example .env
   ```

3. Fill in `.env` with your app's Client ID and Client Secret. For `SESSION_SECRET`, use the output of:

   ```bash
   openssl rand -hex 32
   ```

4. Start it, then open <http://127.0.0.1:4000>. Use that address rather than `localhost`, which Spotify doesn't accept.

   ```bash
   npm run dev
   ```

You can search and discover without signing in. Signing in is only needed to save. The app asks to make private playlists and to save albums to your library. If you signed in before albums could be added, the app asks you to sign in again the first time you add one.

### Good to know

- Your Spotify app works for you and up to five people you add under **User Management** in the dashboard.
- Lesser-known songs often rely on related artists, so their matches are **close** rather than **strong**. Two songs by the same artist can get much the same list. When an artist has no data at all, you get their other songs on Spotify.
- The similar-songs data comes from an experimental ListenBrainz service, so it could change. Spotify also plans to drop its artist genres. The app works without them, but would suggest sounds for fewer songs.
- The first search for a song usually takes 4 to 10 seconds, and longer when MusicBrainz is busy. Albums usually take about 5. Refining takes about a second or less.
- Lists for lesser-known music change a little from one day to the next, because ListenBrainz picks some of the songs at random.

## Tests

```bash
npm test
```

## Credits

Song details and playlists: [Spotify](https://developer.spotify.com). Music data: [ListenBrainz](https://listenbrainz.org) and [MusicBrainz](https://musicbrainz.org), from the MetaBrainz Foundation. This project is not affiliated with any of them.
