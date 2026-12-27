import { describe, expect, it } from "vitest";
import { languageOf, languageOfPlace, nameOfLanguage, sameLanguage } from "@/lib/matching/language";

// Made-up lines, not from real songs.
const spanish = "yo no sé si tú me quieres pero no puedo dormir cuando la noche es larga y el mar está solo con la luna";
const english = "i do not know if you want me but the night is long and all of the sea is alone with the moon for you";

describe("languageOf", () => {
  it("tells common languages apart", () => {
    expect(languageOf(spanish)?.main).toBe("es");
    expect(languageOf(english)?.main).toBe("en");
    expect(languageOf("eu não sei se você me quer mas a noite é muito longa e o mar está só com a lua quando tudo dorme")?.main).toBe("pt");
    expect(languageOf("je ne sais pas si tu es dans la nuit avec moi mais le ciel est sur la mer et je pense que c'est toi")?.main).toBe("fr");
  });

  it("recognises other writing systems", () => {
    expect(languageOf("나는 너를 사랑해 밤이 길어서 잠이 오지 않아 달빛이 바다 위에 있어")?.main).toBe("ko");
    expect(languageOf("わたしはあなたのことをずっと夜の海で考えているから眠れない")?.main).toBe("ja");
  });

  it("notes a second language when a song mixes two", () => {
    expect(languageOf(`${spanish} ${spanish} ${english}`)).toEqual({ main: "es", also: "en" });
    expect(languageOf(spanish)?.also).toBeUndefined();
  });

  it("doesn't guess from too little, or from sounds that aren't words", () => {
    expect(languageOf("la la la")).toBeNull();
    expect(languageOf("")).toBeNull();
    expect(languageOf("oooh yeah hey ".repeat(12))).toBeNull();
  });

  it("ignores section labels", () => {
    expect(languageOf(`[Verse one: the you and it is on for me]\n${spanish}\n[Chorus: you and me and the all of it]`)).toEqual({ main: "es" });
  });
});

it("guesses a language from where an artist is from, only where one is likely", () => {
  expect(languageOfPlace("Spain")).toBe("es");
  expect(languageOfPlace("Puerto Rico")).toBe("es");
  expect(languageOfPlace("United States")).toBe("en");
  expect(languageOfPlace("Germany")).toBeUndefined();
  expect(languageOfPlace(null)).toBeUndefined();
});

it("compares languages, with part credit for songs that mix them", () => {
  expect(sameLanguage({ main: "es" }, { main: "es", also: "en" })).toBe(1);
  expect(sameLanguage({ main: "es" }, { main: "en", also: "es" })).toBeGreaterThan(0);
  expect(sameLanguage({ main: "es" }, { main: "en", also: "es" })).toBeLessThan(1);
  expect(sameLanguage({ main: "es" }, { main: "en" })).toBe(0);
});

it("names languages", () => expect(nameOfLanguage("es")).toBe("Spanish"));
