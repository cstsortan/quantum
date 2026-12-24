// The picture to share: the machine as it is now, 1080 by 1920, the size of a story.
import { ball, threads } from './balls.ts';
import { columns, type Circuit } from './circuit.ts';
import { FONT, paint, type Look } from './field.ts';
import { spanOf, type Gate } from './gates.ts';
import type { Insight, View } from './machine.ts';

export interface Shot { title: string; line: string; view: View; look: Look; circuit: Circuit | null; insight: Insight | null }
const INK = '#20170a', W = 1080, H = 1920;

export async function picture(s: Shot): Promise<File> {
  const c = document.createElement('canvas'), x = c.getContext('2d')!;
  c.width = W; c.height = H;
  x.fillStyle = '#f4b41a'; x.fillRect(0, 0, W, H);
  const light = x.createRadialGradient(300, 200, 100, 540, 900, 1500);
  light.addColorStop(0, 'rgb(255 220 130 / 0.75)'); light.addColorStop(1, 'rgb(214 140 0 / 0.5)');
  x.fillStyle = light; x.fillRect(0, 0, W, H);
  const text = (t: string, y: number, size: number, weight: number, colour = INK, wide = 940) => { x.fillStyle = colour; x.textAlign = 'left'; x.textBaseline = 'alphabetic'; do x.font = `${weight} ${size}px ${FONT}`; while (x.measureText(t).width > wide && size-- > 20); x.fillText(t, 70, y); };
  // The top 250 and the bottom 300 pixels hold nothing that matters: story apps put their own buttons there.
  const [first, second] = s.title.split('\n');
  if (second) { text(first, 262, 84, 760); text(second, 346, 84, 760); } else text(first, 330, 84, 760);
  text(s.line, second ? 410 : 398, 42, 500);
  const small = s.circuit && s.circuit.n <= 5 && columns(s.circuit) > 0 && columns(s.circuit) <= 14 ? s.circuit : null, tall = small ? 860 : 1010, top = 450;
  x.fillStyle = '#c98600'; x.beginPath(); x.roundRect(62, top - 8, 956, tall + 16, 78); x.fill();
  x.fillStyle = '#000'; x.beginPath(); x.roundRect(70, top, 940, tall, 70); x.fill();
  x.save(); x.beginPath(); x.roundRect(70, top, 940, tall, 70); x.clip();
  const chart = s.look.across === undefined ? 0 : 1; // room for the names of rows and columns
  paint(x, 100 + chart * 50, top + 30 + chart * 10, 880 - chart * 80, tall - 60 - chart * 50, s.view, s.look);
  x.restore();
  let y = top + tall + 40;
  if (small) y = drawn(x, small, s.insight, y) + 20;
  text('quantum.tsortanidis.app', Math.max(y + 60, 1560), 58, 720);
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.93));
  if (!blob) throw new Error('no picture');
  return new File([blob], 'quantum-computer-in-your-pocket.jpg', { type: 'image/jpeg' });
}

/** The circuit as a diagram. Returns where it ends. */
function drawn(x: CanvasRenderingContext2D, c: Circuit, i: Insight | null, top: number): number {
  const row = Math.min(82, 280 / c.n), left = 190, col = Math.min(96, (W - 70 - left - 20) / columns(c)), y = (w: number) => top + (w + 0.5) * row, box = Math.min(row, col) * 0.8;
  x.fillStyle = '#000'; x.beginPath(); x.roundRect(70, top, 100, c.n * row, 26); x.fill();
  const at = Array.from({ length: c.n }, (_, w): [number, number] => [128, y(w)]), r = Math.min(30, row * 0.4);
  if (i?.balls.length === c.n) { threads(x, at, r, i.shared, 2.2, 26); at.forEach(([u, v], w) => ball(x, u, v, r, i.balls[w], 2)); }
  x.strokeStyle = '#7d5000'; x.lineWidth = 5;
  for (let w = 0; w < c.n; w++) { x.beginPath(); x.moveTo(170, y(w)); x.lineTo(W - 70, y(w)); x.stroke(); }
  x.textAlign = 'center'; x.textBaseline = 'middle';
  const seen = new Set<number>();
  for (const g of c.gates) {
    if (g.kind === 'FLIP') { if (seen.has(g.col)) continue; seen.add(g.col); }
    const cx = left + (g.col + 0.5) * col, [a, b] = spanOf(g);
    x.strokeStyle = INK; x.lineWidth = 6; x.beginPath(); x.moveTo(cx, y(a)); x.lineTo(cx, y(b)); x.stroke();
    x.fillStyle = INK; for (const w of g.controls) { x.beginPath(); x.arc(cx, y(w), box * 0.2, 0, 7); x.fill(); }
    const tile = (w: number, h: number, words: string) => { x.fillStyle = '#fff8e4'; x.beginPath(); x.roundRect(cx - box / 2, y(w) - box / 2, box, box + (h - 1) * row, 14); x.fill(); x.fillStyle = INK; x.font = `700 ${box * (words.length > 2 ? 0.34 : 0.56)}px ${FONT}`; x.fillText(words, cx, y(w) + ((h - 1) * row) / 2 + 2); };
    if (g.kind === 'SWAP') { x.font = `500 ${box * 0.9}px ${FONT}`; x.fillText('×', cx, y(g.wire)); x.fillText('×', cx, y(g.other!)); }
    else if (g.kind === 'X' && g.controls.length) { x.fillStyle = '#fff8e4'; x.beginPath(); x.arc(cx, y(g.wire), box * 0.42, 0, 7); x.fill(); x.stroke(); x.beginPath(); x.moveTo(cx - box * 0.42, y(g.wire)); x.lineTo(cx + box * 0.42, y(g.wire)); x.moveTo(cx, y(g.wire) - box * 0.42); x.lineTo(cx, y(g.wire) + box * 0.42); x.stroke(); }
    else tile(g.wire, g.size ?? 1, name(g));
  }
  return top + c.n * row;
}
const name = (g: Gate) => (g.kind === 'FLIP' ? 'Rule' : g.kind === 'TIMES' ? `×${g.number}` : g.kind[0] === 'R' ? `R${g.kind[1].toLowerCase()}` : g.kind);
