import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetHttp, requestJson } from "@/lib/services/http";

const reply = (status: number, body: unknown = {}, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers });

const fetched = vi.fn();

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", fetched);
  fetched.mockReset();
  resetHttp();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function settle<T>(work: Promise<T>) {
  const outcome = work.then((value) => ({ value }), (error) => ({ error }));
  await vi.runAllTimersAsync();
  return outcome as Promise<{ value?: T; error?: unknown }>;
}

describe("requestJson", () => {
  it("retries a busy service, then succeeds", async () => {
    fetched.mockResolvedValueOnce(reply(503)).mockResolvedValueOnce(reply(200, { ok: 1 }));
    expect(await settle(requestJson("https://a.test/1"))).toEqual({ value: { ok: 1 } });
    expect(fetched).toHaveBeenCalledTimes(2);
  });

  it("gives up as busy after 4 retries", async () => {
    fetched.mockImplementation(async () => reply(503));
    const { error } = await settle(requestJson("https://a.test/2"));
    expect(error).toMatchObject({ code: "busy" });
    expect(fetched).toHaveBeenCalledTimes(5);
  });

  it("reports a network failure as busy", async () => {
    fetched.mockRejectedValue(new TypeError("fetch failed"));
    const { error } = await settle(requestJson("https://a.test/3"));
    expect(error).toMatchObject({ code: "busy" });
  });

  it("does not retry once Spotify's quota is used up", async () => {
    fetched.mockImplementation(async () => reply(429, { error: { status: 429, reason: "QUOTA_EXCEEDED" } }));
    const { error } = await settle(requestJson("https://a.test/4"));
    expect(error).toMatchObject({ code: "quota_exceeded" });
    expect(fetched).toHaveBeenCalledTimes(1);
  });

  it("does not wait minutes for a long rate limit", async () => {
    fetched.mockImplementation(async () => reply(429, {}, { "Retry-After": "600" }));
    const { error } = await settle(requestJson("https://a.test/5"));
    expect(error).toMatchObject({ code: "busy" });
    expect(fetched).toHaveBeenCalledTimes(1);
  });

  it("retries a reply that was cut off, instead of remembering it as missing", async () => {
    fetched.mockResolvedValueOnce(new Response('{"ok":', { status: 200 })).mockResolvedValueOnce(reply(200, { ok: 1 }));
    expect(await settle(requestJson("https://a.test/cut", { cacheMs: 1000 }))).toEqual({ value: { ok: 1 } });
  });

  it("reports a reply that is always unreadable as busy", async () => {
    fetched.mockImplementation(async () => new Response("<html>", { status: 200 }));
    const { error } = await settle(requestJson("https://a.test/html"));
    expect(error).toMatchObject({ code: "busy" });
  });

  it("returns null for something that does not exist", async () => {
    fetched.mockResolvedValue(reply(404));
    expect(await settle(requestJson("https://a.test/6"))).toEqual({ value: null });
  });

  it("reuses an answer while it is fresh, and shares calls in progress", async () => {
    fetched.mockImplementation(async () => reply(200, { ok: 1 }));
    const opts = { cacheMs: 1000 };
    await settle(Promise.all([requestJson("https://a.test/7", opts), requestJson("https://a.test/7", opts)]));
    expect(fetched).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1001);
    await settle(requestJson("https://a.test/7", opts));
    expect(fetched).toHaveBeenCalledTimes(2);
  });

  it("does not remember failures", async () => {
    fetched.mockRejectedValueOnce(new TypeError("x")).mockRejectedValueOnce(new TypeError("x"))
      .mockRejectedValueOnce(new TypeError("x")).mockRejectedValueOnce(new TypeError("x"))
      .mockRejectedValueOnce(new TypeError("x")).mockResolvedValueOnce(reply(200, { ok: 2 }));
    await settle(requestJson("https://a.test/8", { cacheMs: 1000 }));
    expect(await settle(requestJson("https://a.test/8", { cacheMs: 1000 }))).toEqual({ value: { ok: 2 } });
  });

  it("spaces out requests that share a lane", async () => {
    const times: number[] = [];
    fetched.mockImplementation(async () => (times.push(Date.now()), reply(200)));
    const opts = { lane: "slow", spacingMs: 1000 };
    await settle(Promise.all([1, 2, 3].map((n) => requestJson(`https://a.test/lane/${n}`, opts))));
    expect(times[1] - times[0]).toBeGreaterThanOrEqual(1000);
    expect(times[2] - times[1]).toBeGreaterThanOrEqual(1000);
  });
});
