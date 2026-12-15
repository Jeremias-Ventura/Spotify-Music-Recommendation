import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetHttp } from "@/lib/http";
import { checkSameSite, finishSignIn, getUserToken, startSignIn, type Session } from "@/lib/session";
import { createPlaylist, getUser, saveAlbums } from "@/lib/playlists";

function fakeSession(over: Partial<Session> = {}) {
  const session = {
    save: vi.fn(async () => {}),
    destroy: vi.fn(() => {
      delete session.access;
      delete session.refresh;
      delete session.until;
    }),
    ...over,
  } as Session & { save: ReturnType<typeof vi.fn>; destroy: ReturnType<typeof vi.fn> };
  return session;
}

type Call = { url: string; method: string; body: unknown };
function serve(answer: (call: Call) => [status: number, body: unknown]) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", async (url: string, init: { method: string; body?: unknown }) => {
    const raw = init.body;
    const body = raw instanceof URLSearchParams ? Object.fromEntries(raw) : raw ? JSON.parse(String(raw)) : null;
    const call = { url: String(url), method: init.method, body };
    calls.push(call);
    const [status, data] = answer(call);
    return new Response(JSON.stringify(data), { status });
  });
  return calls;
}

const HOUR = 3600_000;
const id = (n: number) => `${n}`.padStart(22, "a");

beforeEach(() => {
  resetHttp();
  vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 500 });
  vi.stubEnv("SPOTIFY_CLIENT_ID", "client");
  vi.stubEnv("SPOTIFY_CLIENT_SECRET", "secret");
  vi.stubEnv("SPOTIFY_REDIRECT_URI", "http://127.0.0.1:4000/api/auth/callback");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("signing in", () => {
  it("sends people to Spotify asking only to make private playlists and save to their library", async () => {
    const session = fakeSession();
    const url = new URL(await startSignIn(session));
    expect(url.origin + url.pathname).toBe("https://accounts.spotify.com/authorize");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: "code",
      client_id: "client",
      scope: "playlist-modify-private user-library-modify",
      redirect_uri: "http://127.0.0.1:4000/api/auth/callback",
      state: session.state,
    });
    expect(session.state!.length).toBeGreaterThanOrEqual(32);
    expect(session.save).toHaveBeenCalled();
  });

  it("keeps the tokens when the state matches, and forgets the state", async () => {
    const calls = serve(() => [200, { access_token: "a", refresh_token: "r", expires_in: 3600, scope: "playlist-modify-private" }]);
    const session = fakeSession({ state: "s" });
    await finishSignIn(session, { code: "c", state: "s" });
    expect(session).toMatchObject({ access: "a", refresh: "r", scope: "playlist-modify-private" });
    expect(session.state).toBeUndefined();
    expect(calls[0].body).toMatchObject({ grant_type: "authorization_code", code: "c" });
  });

  it("refuses a wrong, missing, or reused state without contacting Spotify", async () => {
    const calls = serve(() => [200, {}]);
    const refused = { code: "not_signed_in" };
    await expect(finishSignIn(fakeSession({ state: "s" }), { code: "c", state: "x" })).rejects.toMatchObject(refused);
    await expect(finishSignIn(fakeSession({ state: "s" }), { code: "c", state: null })).rejects.toMatchObject(refused);
    await expect(finishSignIn(fakeSession(), { code: "c", state: null })).rejects.toMatchObject(refused);
    await expect(finishSignIn(fakeSession({ state: "s" }), { code: null, state: "s" })).rejects.toMatchObject(refused);
    expect(calls).toEqual([]);
  });
});

