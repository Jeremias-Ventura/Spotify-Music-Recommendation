import { AppError } from "../errors";

const RETRIES = 4;
const TIMEOUT_MS = 12_000;
const LONGEST_WAIT_MS = 10_000;
const MAX_CACHED = 1000;

type Options = {
  method?: "GET" | "POST" | "PUT";
  headers?: Record<string, string>;
  /** Sent as JSON, or as a form when given URLSearchParams. */
  body?: unknown;
  /** Keep a successful answer for this long. */
  cacheMs?: number;
  /** Requests in the same lane start at least `spacingMs` apart. */
  lane?: string;
  spacingMs?: number;
  /** Use 0 for requests that must never run twice. */
  retries?: number;
  /** Wait this long before every retry, instead of a little longer each time. */
  retryMs?: number;
};

/** A refusal from another service, for callers that need the details. */
export class ServiceError extends AppError {
  constructor(
    readonly httpStatus: number,
    readonly body: unknown,
  ) {
    super("busy", "A music service could not answer. Please try again.");
  }
}

const busy = () => new AppError("busy", "The music services are busy. Please try again in a moment.");
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

const cache = new Map<string, { until: number; answer: Promise<unknown> }>();
const lanes = new Map<string, Promise<unknown>>();

/** Forgets saved answers and queues. Used between tests. */
export function resetHttp(): void {
  cache.clear();
  lanes.clear();
}

async function waitForLane(lane: string, spacingMs: number): Promise<void> {
  const turn = lanes.get(lane) ?? Promise.resolve();
  lanes.set(lane, turn.then(() => pause(spacingMs)));
  await turn;
}

const reasonOf = (body: unknown) => (body as { error?: { reason?: string } } | null | undefined)?.error?.reason;

async function send(url: string, options: Options): Promise<unknown> {
  const { method = "GET", headers, body, lane, spacingMs = 0, retries = RETRIES, retryMs } = options;
  const form = body instanceof URLSearchParams;
  for (let attempt = 0; ; attempt++) {
    if (lane) await waitForLane(lane, spacingMs);

    let response: Response | null = null;
    let answer: unknown;
    let readable = false;
    try {
      response = await fetch(url, {
        method,
        headers: {
          Accept: "application/json",
          "User-Agent": "discoverify/0.1",
          ...(body === undefined || form ? {} : { "Content-Type": "application/json" }),
          ...headers,
        },
        body: body === undefined ? undefined : form ? body : JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
        cache: "no-store",
      });
      if (response.status === 404 || response.status === 204) return null;
      const text = await response.text();
      try {
        answer = JSON.parse(text);
        readable = true;
      } catch {
        // Not JSON, or cut off partway.
      }
    } catch (cause) {
      if ((cause as Error).name === "TimeoutError") throw busy();
    }

    if (response?.ok && readable) return answer;

    let wait = retryMs ?? 1000 * (attempt + 1);
    if (response && !response.ok) {
      if (response.status === 429) {
        if (reasonOf(answer) === "QUOTA_EXCEEDED") {
          throw new AppError("quota_exceeded", "Spotify's request limit has been reached. Please try again later.");
        }
        const seconds = Number(response.headers.get("Retry-After"));
        if (seconds > 0) wait = seconds * 1000;
        if (wait > LONGEST_WAIT_MS) throw busy();
      } else if (response.status < 500) {
        throw new ServiceError(response.status, answer);
      }
    }
    if (attempt >= retries) throw busy();
    await pause(wait);
  }
}

/** A retry can evict a partial answer without evicting a newer in-flight request. */
export function forgetAnswer(key: string, answer: Promise<unknown>): void {
  if (cache.get(key)?.answer === answer) cache.delete(key);
}

/** Keeps an answer for a while, and shares it with anyone who asks while it is on its way. Failures aren't kept. */
export function remember<T>(key: string, keepMs: number, find: () => Promise<T>): Promise<T> {
  const known = cache.get(key);
  if (known && known.until > Date.now()) return known.answer as Promise<T>;

  const answer = find();
  cache.delete(key);
  cache.set(key, { until: Date.now() + keepMs, answer });
  answer.catch(() => forgetAnswer(key, answer));
  if (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value!);
  return answer;
}

/** Fetches JSON, retrying busy services. Returns null when the thing does not exist. */
export function requestJson<T>(url: string, options: Options = {}): Promise<T | null> {
  const find = () => send(url, options) as Promise<T | null>;
  if (!options.cacheMs) return find();
  return remember(`${options.method ?? "GET"} ${url} ${JSON.stringify(options.body ?? null)}`, options.cacheMs, find);
}
