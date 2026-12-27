/**
 * Spotify's own embedded player. Newer apps can't get preview clips from the Web API, so
 * this is the official way to let people listen. See developer.spotify.com/documentation/embeds.
 */

type PlaybackUpdate = { playingURI: string; isPaused: boolean; isBuffering: boolean; duration: number; position: number };

export type Controller = {
  loadEntity(uri: string): void;
  play(): void;
  pause(): void;
  resume(): void;
  restart(): void;
  destroy(): void;
  addListener(name: "playback_update", heard: (event: { data: PlaybackUpdate }) => void): void;
};

export type PlayerApi = {
  createController(
    element: HTMLElement,
    options: { uri: string; width: string | number; height: string | number },
    callback: (controller: Controller) => void,
  ): void;
};

const SCRIPT = "https://open.spotify.com/embed/iframe-api/v1";
const PATIENCE = 10_000;
let loading: Promise<PlayerApi> | null = null;

/** Adds Spotify's script once. After a failure, for example an ad blocker, the next call tries again. */
export function loadPlayerApi(): Promise<PlayerApi> {
  loading ??= new Promise<PlayerApi>((done, fail) => {
    const script = document.createElement("script");
    const give = () => { script.remove(); fail(new Error("Spotify's player did not load.")); };
    const timer = setTimeout(give, PATIENCE);
    (window as { onSpotifyIframeApiReady?: (api: PlayerApi) => void }).onSpotifyIframeApiReady = (api) => {
      clearTimeout(timer);
      done(api);
    };
    script.src = SCRIPT;
    script.async = true;
    script.onerror = () => { clearTimeout(timer); give(); };
    document.body.append(script);
  }).catch((cause) => {
    loading = null;
    throw cause;
  });
  return loading;
}
