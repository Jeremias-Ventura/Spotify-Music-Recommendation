import { describe, expect, it } from "vitest";
import { isOtherVersion, normalizeTitle, sameSong } from "@/lib/matching/text";

describe("normalizeTitle", () => {
  it("ignores version notes and featured artists", () => {
    const plain = normalizeTitle("Nights");
    for (const title of [
      "Nights - 2011 Remaster",
      "Nights - Remastered 2011",
      "Nights (feat. X)",
      "Nights [ft. X]",
      "Nights feat. X",
      "Nights (Remastered)",
      "NIGHTS",
    ]) {
      expect(normalizeTitle(title), title).toBe(plain);
    }
  });

  it("ignores punctuation, spacing and accents", () => {
    expect(normalizeTitle("Weird Fishes / Arpeggi")).toBe(normalizeTitle("Weird Fishes/Arpeggi"));
    expect(normalizeTitle("DESPECHÁ")).toBe(normalizeTitle("Despecha"));
    expect(normalizeTitle("Don’t")).toBe(normalizeTitle("Don't"));
  });

  it("keeps different recordings apart", () => {
    expect(normalizeTitle("Nights (Live)")).not.toBe(normalizeTitle("Nights"));
    expect(normalizeTitle("Nights (Adieu flip)")).not.toBe(normalizeTitle("Nights"));
    expect(normalizeTitle("Interview, Part 2")).not.toBe(normalizeTitle("Interview, Part 1"));
  });

  it("never turns a title into nothing", () => {
    expect(normalizeTitle("солнце")).not.toBe("");
    expect(normalizeTitle("夜に駆ける")).not.toBe("");
    expect(normalizeTitle("???")).not.toBe("");
    expect(normalizeTitle("(feat. X)")).not.toBe("");
  });
});

describe("versions that are not the original recording", () => {
  it.each([
    "Song - Live 1972; Remaster",
    "Song - Live at Wembley / 2011 Remaster",
    "Song (Live at Leeds, 2009 Remaster)",
    "Song (2011 Remix / Remastered)",
    "Song feat. X - Skrillex Remix",
    "Song ft. X (Live)",
    "Song - Live - 2011 Remaster",
  ])("keeps %s apart", (title) => {
    expect(normalizeTitle(title)).not.toBe("song");
  });

  it("still ignores a plain remaster after a featured artist", () => {
    expect(normalizeTitle("Song feat. X - 2011 Remaster")).toBe("song");
    expect(normalizeTitle("Song - 2011 Remastered Version")).toBe("song");
  });
});

describe("sameSong", () => {
  it("accepts the same song when they share a credited artist", () => {
    expect(
      sameSong(
        { title: "See You Again (feat. Kali Uchis)", artists: ["Tyler, The Creator", "Kali Uchis"] },
        { title: "See You Again", artists: ["Tyler, The Creator"] },
      ),
    ).toBe(true);
    expect(sameSong({ title: "PROVENZA", artists: ["KAROL G"] }, { title: "Provenza", artists: ["Karol G"] })).toBe(true);
  });

  it.each([
    ["Bolden", "Playboi Carti"],
    ["Drake", "Drake Bell"],
    ["Earth", "Earth, Wind & Fire"],
    ["Tyler", "Tyler, The Creator"],
    ["Iron", "Iron & Wine"],
    ["Clairo", ""],
  ])("refuses the same title by %s and %s", (a, b) => {
    expect(sameSong({ title: "Song", artists: [a] }, { title: "Song", artists: [b] })).toBe(false);
  });

  it("does not treat two missing artists as a match", () => {
    expect(sameSong({ title: "Song", artists: [""] }, { title: "Song", artists: [""] })).toBe(false);
  });
});

describe("isOtherVersion", () => {
  it.each(["Song (Pete Rock remix)", "Song - En vivo", "Song (sped up)", "Song [Live 1982]", "Intro", "Interlude", "Song (interlude)"])(
    "is true for %s",
    (title) => expect(isOtherVersion(title)).toBe(true),
  );
  it.each(["Live Forever", "Song (feat. X)", "Mixed Feelings", "Song - 2011 Remaster", "Me activo"])(
    "is false for %s",
    (title) => expect(isOtherVersion(title)).toBe(false),
  );
});
