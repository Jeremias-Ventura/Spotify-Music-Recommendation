/**
 * Turns an album cover into the four colours behind the page. Works on plain pixels, so it
 * runs anywhere. Colours are compared in OKLab, where equal distances look equally different.
 */

/** base: the dark page colour. primary: top left. secondary: right. accent: bottom left. */
export type Palette = { base: string; primary: string; secondary: string; accent: string };

/** For songs without a cover, or one that can't be read. */
export const NEUTRAL: Palette = { base: "#121214", primary: "#7d7d88", secondary: "#5f6070", accent: "#a5a3a8" };

type Lab = [l: number, a: number, b: number];
type Lch = { l: number; c: number; h: number };
/** share: how much of the cover is about this hue. */
type Shade = Lch & { share: number };

/** How far a pixel counts towards nearby hues, in degrees. */
const SPREAD = 14;
const STEP = 3;
/** Anything smaller than this is a detail, not one of the cover's colours. */
const LEAST_SHARE = 0.012;
/** Below this a colour reads as grey. Dark colours can't be as strong, so they only need enough for their brightness. */
const COLORFUL = 0.035;
const isColorful = ({ l, c }: Lch) => l > 0.12 && (c >= COLORFUL || (c >= 0.014 && c / l >= 0.055));
/** A cover with less colour than this is treated as black and white. */
const LEAST_COLOR = 0.06;
/** Hues closer than this look like one colour. The glow beside the main one needs to be further away. */
const DISTINCT = 22;
const CONTRASTING = 40;
/** How strong each glow is behind the nearest text. A chosen chip adds a fifth white on top. */
const BEHIND_TEXT = { primary: 0.34, secondary: 0.42 };
const CHIP = 0.2;
const READABLE = 4.5;

const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const toGamma = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);

