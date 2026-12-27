import { expect, it } from "vitest";
import { soundKey } from "@/lib/matching/tags";

it("treats different ways of writing a sound as the same", () => {
  expect(soundKey("corridos tumbados")).toBe(soundKey("corrido tumbado"));
  expect(soundKey("Synth-pop")).toBe(soundKey("synthpop"));
  expect(soundKey("música mexicana")).toBe(soundKey("musica mexicana"));
});

it("keeps different sounds apart", () => {
  const names = ["blues", "r&b", "latin r&b", "bass", "corrido", "corridos bélicos", "trap", "trap latino", "emo"];
  expect(new Set(names.map(soundKey)).size).toBe(names.length);
});
