// The window: every possible answer is a bubble. Its area is its chance, its colour (and hand) its
// phase. Chances add up to one, so all bubbles together always cover the same area.
import { colourOf } from './colour.ts';
import { SIDE, type View } from './machine.ts';

export const FONT = '"Saira Variable", "Saira", sans-serif';
export interface Look {
  /** Draw a ring round this answer. */
  ring?: number | null;
  /** How many of the qubits, from the top, run along the rows. Chosen to fit if left out. */
  across?: number;
  /** Pixels per CSS pixel. */
  scale: number;
  /** Words under the empty places. */
  labels?: boolean;
  /** Writes an answer. */
  name?: (k: number) => string;
}
interface Grid { cols: number; rows: number; cw: number; ch: number; x: number; y: number; w: number; h: number; full: number; across: number }
export interface Spot { k: number; x: number; y: number; r: number; p: number; re: number; im: number }

export const bits = (k: number, n: number) => k.toString(2).padStart(n, '0');

/** Where each answer lives. */
export function grid(n: number, W: number, H: number, across?: number): Grid {
  const c = across ?? split(n, W, H), cols = 2 ** c, rows = 2 ** (n - c), cw = W / cols, ch = H / rows;
  // Split by hand, the window is a chart: smaller bubbles let its pattern show.
  return { cols, rows, cw, ch, x: 0, y: 0, w: W, h: H, full: Math.min((across === undefined ? 0.31 : 0.125) * Math.sqrt(W * H), 0.44 * Math.min(W, H)), across: c };
}
/** How many qubits run along the rows, so that the places are as square as they can be. */
export function split(n: number, W: number, H: number): number {
  let best = Infinity, c = 0;
  for (let k = 0; k <= n; k++) { const off = Math.abs(Math.log((W / 2 ** k / H) * 2 ** (n - k))); if (off < best - 1e-9) { best = off; c = k; } }
  return c;
}

/** The upper wires choose the row, unless the split is given: then the upper wires run across. */
const cell = (g: Grid, k: number, given: boolean) => (given ? [k >> Math.log2(g.rows), k & (g.rows - 1)] : [k & (g.cols - 1), k >> g.across]);

/** Keeps a bubble inside the window. */
const wall = (s: Spot, g: Grid) => { s.x = Math.min(g.x + g.w - s.r, Math.max(g.x + s.r, s.x)); s.y = Math.min(g.y + g.h - s.r, Math.max(g.y + s.r, s.y)); };
/** Bubbles start at home and push each other and the walls until none overlap. There is always room. */
function settle(spots: Spot[], g: Grid) {
  const few = spots.length <= 64, big = spots.filter((s) => s.r > (few ? 0.01 * g.full : 0.5 * Math.min(g.cw, g.ch))).sort((a, b) => b.r - a.r).slice(0, 220), gap = g.full * 0.03;
  for (let round = 0; round < (few ? 160 : 40); round++) {
    let moved = 0;
    for (let i = 0; i < big.length; i++) for (let j = i + 1; j < big.length; j++) {
      const a = big[i], b = big[j], dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1e-6, over = a.r + b.r + gap - d;
      if (over <= 0) continue;
      const share = b.r ** 2 / (a.r ** 2 + b.r ** 2);
      // Pushed a little sideways too: two in one row could otherwise only push each other into the walls.
      const ux = dx / d - (0.25 * dy) / d, uy = dy / d + (0.25 * dx) / d;
      a.x -= ux * over * share; a.y -= uy * over * share; b.x += ux * over * (1 - share); b.y += uy * over * (1 - share);
      moved = Math.max(moved, over);
    }
    for (const s of big) wall(s, g);
    if (moved < 0.3) break;
  }
}

