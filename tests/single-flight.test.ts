import { expect, it } from "vitest";
import { singleFlight } from "@/lib/single-flight";

it("runs once when called twice before finishing, so Save can't create two playlists", async () => {
  let runs = 0;
  const save = singleFlight(async () => {
    runs += 1;
    await new Promise((done) => setTimeout(done, 5));
    return runs;
  });
  expect(await Promise.all([save(), save()])).toEqual([1, 1]);
  expect(await save()).toBe(2);
});

it("can run again after a failure", async () => {
  let runs = 0;
  const save = singleFlight(async () => {
    runs += 1;
    if (runs === 1) throw new Error("no");
    return "saved";
  });
  await expect(save()).rejects.toThrow("no");
  expect(await save()).toBe("saved");
});

it("does not share a call that asks for something different", async () => {
  const save = singleFlight(async (songs: string[]) => songs.length);
  expect(await Promise.all([save(["a", "b"]), save(["a"])])).toEqual([2, 1]);
});
