/** Works out what language a song is sung in from its most common small words. */

/** also: a second language with a real share of the words. */
export type Language = { main: string; also?: string };

/** Words that appear in almost any text. Each language needs enough of its own to tell it from its neighbours. */
const COMMON: Record<string, string> = {
  es: "que de la el en y no me te se mi tu un una con por como lo si pa yo ya está eres cuando porque más todo nada esta quiero sin los las del al es ella",
  en: "the you i to and a it me my in that of is on for your be we with what this don't i'm it's so just all but do know like when was",
  pt: "que não eu você de o a e meu minha pra com um uma mas se quando seu sua mais tudo ela ele muito tá é são",
  fr: "je tu le la les de et est pas que un une dans mon ma pour j'ai c'est des moi sur qui on mais avec toi",
  it: "che di non il la mi ti è un una sono per con ma come se più io te lo del nel quando",
  de: "ich du und die der das nicht ist ein eine mir mich dich mit es in den wir so was auf wie nur",
};
const WORDS = Object.entries(COMMON).map(([code, words]) => [code, new Set(words.split(" "))] as const);
const SCRIPTS: [string, RegExp][] = [["ko", /\p{Script=Hangul}/gu], ["ja", /[\p{Script=Hiragana}\p{Script=Katakana}]/gu],
  ["zh", /\p{Script=Han}/gu], ["ru", /\p{Script=Cyrillic}/gu], ["ar", /\p{Script=Arabic}/gu], ["hi", /\p{Script=Devanagari}/gu]];

const FEWEST_WORDS = 15;
const FEWEST_LETTERS = 12;
/** The share of small words that marks a language, and that a second one needs. Related languages share some. */
const LIKELY = 0.12;
const SECOND = 0.17;

export function languageOf(lyrics: string): Language | null {
  const text = lyrics.replace(/\[[^\]]*\]/g, " ").replace(/’/g, "'").toLowerCase();
  const letters = text.match(/\p{L}/gu)?.length ?? 0;
  for (const [code, script] of SCRIPTS) {
    const count = text.match(script)?.length ?? 0;
    if (count >= FEWEST_LETTERS && count / letters > 0.25) return { main: code };
  }
  const words = text.match(/[\p{L}']+/gu) ?? [];
  if (words.length < FEWEST_WORDS) return null;
  const [first, second] = WORDS
    .map(([code, common]) => ({ code, share: words.filter((w) => common.has(w)).length / words.length }))
    .sort((a, b) => b.share - a.share);
  if (first.share < LIKELY) return null;
  // Spanish, Portuguese, French and Italian share small words, so only an unrelated language counts as a mix.
  const mixed = second.share >= SECOND && (first.code === "en" || second.code === "en");
  return mixed ? { main: first.code, also: second.code } : { main: first.code };
}

const PLACES: Record<string, string> = {
  es: "Spain|Catalunya|Mexico|Argentina|Colombia|Chile|Peru|Puerto Rico|Cuba|Dominican Republic|Venezuela|Ecuador|Uruguay|Paraguay|Bolivia|Panama|Costa Rica|Guatemala|Honduras|El Salvador|Nicaragua",
  en: "United States|United Kingdom|England|Scotland|Wales|Ireland|Canada|Australia|New Zealand|Jamaica",
  pt: "Brazil|Portugal", fr: "France", it: "Italy", ko: "South Korea", ja: "Japan",
};
const FROM = new Map(Object.entries(PLACES).flatMap(([code, places]) => places.split("|").map((place) => [place, code] as const)));

/** A likely language for artists from a place. Left out where many sing in another one. */
export const languageOfPlace = (place?: string | null): string | undefined => (place ? FROM.get(place) : undefined);

/** 1 for the same main language, 0 for none in common. */
export function sameLanguage(a: Language, b: Language): number {
  if (a.main === b.main) return 1;
  return a.also === b.main || a.main === b.also ? 0.6 : 0;
}

const names = new Intl.DisplayNames(["en"], { type: "language" });
export const nameOfLanguage = (code: string): string => names.of(code) ?? code;