let sheet: HTMLCanvasElement | null = null;
const holes = new Map<string, HTMLCanvasElement>();
/** A black tile with a hole: laid over the picture it makes each square pixel a dot. */
function hole(W: number, H: number): HTMLCanvasElement {
  const w = Math.ceil(W), h = Math.ceil(H), key = `${w} ${h}`, old = holes.get(key);
  if (old) return old;
  const c = document.createElement('canvas'), x = c.getContext('2d')!;
  c.width = w; c.height = h;
  x.fillRect(0, 0, w, h);
  x.globalCompositeOperation = 'destination-out';
  x.beginPath(); x.roundRect(w * 0.06, h * 0.06, w * 0.88, h * 0.88, Math.min(w, h) * 0.4); x.fill();
  holes.set(key, c);
  return c;
}

/** Paints the state into a rectangle and returns where the bubbles went. */
export function paint(x: CanvasRenderingContext2D, X: number, Y: number, W: number, H: number, view: View, look: Look): Spot[] {
  const { n } = view, g = grid(n, W, H, look.across), given = look.across !== undefined, px = look.scale, name = look.name ?? ((k: number) => bits(k, n));
  x.save();
  x.translate(X, Y);
  let listed = 0;
  for (let i = 0; i < view.count; i++) listed += view.value[3 * i + 1] ** 2 + view.value[3 * i + 2] ** 2;
  // In a chart, bubbles say it better than thin strips. The picture is for what is too faint for them.
  const faint = given ? Math.min(1, Math.max(0, (0.97 - listed) * 6)) : 1;
  if (view.pixels && faint > 0) {
    x.save(); x.globalAlpha = faint; x.beginPath(); x.roundRect(g.x, g.y, g.w, g.h, given ? 0 : 16 * px); x.clip();
    sheet ??= document.createElement('canvas');
    // The picture is in the order of the index. Given a split, the index runs down the columns first, so it is turned.
    const w = given ? g.rows : g.cols, h = given ? g.cols : g.rows;
    if (sheet.width !== w || sheet.height !== h) { sheet.width = w; sheet.height = h; }
    sheet.getContext('2d')!.putImageData(new ImageData(view.pixels, w, h), 0, 0);
    x.imageSmoothingEnabled = g.cw < 1 || g.ch < 1;
    if (x.imageSmoothingEnabled) x.imageSmoothingQuality = 'high';
    if (given) { x.save(); x.translate(g.x, g.y); x.transform(0, 1, 1, 0, 0, 0); x.drawImage(sheet, 0, 0, g.h, g.w); x.restore(); } else x.drawImage(sheet, g.x, g.y, g.w, g.h);
    if (g.cw >= 4 && g.ch >= 4 && !given) { const p = x.createPattern(hole(g.cw, g.ch), 'repeat')!; p.setTransform(new DOMMatrix().translate(X, Y).scale(g.cw / Math.ceil(g.cw), g.ch / Math.ceil(g.ch))); x.save(); x.setTransform(1, 0, 0, 1, 0, 0); x.fillStyle = p; x.fillRect(X + g.x, Y + g.y, g.w, g.h); x.restore(); }
    x.restore();
  }
  const spots: Spot[] = [];
  for (let i = 0; i < view.count; i++) {
    const k = view.index[3 * i], re = view.value[3 * i + 1], im = view.value[3 * i + 2], p = re * re + im * im, [c, r] = cell(g, k, given);
    spots.push({ k, re, im, p, r: g.full * Math.sqrt(p), x: g.x + (c + 0.5) * g.cw, y: g.y + (r + 0.5) * g.ch });
  }
  const homes = n <= 6 && look.labels !== false ? spots.map((s) => ({ k: s.k, x: s.x, y: s.y, r: s.r })) : [];
  if (given) for (const s of spots) wall(s, g); else settle(spots, g); // on a chart the place is the message
  if (homes.length) { // the places, each with its name, unless a bubble carries it or lies over it
    x.textBaseline = 'alphabetic'; x.font = `500 ${13 * px}px ${FONT}`;
    const wide = x.measureText(name(0)).width, large = spots.filter((s) => s.r > 17 * px);
    homes.forEach((s) => {
      if (s.r < 1.6 * px) { x.fillStyle = '#6d6657'; x.beginPath(); x.arc(s.x, s.y, 1.6 * px, 0, 7); x.fill(); }
      const below = s.r + 18 * px < g.ch * 0.5 + 6 * px, beside = s.r + 8 * px + wide < g.cw * 0.5 + 8 * px;
      if (s.r > 17 * px || (below ? wide > g.cw * 0.94 : !beside)) return;
      const cx = below ? s.x : s.x + s.r + 5 * px + wide / 2, cy = below ? s.y + s.r + 11 * px : s.y;
      if (large.some((o) => Math.hypot(o.x - cx, o.y - cy) < o.r + 0.5 * wide)) return;
      x.fillStyle = '#b5ae9a'; x.textAlign = 'center'; x.fillText(name(s.k), cx, cy + 5 * px);
    });
  }
  spots.sort((a, b) => b.r - a.r);
  for (const s of spots) {
    if (s.r < 0.35 * px) continue;
    x.fillStyle = colourOf(s.re, s.im);
    x.beginPath(); x.arc(s.x, s.y, s.r, 0, 7); x.fill();
    if (s.r < (given ? 9 : 5) * px) continue;
    // The hand of the clock: straight up is phase 0, and it turns clockwise.
    const turn = Math.atan2(s.im, s.re), label = name(s.k), size = Math.min(s.r * 0.62, 46 * px, (s.r * 2.5) / label.length), named = s.r > 17 * px && label !== '' && size >= 12 * px, reach = named ? [0.72, 0.96] : [0, 0.9];
    x.strokeStyle = 'rgb(0 0 0 / 0.62)'; x.lineWidth = Math.max(1.4 * px, s.r * 0.055); x.lineCap = 'round';
    x.beginPath(); x.moveTo(s.x + Math.sin(turn) * s.r * reach[0], s.y - Math.cos(turn) * s.r * reach[0]); x.lineTo(s.x + Math.sin(turn) * s.r * reach[1], s.y - Math.cos(turn) * s.r * reach[1]); x.stroke();
    if (!named) continue;
    x.fillStyle = '#000'; x.textAlign = 'center'; x.textBaseline = 'alphabetic';
    x.font = `700 ${size}px ${FONT}`;
    const two = s.r > 34 * px;
    x.fillText(label, s.x, s.y + size * (two ? 0.16 : 0.36));
    if (two) { x.font = `500 ${Math.max(13 * px, size * 0.44)}px ${FONT}`; x.fillText(percent(s.p), s.x, s.y + size * 0.16 + Math.max(16 * px, size * 0.56)); }
  }
  if (given) axes(x, g, spots, px);
  if (look.ring !== undefined && look.ring !== null) {
    const s = spots.find((o) => o.k === look.ring), [c, r] = cell(g, look.ring, given), at = s && s.r > 1 ? s : { x: g.x + (c + 0.5) * g.cw, y: g.y + (r + 0.5) * g.ch, r: 0 };
    x.strokeStyle = '#fff'; x.lineWidth = 2 * px;
    x.beginPath(); x.arc(at.x, at.y, Math.max(at.r + 5 * px, 9 * px), 0, 7); x.stroke();
  }
  if (view.lens && view.lens.k === look.ring) glass(x, W, H, view, g, spots, px);
  x.restore();
  return spots;
}

