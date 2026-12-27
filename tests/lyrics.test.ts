import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { resetHttp } from "@/lib/services/http";
import { readLyrics } from "@/lib/services/lyrics";

const words = "yo no sé si tú me quieres pero no puedo dormir cuando la noche es larga y el mar está solo con la luna";
let calls: string[];
let answer: () => Response;
const found = (over = {}) => ({ trackName: "Luna", artistName: "Ana", instrumental: false, plainLyrics: words, ...over });

beforeEach(() => {
  resetHttp();
  calls = [];
  answer = () => Response.json([found()]);
  vi.stubGlobal("fetch", async (url: string) => { calls.push(url); return answer(); });
});
afterEach(() => vi.unstubAllGlobals());
const luna = { title: "Luna", artists: ["Ana"] };

it("keeps only the language and whether it is sung, never the words", async () => {
  expect(await readLyrics(luna)).toEqual({ sung: true, language: { main: "es" } });
});

it("asks once per song", async () => {
  await Promise.all([readLyrics(luna), readLyrics(luna)]);
  await readLyrics(luna);
  expect(calls).toHaveLength(1);
});

it("recognises instrumentals", async () => {
  answer = () => Response.json([found({ instrumental: true, plainLyrics: null })]);
  expect(await readLyrics(luna)).toEqual({ sung: false, language: null });
});

it("ignores another song with a similar name", async () => {
  answer = () => Response.json([found({ artistName: "Someone Else" }), found({ trackName: "Luna Llena" })]);
  expect(await readLyrics(luna)).toBeNull();
});

it("knows nothing when the service has nothing or fails, and tries again after a failure", async () => {
  answer = () => new Response("{}", { status: 500 });
  expect(await readLyrics(luna)).toBeNull();
  answer = () => Response.json([]);
  expect(await readLyrics(luna)).toBeNull();
  expect(calls).toHaveLength(2);
});
