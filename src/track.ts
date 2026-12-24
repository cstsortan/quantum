// The circuit on its wires, and the editor for it: drag gates from the keypad onto a wire, or tap a
// key and then a place. Drag any part of a gate to move it, off the wires to remove it.
import { ball, threads } from './balls.ts';
import { spanOf, type Gate } from './gates.ts';
import { addWire, columns, dropWire, fits, fresh, LONGEST, MOST, moveEnd, needs, place, tidy, without, type Circuit, type Key } from './circuit.ts';
import type { Insight } from './machine.ts';

export interface Size { row: number; col: number; strip: number }
export const EDIT: Size = { row: 46, col: 48, strip: 74 }, SHOW: Size = { row: 44, col: 40, strip: 74 };
const PAD = 8;

export const ICON: Record<string, string> = {
  CX: '<circle cx="12" cy="4.6" r="3"/><path d="M12 5v17M6 16h12"/><circle cx="12" cy="16" r="6" class="line"/>',
  CZ: '<circle cx="12" cy="5" r="3.2"/><circle cx="12" cy="19" r="3.2"/><path d="M12 5v14"/>',
  CCX: '<circle cx="12" cy="2.8" r="2.4"/><circle cx="12" cy="9" r="2.4"/><path d="M12 3v20M6.6 17.6h10.8"/><circle cx="12" cy="17.6" r="5.4" class="line"/>',
  SWAP: '<path d="M8 1.5l8 7M16 1.5l-8 7M8 15.5l8 7M16 15.5l-8 7M12 5v14"/>',
  M: '<path d="M3.5 17a8.5 8.5 0 0 1 17 0M12 17l5-9"/>',
  NOT: '<path d="M12 3v18M3 12h18"/><circle cx="12" cy="12" r="9" class="line"/>',
};
export const svg = (name: string) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[name]}</svg>`;
const NAMES: Record<string, string> = { RX: '<span>R<sub>x</sub></span>', RY: '<span>R<sub>y</sub></span>', RZ: '<span>R<sub>z</sub></span>' };
export const face = (key: string) => (ICON[key] ? svg(key) : NAMES[key] ?? key);

function faceOf(g: Gate): string {
  if (g.kind === 'M') return svg('M');
  if (g.kind === 'X' && g.controls.length) return svg('NOT');
  if (g.kind === 'TIMES') return `×${g.number}`;
  if (g.kind === 'FLIP') return 'Rule';
  if (g.back) return `<span>${g.kind}<sup>−1</sup></span>`;
  return NAMES[g.kind] ?? g.kind;
}
const words = (g: Gate) => `${g.kind} on qubit ${g.wire + 1}${g.controls.length ? `, controlled by ${g.controls.map((w) => w + 1).join(' and ')}` : ''}`;

export class Track {
  root: HTMLElement; size: Size; circuit: Circuit = { n: 1, gates: [] }; at = 0; live = -1;
  /** Bits already read, by wire: their wires carry an ordinary bit from there on. */
  private strip!: HTMLCanvasElement; private insight: Insight | null = null;
  armed: Key | null = null;
  edit: null | { change(c: Circuit, col: number): void; seek(col: number): void; gate(g: Gate): void } = null;
  onBall: (wire: number) => void = () => {};
  constructor(root: HTMLElement, size: Size) { this.root = root; this.size = size; root.classList.add('track'); if (size === EDIT) this.listen(); }
  private x(col: number) { return this.size.strip + PAD + col * this.size.col; }

  render(c: Circuit = this.circuit) {
    const { row, col, strip } = this.size, cols = columns(c), left = this.root.scrollLeft, top = this.root.scrollTop, y = (w: number) => (w + 0.5) * row;
    this.circuit = c;
    const wide = this.x(cols + (this.edit ? 2 : 0)) + PAD, out: string[] = [];
    out.push(`<div class="strip" style="width:${strip}px;height:${c.n * row}px"><canvas></canvas>${Array.from({ length: c.n }, (_, w) => `<button class="ball" data-ball="${w}" style="top:${w * row}px;height:${row}px" aria-label="Qubit ${w + 1} on its own"></button>`).join('')}</div>`);
    for (let w = 0; w < c.n; w++) {
      const read = c.gates.find((g) => g.kind === 'M' && g.wire === w);
      out.push(`<i class="wire" style="top:${y(w)}px;left:${strip}px;right:0"></i>`);
      if (read) out.push(`<i class="wire read" style="top:${y(w)}px;left:${this.x(read.col) + col / 2}px;right:0"></i>`);
    }
    out.push(`<i class="head" style="left:${this.x(this.at)}px;height:${c.n * row}px"></i>`);
    const drawn = new Set<string>();
    c.gates.forEach((g, i) => {
      const [a, b] = spanOf(g), box = Math.min(row, col) - 8, cx = this.x(g.col) + col / 2, state = g.col === this.live ? ' now' : g.col < this.at ? '' : ' ahead';
      if (g.kind === 'FLIP') { if (drawn.has(`${g.col}`)) return; drawn.add(`${g.col}`); }
      if (g.size) { out.push(`<span class="gate block${state}" style="left:${cx - box / 2 - 2}px;top:${g.wire * row + 4}px;width:${box + 4}px;height:${g.size * row - 8}px">${faceOf(g)}</span>`); return; }
      if (a !== b) out.push(`<i class="link${state}" style="left:${cx}px;top:${y(a)}px;height:${(b - a) * row}px"></i>`);
      const part = (w: number, cls: string, inner: string) => {
        const tag = this.edit ? 'button' : 'span', at = `left:${cx - col / 2}px;top:${w * row}px;width:${col}px;height:${row}px`;
        out.push(`<${tag} class="gate ${cls}${state}" data-gate="${i}" data-wire="${w}" style="${at}"${this.edit ? ` aria-label="${words(g)}"` : ''}><b style="width:${box}px;height:${box}px">${inner}</b></${tag}>`);
      };
      for (const w of g.controls) part(w, 'dot', '');
      if (g.kind === 'SWAP') { part(g.wire, 'cross', '×'); part(g.other!, 'cross', '×'); } else part(g.wire, g.kind === 'X' && g.controls.length ? 'not' : g.kind === 'M' ? 'key eye' : 'key', faceOf(g));
    });
    if (this.edit && this.armed) for (let w = 0; w < c.n; w++) for (let k = 0; k <= Math.min(cols, LONGEST - 1); k++) {
      const g = fresh(this.armed, w, k, c.n);
      if (g && fits(c, g)) out.push(`<button class="slot" data-slot="${w} ${k}" style="left:${this.x(k)}px;top:${w * row}px;width:${col}px;height:${row}px" aria-label="Place on qubit ${w + 1}, step ${k + 1}"><b></b></button>`);
    }
    if (this.edit && !c.gates.length && !this.armed) out.push(`<p class="hint" style="left:${this.x(0) + 6}px;top:${row * 0.5}px">Drag a gate onto a wire.<br>Or tap a gate, then the wire.</p>`);
    const more = this.edit ? `<div class="more"><button data-more="1"${c.n >= MOST ? ' disabled' : ''}>Add a qubit</button><button data-more="-1"${c.n < 2 ? ' disabled' : ''}>Remove one</button></div>` : '';
    this.root.innerHTML = `<div class="wires" style="min-width:${wide}px;height:${c.n * row}px">${out.join('')}</div>${more}`;
    this.strip = this.root.querySelector('canvas')!;
    this.root.scrollLeft = left; this.root.scrollTop = top;
    this.balls(this.insight);
  }
  /** Moves the line that shows how far the run is, without building everything again. */
  head(at: number, live = -1) {
    this.at = at; this.live = live;
    const line = this.root.querySelector<HTMLElement>('.head');
    if (!line) return;
    line.style.left = `${this.x(at)}px`;
    for (const el of this.root.querySelectorAll<HTMLElement>('[data-gate], .link, .block')) {
      const col = Math.round((parseFloat(el.style.left) - this.x(0) - (el.matches('.link') ? this.size.col / 2 : 0)) / this.size.col);
      el.classList.toggle('now', col === live); el.classList.toggle('ahead', col >= at && col !== live);
    }
    const x = this.x(at), { scrollLeft: from, clientWidth: wide } = this.root;
    if (x > from + wide - this.size.col || x < from + this.size.strip) this.root.scrollLeft = Math.max(0, x - wide * 0.6);
  }
  balls(i: Insight | null) {
    this.insight = i;
    const { n } = this.circuit, { row, strip } = this.size, px = Math.min(3, devicePixelRatio || 1), c = this.strip;
    if (!c) return;
    if (c.width !== Math.round(strip * px) || c.height !== Math.round(n * row * px)) { c.width = strip * px; c.height = n * row * px; }
    const x = c.getContext('2d')!, r = Math.min(16, row * 0.4) * px, at = Array.from({ length: n }, (_, w): [number, number] => [(strip - 22) * px, (w + 0.5) * row * px]);
    x.clearRect(0, 0, c.width, c.height);
    if (i && i.balls.length === n) threads(x, at, r, i.shared, px, 20 * px);
    x.font = `600 ${14 * px}px "Saira Variable", sans-serif`; x.textBaseline = 'middle'; x.textAlign = 'center'; x.fillStyle = '#cfc7b0';
    at.forEach(([u, v], w) => { x.fillText(String(w + 1), 11 * px, v); ball(x, u, v, r, i?.balls[w] ?? [0, 0, 1], px); });
  }

  // ---- Hands.
  private listen() {
    const { root } = this;
    root.addEventListener('click', (e) => {
      const el = (e.target as Element).closest<HTMLElement>('button');
      if (el?.dataset.ball) this.onBall(Number(el.dataset.ball));
      else if (el?.dataset.slot) { const [w, k] = el.dataset.slot.split(' ').map(Number), g = fresh(this.armed!, w, k, this.circuit.n); if (g) this.commit(place(this.circuit, g), k); }
      else if (el?.dataset.more) { const c = el.dataset.more === '1' ? addWire(this.circuit) : dropWire(this.circuit); this.commit(c, columns(c)); if (el.dataset.more === '1') root.scrollTop = root.scrollHeight; }
      else if (el?.dataset.gate && e.detail === 0) this.edit?.gate(this.circuit.gates[Number(el.dataset.gate)]); // from the keyboard
      else if (!el && (e.target as Element).closest('.wires')) this.edit?.seek(Math.max(0, Math.min(columns(this.circuit), Math.round((e.clientX - root.getBoundingClientRect().left + root.scrollLeft - this.x(0)) / this.size.col))));
    });
    root.addEventListener('pointerdown', (e) => {
      const el = (e.target as Element).closest<HTMLElement>('[data-gate]');
      if (!el || !this.edit) return;
      const g = this.circuit.gates[Number(el.dataset.gate)], from = Number(el.dataset.wire);
      this.drag(e, el.querySelector('b')!, (w, k) => {
        const base = without(this.circuit, g);
        if (w === null) return base;
        const cols = columns(base), gone = cols < columns(this.circuit) && k > g.col ? 1 : 0; // its own column closed behind it
        const moved = { ...moveEnd(g, from, w), col: Math.min(k - gone, cols) };
        return place(base, moved);
      }, () => this.edit?.gate(g));
    });
  }
  /** A key of the keypad was pressed: a drag brings a new gate. */
  bring(e: PointerEvent, key: Key, el: HTMLElement, tapped: () => void) {
    this.drag(e, el, (w, k) => { const g = w === null || needs(key) > this.circuit.n ? null : fresh(key, w, Math.min(k, columns(this.circuit)), this.circuit.n); return g ? place(this.circuit, g) : null; }, tapped);
  }
  private commit(c: Circuit, col: number) { this.armed = null; this.edit?.change(tidy(c), col); }
  private drag(e: PointerEvent, el: HTMLElement, drop: (wire: number | null, col: number) => Circuit | null, tapped: () => void) {
    if (e.button) return;
    const box = el.getBoundingClientRect(), x0 = e.clientX, y0 = e.clientY, lift = e.pointerType === 'mouse' ? 0 : 34, { row, col } = this.size;
    let ghost: HTMLElement | null = null, mark: HTMLElement | null = null, place: [number | null, number] = [null, 0];
    const move = (m: PointerEvent) => {
      if (m.pointerId !== e.pointerId) return;
      if (!ghost) {
        if (Math.hypot(m.clientX - x0, m.clientY - y0) < 7) return;
        ghost = document.createElement('div'); ghost.className = `ghost ${el.closest('[data-gate]')?.classList.contains('dot') ? 'dot' : ''}`; ghost.innerHTML = el.innerHTML;
        ghost.style.width = `${Math.min(box.width, 46)}px`; ghost.style.height = `${Math.min(box.height, 46)}px`;
        mark = document.createElement('i'); mark.className = 'mark'; this.root.querySelector('.wires')!.append(mark);
        document.body.append(ghost);
      }
      const x = m.clientX, y = m.clientY - lift, r = this.root.getBoundingClientRect(), inside = x > r.left && x < r.right && y > r.top - 12 && y < r.bottom;
      // Near the edges the wires come to the finger.
      if (inside) { if (x > r.right - 30) this.root.scrollLeft += 6; if (x < r.left + this.size.strip) this.root.scrollLeft -= 6; if (y > r.bottom - 14) this.root.scrollTop += 5; if (y < r.top + 14) this.root.scrollTop -= 5; }
      const w = Math.floor((y - r.top + this.root.scrollTop) / row), k = Math.max(0, Math.min(LONGEST - 1, Math.floor((x - r.left + this.root.scrollLeft - this.x(0)) / col)));
      place = [inside ? Math.max(0, Math.min(this.circuit.n - 1, w)) : null, k];
      ghost.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%)`;
      ghost.classList.toggle('off', !inside);
      mark!.hidden = !inside;
      mark!.style.cssText = `left:${this.x(Math.min(k, columns(this.circuit)))}px;top:${(place[0] ?? 0) * row}px;width:${col}px;height:${row}px`;
      m.preventDefault();
    };
    const end = (u: PointerEvent) => {
      if (u.pointerId !== e.pointerId) return;
      removeEventListener('pointermove', move); removeEventListener('pointerup', end); removeEventListener('pointercancel', end);
      ghost?.remove(); mark?.remove();
      if (u.type === 'pointercancel') return;
      if (!ghost) { tapped(); return; }
      const c = drop(...place);
      if (c) this.commit(c, place[1]);
    };
    addEventListener('pointermove', move, { passive: false }); addEventListener('pointerup', end); addEventListener('pointercancel', end);
  }
}