function toLab(red: number, green: number, blue: number): Lab {
  const [r, g, b] = [red, green, blue].map((v) => toLinear(v / 255));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

const polar = ([l, a, b]: Lab): Lch => ({ l, c: Math.hypot(a, b), h: ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360 });

function toRgb({ l: light, c, h }: Lch): number[] {
  const a = c * Math.cos((h * Math.PI) / 180);
  const b = c * Math.sin((h * Math.PI) / 180);
  const l = (light + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (light - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (light - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

/** Colours too strong for a screen are softened, which keeps their hue. */
function toHex(color: Lch): string {
  let { c } = color;
  while (c > 0 && toRgb({ ...color, c }).some((v) => v < -0.0005 || v > 1.0005)) c = Math.max(0, c - 0.004);
  return hexOf(toRgb({ ...color, c }).map((v) => 255 * toGamma(Math.min(1, Math.max(0, v)))));
}

const hexOf = (rgb: number[]) => `#${rgb.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;
const rgbOf = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

export const toLch = (hex: string): Lch => {
  const [r, g, b] = rgbOf(hex);
  return polar(toLab(r, g, b));
};

/** What `top` looks like at this strength over `under`. */
export function layer(top: string, strength: number, under: string): string {
  const below = rgbOf(under);
  return hexOf(rgbOf(top).map((v, i) => v * strength + below[i] * (1 - strength)));
}

/** WCAG contrast between two colours, from 1 to 21. */
export function contrast(a: string, b: string): number {
  const [x, y] = [a, b].map((hex) => {
    const [red, green, blue] = rgbOf(hex).map((v) => toLinear(v / 255));
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  });
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

const hueGap = (a: number, b: number) => {
  const gap = Math.abs(a - b) % 360;
  return Math.min(gap, 360 - gap);
};
const clamp = (v: number, low: number, high: number) => Math.min(high, Math.max(low, v));
/** 1 when the hues match, 0 when they are opposite. */
const near = (hue: number, target: number) => (1 + Math.cos(((hue - target) * Math.PI) / 180)) / 2;

/**
 * The cover's average colour around each hue. Every pixel counts a little towards its
 * neighbours, so a few different pixels never change the answer much.
 */
function shadesOf(pixels: Lch[], total: number): Shade[] {
  const shades: Shade[] = [];
  for (let h = 0; h < 360; h += STEP) {
    let count = 0;
    let l = 0;
    let c = 0;
    for (const pixel of pixels) {
      const pull = Math.exp(-0.5 * (hueGap(pixel.h, h) / SPREAD) ** 2);
      count += pull;
      l += pixel.l * pull;
      c += pixel.c * pull;
    }
    if (count / total >= LEAST_SHARE) shades.push({ l: l / count, c: c / count, h, share: count / total });
  }
  return shades;
}

/** Strong colours matter more than large areas of a weak one. */
const weight = (shade: Shade) => Math.sqrt(shade.share) * shade.c;
const best = (shades: Shade[], score: (s: Shade) => number): Shade | undefined =>
  shades.reduce<Shade | undefined>((top, shade) => (!top || score(shade) > score(top) ? shade : top), undefined);

/** What counts as cool: between blue and violet. */
const BLUE = 275;
const GOLD = 85;
const YELLOW = 108;

/** Moves a hue towards another, by no more than `most` degrees. */
function towards(hue: number, target: number, most: number): number {
  const turn = ((target - hue + 540) % 360) - 180;
  return (hue + clamp(turn, -most, most) + 360) % 360;
}

/** Darkens a glow just enough for white text on a chosen chip to stay readable. */
function readable(glow: Lch, strength: number, base: string): string {
  let hex = toHex(glow);
  for (let l = glow.l; l > 0.3 && contrast("#ffffff", layer("#ffffff", CHIP, layer(hex, strength, base))) < READABLE; l -= 0.01) {
    hex = toHex({ ...glow, l });
  }
  return hex;
}

/** pixels: red, green, blue and opacity for each, as a canvas gives them. */
export function paletteFrom(pixels: ArrayLike<number>): Palette {
  const seen: Lch[] = [];
  for (let i = 0; i + 3 < pixels.length; i += 4) {
    if (pixels[i + 3] > 127) seen.push(polar(toLab(pixels[i], pixels[i + 1], pixels[i + 2])));
  }
  if (seen.length === 0) return NEUTRAL;

  const colorful = seen.filter(isColorful);
  const finish = (primary: Lch, secondary: Lch, accent: Lch, base: Lch): Palette => {
    const under = toHex(base);
    return {
      base: under,
      primary: readable(primary, BEHIND_TEXT.primary, under),
      secondary: readable(secondary, BEHIND_TEXT.secondary, under),
      accent: toHex(accent),
    };
  };

  const main = best(shadesOf(colorful, seen.length), weight);
  if (!main || colorful.length / seen.length < LEAST_COLOR) {
    const light = clamp(seen.reduce((sum, p) => sum + p.l, 0) / seen.length + 0.3, 0.6, 0.76);
    const grey = (l: number) => ({ l, c: 0.004, h: 285 });
    return finish(grey(light), grey(light - 0.18), grey(0.94), grey(0.19));
  }

  // The cooler of the remaining colours goes on the right, and the warmer one at the bottom.
  const others = colorful.filter((p) => hueGap(p.h, main.h) >= DISTINCT);
  const cool = best(
    shadesOf(others, seen.length).filter((s) => hueGap(s.h, main.h) >= CONTRASTING && near(s.h, BLUE) > near(main.h, BLUE)),
    (s) => weight(s) * near(s.h, BLUE) ** 2,
  );
  const warm = best(
    shadesOf(others.filter((p) => !cool || hueGap(p.h, cool.h) >= DISTINCT), seen.length)
      .filter((s) => hueGap(s.h, main.h) >= DISTINCT && near(s.h, GOLD) > near(main.h, GOLD) && (!cool || hueGap(s.h, cool.h) >= DISTINCT)),
    (s) => weight(s) * s.l * near(s.h, GOLD) ** 2,
  );
  // When there is no such colour, the main one is shifted. Yellow turns green or beige quickly, so it barely moves.
  const swing = hueGap(main.h, YELLOW) < 20 ? 6 : 30;

  const primary = { l: clamp(main.l, 0.64, 0.8), c: clamp(main.c * 1.3, main.c < COLORFUL ? 0.075 : 0.12, 0.21), h: main.h };
  // Leaning a little towards the main colour keeps the two in the same mood.
  const secondary = cool
    ? { l: clamp(cool.l, 0.54, 0.72), c: clamp(cool.c * 1.3, primary.c * 0.8, 0.19), h: towards(cool.h, main.h, 14) }
    : { l: primary.l - 0.12, c: primary.c * 0.85, h: towards(main.h, BLUE, swing) };
  const accent = warm
    ? { l: clamp(warm.l, 0.76, 0.9), c: clamp(warm.c * 1.2, primary.c * 0.6, 0.17), h: warm.h }
    : { l: clamp(primary.l + 0.12, 0.76, 0.92), c: primary.c * 0.8, h: towards(main.h, GOLD, swing) };
  return finish(primary, secondary, accent, { l: 0.225, c: 0.035, h: towards(primary.h, secondary.h, 40) });
}
