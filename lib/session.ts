import { randomBytes, timingSafeEqual } from "node:crypto";
import { getIronSession } from "iron-session";
import { cookies } from "next/headers";
import { AppError } from "./errors";
import { ServiceError } from "./http";
import { credentials, requestToken, type TokenReply } from "./spotify";

/** Making private playlists of songs, and saving albums to the library. */
const SCOPE = "playlist-modify-private user-library-modify";
const SIX_MONTHS = 180 * 24 * 60 * 60;

type SessionData = {
  /** One-time value that proves a sign-in started here. */
  state?: string;
  access?: string;
  refresh?: string;
  /** When the access token stops working. */
  until?: number;
  /** What the person allowed, separated by spaces. Missing for sign-ins from before it was kept. */
  scope?: string;
};

export type Session = SessionData & { save(): Promise<void>; destroy(): void };

const setupMissing = (message: string) => new AppError("setup_missing", message);
export const notSignedIn = (message = "Sign in to Spotify to continue.") => new AppError("not_signed_in", message);

export function redirectUri(): string {
  const uri = process.env.SPOTIFY_REDIRECT_URI;
  if (!uri || !URL.canParse(uri)) {
    throw setupMissing("Add SPOTIFY_REDIRECT_URI to .env, then restart the app.");
  }
  return uri;
}

/** The signed-in person's tokens, kept in an encrypted cookie that page scripts can't read. */
export async function getSession(): Promise<Session> {
  const password = process.env.SESSION_SECRET ?? "";
  if (password.length < 32) {
    throw setupMissing("Add a SESSION_SECRET of at least 32 characters to .env, then restart the app.");
  }
  return getIronSession<SessionData>(await cookies(), {
    cookieName: "song_discovery",
    password,
    ttl: SIX_MONTHS,
    cookieOptions: { httpOnly: true, sameSite: "lax", secure: redirectUri().startsWith("https:"), path: "/" },
  });
}

function keep(session: Session, reply: TokenReply): void {
  session.access = reply.access_token;
  session.refresh = reply.refresh_token ?? session.refresh;
  session.until = Date.now() + (reply.expires_in - 60) * 1000;
  session.scope = reply.scope ?? session.scope;
}

/** True when the person allowed this when signing in. */
export const allows = (session: Session, scope: string): boolean => (session.scope ?? "").split(" ").includes(scope);

/** Returns the Spotify address to send the person to. */
export async function startSignIn(session: Session): Promise<string> {
  session.state = randomBytes(24).toString("hex");
  const query = new URLSearchParams({
    response_type: "code",
    client_id: credentials().id,
    scope: SCOPE,
    redirect_uri: redirectUri(),
    state: session.state,
  });
  await session.save();
  return `https://accounts.spotify.com/authorize?${query}`;
}

function sameText(a: string, b: string): boolean {
  const [x, y] = [Buffer.from(a), Buffer.from(b)];
  return x.length === y.length && timingSafeEqual(x, y);
}

export async function finishSignIn(
  session: Session,
  { code, state }: { code: string | null; state: string | null },
): Promise<void> {
  const expected = session.state;
  delete session.state;
  await session.save();
  if (!code || !state || !expected || !sameText(state, expected)) {
    throw notSignedIn("Signing in to Spotify didn't finish. Please try again.");
  }
  keep(session, await requestToken({ grant_type: "authorization_code", code, redirect_uri: redirectUri() }));
  await session.save();
}

/**
 * Spotify can replace a refresh token as soon as it is used, so requests that arrive
 * together share one refresh. It is remembered briefly for requests already on their way.
 */
const refreshing = new Map<string, Promise<TokenReply>>();

function refresh(token: string): Promise<TokenReply> {
  const running = refreshing.get(token);
  if (running) return running;
  const reply = requestToken({ grant_type: "refresh_token", refresh_token: token });
  refreshing.set(token, reply);
  const forget = () => refreshing.delete(token);
  reply.then(() => setTimeout(forget, 30_000).unref?.(), forget);
  return reply;
}

export async function getUserToken(session: Session): Promise<string> {
  if (session.access && session.until && session.until > Date.now()) return session.access;
  if (!session.refresh) throw notSignedIn();
  try {
    keep(session, await refresh(session.refresh));
  } catch (cause) {
    if (!(cause instanceof ServiceError)) throw cause;
    session.destroy();
    throw notSignedIn("Your Spotify sign-in has expired. Please sign in again.");
  }
  await session.save();
  return session.access!;
}

/** Stops other websites from saving playlists or signing someone out through their browser. */
export function checkSameSite(request: Request): void {
  const origin = request.headers.get("origin");
  if (!origin || !URL.canParse(origin) || new URL(origin).host !== request.headers.get("host")) {
    throw new AppError("bad_request", "That request didn't come from this app.");
  }
}
