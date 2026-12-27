import { NEUTRAL, paletteFrom, type Palette } from "./palette";

/** Halved each time, so every pixel is blended in. Shrinking in one go skips most of them and muddies the colours. */
const SIZES = [192, 96, 48];
const known = new Map<string, Promise<Palette>>();

async function read(cover: string): Promise<Palette> {
  const image = new Image();
  // Without this the browser won't let the page look at the pixels.
  image.crossOrigin = "anonymous";
  image.src = cover;
  await image.decode();
  let from: HTMLImageElement | HTMLCanvasElement = image;
  let pixels: ArrayLike<number> = [];
  for (const size of SIZES) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return NEUTRAL;
    context.imageSmoothingQuality = "high";
    context.drawImage(from, 0, 0, size, size);
    from = canvas;
    if (size === SIZES.at(-1)) pixels = context.getImageData(0, 0, size, size).data;
  }
  return paletteFrom(pixels);
}

/** A cover's colours, worked out once. Covers that can't be read get neutral ones, and are tried again next time. */
export function coverColors(cover: string | null): Promise<Palette> {
  if (!cover) return Promise.resolve(NEUTRAL);
  let colors = known.get(cover);
  if (!colors) {
    colors = read(cover).catch(() => {
      known.delete(cover);
      return NEUTRAL;
    });
    known.set(cover, colors);
  }
  return colors;
}