/** Names the rows and columns of a chart that hold a good part of the chance. */
function axes(x: CanvasRenderingContext2D, g: Grid, spots: Spot[], px: number) {
  const rows = new Map<number, number>(), cols = new Map<number, number>(), low = Math.log2(g.rows);
  for (const s of spots) { const r = s.k & (g.rows - 1), c = s.k >> low; rows.set(r, (rows.get(r) ?? 0) + s.p); cols.set(c, (cols.get(c) ?? 0) + s.p); }
  x.fillStyle = '#cfc7b0'; x.font = `600 ${13 * px}px ${FONT}`; x.textBaseline = 'middle'; x.textAlign = 'right';
  if ([...rows.values()].reduce((a, b) => a + b, 0) > 0.5) for (const [r, p] of rows) if (p > 0.03) x.fillText(String(r), g.x - 7 * px, g.y + (r + 0.5) * g.ch);
  x.textAlign = 'center';
  // Columns next to each other share one name, the most likely one's.
  const best: number[] = [];
  for (const [c] of [...cols].filter(([, p]) => p > 0.03).sort((a, b) => b[1] - a[1])) if (best.every((b) => Math.abs(b - c) * g.cw > 30 * px)) best.push(c);
  for (const c of best.length ? best : [0, g.cols - 1]) x.fillText(String(c), Math.min(g.x + g.w - 8 * px, Math.max(g.x + 4 * px, g.x + (c + 0.5) * g.cw)), g.y + g.h + 11 * px);
}