describe("getUserToken", () => {
  it("uses a token that is still good", async () => {
    const calls = serve(() => [500, {}]);
    expect(await getUserToken(fakeSession({ access: "a", refresh: "r", until: Date.now() + HOUR }))).toBe("a");
    expect(calls).toEqual([]);
  });

  it("refreshes an expired token and keeps the new refresh token", async () => {
    serve(() => [200, { access_token: "a2", refresh_token: "r2", expires_in: 3600 }]);
    const session = fakeSession({ access: "a", refresh: "r-expired", until: Date.now() - 1 });
    expect(await getUserToken(session)).toBe("a2");
    expect(session).toMatchObject({ access: "a2", refresh: "r2" });
    expect(session.save).toHaveBeenCalled();
  });

  it("keeps the old refresh token when Spotify sends no new one", async () => {
    serve(() => [200, { access_token: "a2", expires_in: 3600 }]);
    const session = fakeSession({ access: "a", refresh: "r-keep", until: 0 });
    await getUserToken(session);
    expect(session.refresh).toBe("r-keep");
  });

  it("refreshes once when two requests arrive together", async () => {
    const calls = serve(() => [200, { access_token: "a2", refresh_token: "r3", expires_in: 3600 }]);
    const make = () => fakeSession({ access: "a", refresh: "r-shared", until: 0 });
    await Promise.all([getUserToken(make()), getUserToken(make())]);
    expect(calls).toHaveLength(1);
  });

  it("signs out when Spotify no longer accepts the sign-in", async () => {
    serve(() => [400, { error: "invalid_grant" }]);
    const session = fakeSession({ access: "a", refresh: "r-dead", until: 0 });
    await expect(getUserToken(session)).rejects.toMatchObject({ code: "not_signed_in" });
    expect(session.destroy).toHaveBeenCalled();
  });

  it("stays signed in when Spotify is only busy", async () => {
    serve(() => [503, {}]);
    const session = fakeSession({ access: "a", refresh: "r-busy", until: 0 });
    const outcome = expect(getUserToken(session)).rejects.toMatchObject({ code: "busy" });
    await vi.advanceTimersByTimeAsync(15_000); // lets the retries run out
    await outcome;
    expect(session.destroy).not.toHaveBeenCalled();
  });

  it("asks to sign in when no one is", async () => {
    await expect(getUserToken(fakeSession())).rejects.toMatchObject({ code: "not_signed_in" });
  });
});

describe("createPlaylist", () => {
  const signedIn = () => fakeSession({ access: "a", refresh: "r", until: Date.now() + HOUR });

  it("makes a private playlist, then fills it in order", async () => {
    const calls = serve(({ url }) =>
      url.endsWith("/me/playlists")
        ? [201, { id: "p1", external_urls: { spotify: "https://open.spotify.com/playlist/p1" } }]
        : [200, { snapshot_id: "s" }],
    );
    expect(await createPlaylist(signedIn(), "Mix", [id(1), id(2)])).toEqual({
      url: "https://open.spotify.com/playlist/p1",
    });
    expect(calls.map((c) => [c.method, c.url])).toEqual([
      ["POST", "https://api.spotify.com/v1/me/playlists"],
      ["PUT", "https://api.spotify.com/v1/playlists/p1/items"],
    ]);
    expect(calls[0].body).toMatchObject({ name: "Mix", public: false });
    expect(calls[1].body).toEqual({ uris: [`spotify:track:${id(1)}`, `spotify:track:${id(2)}`] });
  });

  it("never retries making the playlist, so a hiccup can't create two", async () => {
    const calls = serve(() => [503, {}]);
    await expect(createPlaylist(signedIn(), "Mix", [id(1)])).rejects.toMatchObject({ code: "busy" });
    expect(calls).toHaveLength(1);
  });

  it.each([
    [400, {}, "busy"],
    [404, {}, "busy"],
    [401, {}, "not_signed_in"],
    [403, {}, "not_allowed"],
    [429, { error: { reason: "QUOTA_EXCEEDED" } }, "quota_exceeded"],
  ])("says the playlist was left empty when adding songs fails with %i", async (status, body, code) => {
    serve(({ url }) => (url.endsWith("/me/playlists") ? [201, { id: "p1" }] : [status, body]));
    await expect(createPlaylist(signedIn(), "Mix", [id(1)])).rejects.toMatchObject({
      code,
      message: expect.stringContaining('"Mix" was made but left empty'),
    });
  });

  it("refuses ids that aren't Spotify songs", async () => {
    const calls = serve(() => [200, {}]);
    await expect(createPlaylist(signedIn(), "Mix", ["sample-result-1"])).rejects.toMatchObject({ code: "bad_request" });
    expect(calls).toEqual([]);
  });

  it("explains a Spotify account that isn't on the app's list, and signs it out", async () => {
    serve(() => [403, {}]);
    const session = signedIn();
    await expect(getUser(session)).rejects.toMatchObject({
      code: "not_allowed",
      message: expect.stringContaining("Add this account under User Management in your Spotify dashboard"),
    });
    expect(session.destroy).toHaveBeenCalled();
  });

  it("signs out when access was removed from Spotify's side", async () => {
    serve(() => [401, {}]);
    const session = signedIn();
    await expect(createPlaylist(session, "Mix", [id(1)])).rejects.toMatchObject({ code: "not_signed_in" });
    expect(session.destroy).toHaveBeenCalled();
  });
});

