// The colour of a phase: once round the circle of hues at one lightness, from Oklch.
// Blue is phase 0 (plus), orange is half a turn (minus): the pair most colour-blind people can tell apart.
export const hueOf = (turn: number) => 238 + turn * 360;

function rgb(l: number, c: number, h: number): [number, number, number] {
  const a = c * Math.cos((h * Math.PI) / 180), b = c * Math.sin((h * Math.PI) / 180);
  const [L, M, S] = [l + 0.3963377774 * a + 0.2158037573 * b, l - 0.1055613458 * a - 0.0638541728 * b, l - 0.0894841775 * a - 1.291485548 * b].map((x) => x ** 3);
  const linear = [4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S, -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S, -0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S];
  return linear.map((x) => Math.round(255 * Math.min(1, Math.max(0, x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055)))) as [number, number, number];
}

/** 256 colours, once round, three bytes each. */
export const WHEEL = new Uint8Array(768);
for (let k = 0; k < 256; k++) {
  const h = hueOf(k / 256);
  // Orange and green can carry a little more light and colour than blue and pink.
  WHEEL.set(rgb(0.77 + 0.03 * Math.cos(((h - 90) * Math.PI) / 180), 0.165, h), 3 * k);
}
export const CSS = Array.from({ length: 256 }, (_, k) => `rgb(${WHEEL[3 * k]} ${WHEEL[3 * k + 1]} ${WHEEL[3 * k + 2]})`);
/** The colour of the phase of an amplitude. */
export const colourOf = (re: number, im: number) => CSS[Math.round((Math.atan2(im, re) / (2 * Math.PI)) * 256) & 255];
