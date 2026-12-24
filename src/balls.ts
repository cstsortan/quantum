// Each qubit on its own, as an arrow in a globe: up is 0, down is 1, sideways is a mix, and the
// direction round the equator is the phase, in the same colours as the bubbles. A qubit that is
// entangled has no state of its own, and its arrow shrinks. Threads join the qubits that share information.
import { colourOf } from './colour.ts';

type Arrow = [number, number, number];
/** Seen from a little above and a little to the side: x comes towards the viewer and left, y goes right, z is up. */
const flat = ([x, y, z]: Arrow): [number, number] => [0.913 * y - 0.408 * x, 0.252 * x + 0.113 * y - 0.961 * z];

export function ball(c: CanvasRenderingContext2D, x: number, y: number, r: number, arrow: Arrow, px: number, words = false) {
  const long = Math.min(1, Math.hypot(...arrow));
  c.save();
  c.translate(x, y);
  c.fillStyle = '#1d1a16'; c.beginPath(); c.arc(0, 0, r, 0, 7); c.fill();
  c.lineWidth = Math.max(1, r * 0.03);
  const ring = (f: (t: number) => Arrow, style: string) => { c.strokeStyle = style; c.beginPath(); for (let k = 0; k <= 48; k++) { const [u, v] = flat(f((k / 48) * 2 * Math.PI)); c[k ? 'lineTo' : 'moveTo'](u * r, v * r); } c.stroke(); };
  c.strokeStyle = '#8b8372'; c.beginPath(); c.arc(0, 0, r - c.lineWidth / 2, 0, 7); c.stroke();
  ring((t) => [Math.cos(t), Math.sin(t), 0], '#6d6657');
  if (words) { ring((t) => [Math.cos(t), 0, Math.sin(t)], '#3c382f'); ring((t) => [0, Math.cos(t), Math.sin(t)], '#3c382f'); }
  // The shorter the arrow, the more the globe fills with fog: what is known has moved out into the pair.
  if (long < 0.995) { c.fillStyle = `rgb(255 244 214 / ${0.5 * (1 - long)})`; c.beginPath(); c.arc(0, 0, r * (1 - long) * 0.92, 0, 7); c.fill(); }
  const [u, v] = flat(arrow), side = Math.hypot(arrow[0], arrow[1]);
  const colour = side > 0.02 ? colourOf(arrow[0], arrow[1]) : '#fff';
  if (long > 0.03) {
    c.strokeStyle = colour; c.fillStyle = colour; c.lineCap = 'round'; c.lineWidth = Math.max(2 * px, r * 0.09);
    c.beginPath(); c.moveTo(0, 0); c.lineTo(u * r * 0.86, v * r * 0.86); c.stroke();
    c.beginPath(); c.arc(u * r * 0.86, v * r * 0.86, Math.max(3.2 * px, r * 0.13), 0, 7); c.fill();
  } else { c.fillStyle = '#fff4d6'; c.beginPath(); c.arc(0, 0, Math.max(2 * px, r * 0.08), 0, 7); c.fill(); }
  c.restore();
}

/** Curves between qubits that share information: up to 2 bits, drawn as thickness. */
export function threads(c: CanvasRenderingContext2D, at: [number, number][], r: number, shared: number[][] | null, px: number, room: number) {
  if (!shared) return;
  c.save();
  c.lineCap = 'round';
  for (let i = 0; i < at.length; i++) for (let j = i + 1; j < at.length; j++) {
    const s = shared[i]?.[j] ?? 0;
    if (s < 0.01) continue;
    const [x, y] = at[i], [u, v] = at[j], out = Math.min(room, (room * (0.55 + 0.45 * (j - i))) / 1.6), wide = (0.8 + 2.4 * s) * px;
    for (const [w, a] of [[wide + 5 * px, 0.16], [wide, 0.35 + 0.65 * Math.min(1, s / 2)]]) {
      c.strokeStyle = `rgb(255 232 160 / ${a})`; c.lineWidth = w;
      c.beginPath(); c.moveTo(x - r * 0.86, y + r * 0.4); c.bezierCurveTo(x - r - out, y + r * 0.6, u - r - out, v - r * 0.6, u - r * 0.86, v - r * 0.4); c.stroke();
    }
  }
  c.restore();
}
