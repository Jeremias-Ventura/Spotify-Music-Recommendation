import type { Palette } from "./palette";

/** One soft light. box: left, top, width and height, as percentages of the screen. */
type Glow = { color: string; strength: number; box: [number, number, number, number] };
/** Everything behind the page. A new key means a new background to fade to. */
export type Scene = { key: string; base: string; glows: Glow[] };

/** Positions are copied from the Figma frames, which are 1440 by 1024. */
const box = (left: number, top: number, width: number, height: number): Glow["box"] => [
  (left / 1440) * 100, (top / 1024) * 100, (width / 1440) * 100, (height / 1024) * 100,
];

export function songScene(key: string, { base, primary, secondary, accent }: Palette): Scene {
  return {
    key,
    base,
    glows: [
      { color: primary, strength: 0.46, box: box(-635, -530, 1730, 1230) },
      { color: secondary, strength: 0.42, box: box(535, -300, 1410, 1640) },
      { color: accent, strength: 0.24, box: box(-535, 575, 1490, 1010) },
      { color: "#07090e", strength: 0.65, box: box(-20, 190, 1460, 1240) },
    ],
  };
}

/** The colours in the Figma home screen, used until the covers have been read. */
const HOME = ["#69e7bf", "#fb546c", "#ff893c", "#8799d0"];

/** One light for each of the four covers on the home screen. */
export function homeScene(key: string, colors: string[] = []): Scene {
  const spots: [number, Glow["box"]][] = [
    [0.17, box(-615, -570, 1570, 1320)],
    [0.14, box(380, -495, 1480, 1010)],
    [0.105, box(750, 140, 1360, 1400)],
    [0.08, box(-475, 545, 1350, 1050)],
  ];
  return {
    key,
    base: "#121214",
    glows: spots.map(([strength, place], i) => ({ color: colors[i] ?? HOME[i], strength, box: place })),
  };
}
