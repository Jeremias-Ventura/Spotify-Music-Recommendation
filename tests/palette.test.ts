import { describe, expect, it } from "vitest";
import resized from "./fixtures/bill-resized.json";
import covers from "./fixtures/covers.json";
import { contrast, layer, NEUTRAL, paletteFrom, toLch, type Palette } from "@/lib/background/palette";

/** Small samples of the six covers on the Figma board, as red, green, blue, opacity. */
const pixels = (name: keyof typeof covers) => decode(covers[name]);
function decode(sample: string): Uint8ClampedArray {
  const rgb = Buffer.from(sample, "base64");
  const all = new Uint8ClampedArray((rgb.length / 3) * 4);
  for (let i = 0; i < rgb.length / 3; i++) all.set([rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2], 255], i * 4);
  return all;
}
const filled = (...colors: number[][]) =>
  new Uint8ClampedArray(Array.from({ length: 400 }, (_, i) => colors[Math.floor((i * colors.length) / 400)]).flat());

const apart = (a: string, b: string) => {
  const gap = Math.abs(toLch(a).h - toLch(b).h) % 360;
  return Math.min(gap, 360 - gap);
};

/** What the board shows for each colourful cover. */
const BOARD: [keyof typeof covers, Palette][] = [
  ["sunset", { base: "#301121", primary: "#ff5245", secondary: "#bf89f4", accent: "#ffb217" }],
  ["garden", { base: "#0f2018", primary: "#73a249", secondary: "#278364", accent: "#edd4a0" }],
  ["stripes", { base: "#2a0d15", primary: "#f05134", secondary: "#c3356b", accent: "#f29f39" }],
  ["gorilla", { base: "#171804", primary: "#c8cc09", secondary: "#858913", accent: "#ffff32" }],
  ["bill", { base: "#0b2024", primary: "#60d6a6", secondary: "#2889a6", accent: "#d0b84a" }],
];
const ALL = ["silver", ...BOARD.map(([name]) => name)] as (keyof typeof covers)[];

describe("paletteFrom", () => {
  it.each(BOARD)("gives %s the same family of colours as the board", (name, want) => {
    const got = paletteFrom(pixels(name));
    expect(apart(got.primary, want.primary), `primary ${got.primary}`).toBeLessThan(30);
    expect(apart(got.secondary, want.secondary), `secondary ${got.secondary}`).toBeLessThan(40);
    expect(apart(got.accent, want.accent), `accent ${got.accent}`).toBeLessThan(40);
  });

  it("keeps a black and white cover grey", () => {
    const got = paletteFrom(pixels("silver"));
    for (const color of Object.values(got)) expect(toLch(color).c, color).toBeLessThan(0.02);
  });

  it("brings out the colour in a dull, dark cover", () => {
    expect(toLch(paletteFrom(pixels("garden")).primary).c).toBeGreaterThan(0.09);
  });

  it("finds the green in a cover that is nearly black", () => {
    // The main colours of Smino's "Pudgy".
    const got = paletteFrom(filled([36, 45, 38, 255], [36, 45, 38, 255], [51, 60, 50, 255], [20, 26, 25, 255], [78, 78, 59, 255], [74, 94, 103, 255]));
    expect(toLch(got.primary).c).toBeGreaterThan(0.06);
    expect(toLch(got.primary).h).toBeGreaterThan(100);
    expect(toLch(got.primary).h).toBeLessThan(230);
  });

  it("leaves a faintly tinted black and white photo grey", () => {
    const got = paletteFrom(filled([60, 59, 57, 255], [140, 139, 136, 255], [215, 214, 210, 255]));
    expect(toLch(got.primary).c).toBeLessThan(0.02);
  });

  it("keeps the base dark whatever the cover", () => {
    for (const name of ALL) expect(toLch(paletteFrom(pixels(name)).base).l, name).toBeLessThan(0.26);
    expect(toLch(paletteFrom(filled([255, 255, 255, 255])).base).l).toBeLessThan(0.26);
  });

  it("tells the glows apart by hue or brightness", () => {
    for (const name of ALL) {
      const { primary, secondary, accent } = paletteFrom(pixels(name));
      for (const [x, y] of [[primary, secondary], [primary, accent]]) {
        expect(Math.abs(toLch(x).l - toLch(y).l) > 0.07 || apart(x, y) > 20, `${name}: ${x} and ${y}`).toBe(true);
      }
    }
  });

  it("keeps white text readable on a chosen chip, over either glow", () => {
    const extremes = [filled([255, 255, 255, 255]), filled([0, 255, 255, 255]), filled([255, 255, 0, 255], [0, 255, 0, 255])];
    for (const cover of [...ALL.map(pixels), ...extremes]) {
      const p = paletteFrom(cover);
      for (const [glow, strength] of [[p.primary, 0.34], [p.secondary, 0.42]] as const) {
        expect(contrast("#ffffff", layer("#ffffff", 0.2, layer(glow, strength, p.base))), glow).toBeGreaterThanOrEqual(4.5);
        // The softer white used for small text, on a chip that isn't chosen.
        const chip = layer("#ffffff", 0.03, layer(glow, strength, p.base));
        expect(contrast(layer("#ffffff", 0.78, chip), chip), `soft on ${glow}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("gives real colours for all black and all white covers", () => {
    for (const cover of [filled([0, 0, 0, 255]), filled([255, 255, 255, 255])]) {
      for (const color of Object.values(paletteFrom(cover))) expect(color).toMatch(/^#[0-9a-f]{6}$/);
    }
  });

  it("does not let a speck of colour take over a grey cover", () => {
    const cover = filled([120, 120, 120, 255]);
    cover.set([255, 0, 0, 255], 0);
    expect(toLch(paletteFrom(cover).primary).c).toBeLessThan(0.02);
  });

  it("uses neutral colours when there is nothing to read", () => {
    expect(paletteFrom(new Uint8ClampedArray())).toEqual(NEUTRAL);
    expect(paletteFrom(filled([255, 0, 0, 0]))).toEqual(NEUTRAL);
  });

  it("gives B.I.L.L. its blue however the browser shrinks the cover", () => {
    for (const [method, sample] of Object.entries(resized)) {
      const { secondary } = paletteFrom(decode(sample));
      expect(apart(secondary, "#2889a6"), `${method}: ${secondary}`).toBeLessThan(15);
    }
  });

  it("keeps the same colour family when a third of the pixels are missing", () => {
    for (const name of ALL.filter((n) => n !== "silver")) {
      const whole = paletteFrom(pixels(name));
      for (const start of [0, 1, 2]) {
        const some = pixels(name);
        for (let i = start; i < some.length / 4; i += 3) some[i * 4 + 3] = 0;
        const part = paletteFrom(some);
        for (const role of ["primary", "secondary", "accent"] as const) {
          expect(apart(whole[role], part[role]), `${name} ${role}: ${whole[role]} and ${part[role]}`).toBeLessThan(30);
        }
      }
    }
  });

  it("gives the same answer every time", () => {
    expect(paletteFrom(pixels("bill"))).toEqual(paletteFrom(pixels("bill")));
  });
});