/** A magnifying glass over the marked answer: its neighbours as bubbles, all to one scale. */
function glass(x: CanvasRenderingContext2D, W: number, H: number, view: View, g: Grid, spots: Spot[], px: number) {
  const { k, value } = view.lens!, own = spots.find((s) => s.k === k), seen = Math.max(0, Math.min(1, ((own?.r ?? 0) / px - 9) / 7));
  if (seen >= 1) return; // the bubble itself can be seen by now
  const [c, r] = cell(g, k, false), mx = g.x + (c + 0.5) * g.cw, my = g.y + (r + 0.5) * g.ch, R = Math.min(62 * px, 0.24 * Math.min(W, H)), step = (2 * R) / (SIDE - 0.6);
  // Towards the middle of the window, where there is room.
  const dx = W / 2 - mx, dy = H / 2 - my, d = Math.hypot(dx, dy), far = R + 24 * px, ux = d > px ? dx / d : 0, uy = d > px ? dy / d : -1, cx = mx + ux * far, cy = my + uy * far;
  x.save();
  x.globalAlpha = 1 - seen;
  x.strokeStyle = '#fff'; x.lineWidth = 2 * px;
  x.beginPath(); x.moveTo(mx + ux * 9 * px, my + uy * 9 * px); x.lineTo(cx - ux * R, cy - uy * R); x.stroke();
  x.fillStyle = '#000'; x.beginPath(); x.arc(cx, cy, R, 0, 7); x.fill(); x.stroke(); x.clip();
  const half = SIDE >> 1, average = 0.31 * step * Math.sqrt(2 ** view.n);
  // The marked one, in the middle, last.
  for (const i of [...Array.from({ length: SIDE * SIDE }, (_, k) => k).filter((k) => k !== (SIDE * SIDE) >> 1), (SIDE * SIDE) >> 1]) {
    const re = value[2 * i], im = value[2 * i + 1];
    if (Number.isNaN(re)) continue;
    x.fillStyle = colourOf(re, im);
    x.beginPath(); x.arc(cx + ((i % SIDE) - half) * step, cy + (Math.floor(i / SIDE) - half) * step, average * Math.hypot(re, im), 0, 7); x.fill();
    if (i === (SIDE * SIDE) >> 1) { x.strokeStyle = '#000'; x.lineWidth = 1.5 * px; x.stroke(); }
  }
  x.restore();
}

/** Which answer is at a point: a bubble if one is there, else the place itself. */
export function answerAt(px: number, py: number, view: View, spots: Spot[], W: number, H: number, across?: number): number | null {
  const near = spots.filter((s) => Math.hypot(s.x - px, s.y - py) < s.r).sort((a, b) => a.r - b.r)[0];
  if (near) return near.k;
  const g = grid(view.n, W, H, across), c = Math.floor((px - g.x) / g.cw), r = Math.floor((py - g.y) / g.ch);
  if (c < 0 || r < 0 || c >= g.cols || r >= g.rows) return null;
  return across === undefined ? r * g.cols + c : c * g.rows + r;
}

export function percent(p: number): string {
  const v = p * 100;
  return v > 99.995 ? '100%' : v >= 10 ? `${v.toFixed(1)}%` : v >= 0.1 ? `${v.toFixed(2)}%` : v > 1e-6 ? `${Number(v.toPrecision(2)).toFixed(Math.min(7, 1 - Math.floor(Math.log10(v))))}%` : '0%';
}
export const count = (n: number) => n.toLocaleString('en-GB');