describe("saveAlbums", () => {
  const allowed = () =>
    fakeSession({ access: "a", refresh: "r", until: Date.now() + HOUR, scope: "playlist-modify-private user-library-modify" });

  it("adds the albums to the library in one request", async () => {
    const calls = serve(() => [200, {}]);
    await saveAlbums(allowed(), [id(1), id(2)]);
    expect(calls.map((c) => [c.method, decodeURIComponent(c.url)])).toEqual([
      ["PUT", `https://api.spotify.com/v1/me/library?uris=spotify:album:${id(1)},spotify:album:${id(2)}`],
    ]);
  });

  it("asks to sign in again, without signing out, when the sign-in predates saving albums", async () => {
    const calls = serve(() => [200, {}]);
    const session = fakeSession({ access: "a", refresh: "r", until: Date.now() + HOUR, scope: "playlist-modify-private" });
    await expect(saveAlbums(session, [id(1)])).rejects.toMatchObject({
      code: "not_signed_in", message: expect.stringContaining("Sign in to Spotify again"),
    });
    await expect(saveAlbums(fakeSession({ access: "a", refresh: "r", until: Date.now() + HOUR }), [id(1)])).rejects.toMatchObject({ code: "not_signed_in" });
    expect(session.destroy).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it("refuses ids that aren't Spotify albums", async () => {
    const calls = serve(() => [200, {}]);
    await expect(saveAlbums(allowed(), ["sample-result-1"])).rejects.toMatchObject({ code: "bad_request" });
    expect(calls).toEqual([]);
  });
});

describe("getUser", () => {
  it("returns a name and picture, or null when signed out", async () => {
    serve(() => [200, { display_name: "Jo", images: [{ url: "http://img" }] }]);
    expect(await getUser(fakeSession({ access: "a", refresh: "r", until: Date.now() + HOUR }))).toEqual({
      name: "Jo",
      picture: "http://img",
    });
    expect(await getUser(fakeSession())).toBeNull();
  });
});

describe("checkSameSite", () => {
  const request = (headers: Record<string, string>) =>
    new Request("http://127.0.0.1:4000/api/playlists", { method: "POST", headers });

  it("allows the app itself and refuses other sites", () => {
    const host = "127.0.0.1:4000";
    expect(() => checkSameSite(request({ host, origin: "http://127.0.0.1:4000" }))).not.toThrow();
    expect(() => checkSameSite(request({ host, origin: "https://evil.example" }))).toThrow();
    expect(() => checkSameSite(request({ host, origin: "http://127.0.0.1:3000" }))).toThrow();
    expect(() => checkSameSite(request({ host, origin: "null" }))).toThrow();
    expect(() => checkSameSite(request({ host }))).toThrow();
  });
});
