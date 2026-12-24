// The circuit being built: a list of gates on wires, in columns. Edits return a new circuit, so undo
// is a list of old ones.
import { spanOf, wiresOf, type Gate, type Kind } from './gates.ts';

export const MOST = 20, LONGEST = 64;
export interface Circuit { n: number; gates: Gate[] }

export const columns = (c: Circuit) => c.gates.reduce((most, g) => Math.max(most, g.col + 1), 0);
const clash = (a: Gate, b: Gate) => { const [p, q] = spanOf(a), [r, s] = spanOf(b); return a.col === b.col && p <= s && r <= q; };
export const fits = (c: Circuit, g: Gate, besides?: Gate) => !c.gates.some((o) => o !== besides && clash(o, g));

/** Puts a gate at its column. If something is in the way, everything from there on moves right. */
export function place(c: Circuit, g: Gate): Circuit {
  const blocked = !fits(c, g), gates = blocked ? c.gates.map((o) => (o.col >= g.col ? { ...o, col: o.col + 1 } : o)) : c.gates;
  return tidy({ n: c.n, gates: [...gates, g] });
}
export const without = (c: Circuit, g: Gate): Circuit => tidy({ n: c.n, gates: c.gates.filter((o) => o !== g) });

/** Closes empty columns and keeps the gates in the order they act. */
export function tidy(c: Circuit): Circuit {
  const used = [...new Set(c.gates.map((g) => g.col))].sort((a, b) => a - b);
  return { n: c.n, gates: c.gates.map((g) => (used[g.col] === g.col ? g : { ...g, col: used.indexOf(g.col) })).sort((a, b) => a.col - b.col || a.wire - b.wire) };
}

export const addWire = (c: Circuit): Circuit => (c.n < MOST ? { ...c, n: c.n + 1 } : c);
/** Takes away the last wire and every gate on it. */
export const dropWire = (c: Circuit): Circuit => (c.n > 1 ? tidy({ n: c.n - 1, gates: c.gates.filter((g) => !wiresOf(g).includes(c.n - 1)) }) : c);

/** A new gate as it comes off the keypad. Gates with controls take the wires next to them. */
export type Key = Exclude<Kind, 'P' | 'FLIP' | 'MIRROR' | 'TIMES'> | 'CX' | 'CZ' | 'CCX';
export const needs = (key: Key) => (key === 'CCX' ? 3 : key === 'CX' || key === 'CZ' || key === 'SWAP' ? 2 : 1);
export function fresh(key: Key, wire: number, col: number, n: number): Gate | null {
  const size = needs(key);
  if (size > n) return null;
  const top = Math.min(wire, n - size);
  switch (key) {
    case 'CX': case 'CZ': {
      const down = wire + 1 < n;
      return { kind: key === 'CX' ? 'X' : 'Z', col, wire: down ? wire + 1 : wire - 1, controls: [wire] };
    }
    case 'CCX': return { kind: 'X', col, wire: top + 2, controls: [top, top + 1] };
    case 'SWAP': return { kind: 'SWAP', col, wire: top, other: top + 1, controls: [] };
    case 'RX': case 'RY': case 'RZ': return { kind: key, col, wire, controls: [], angle: Math.PI / 2 };
    default: return { kind: key, col, wire, controls: [] };
  }
}

/** Swaps what is on two wires within one gate: this is what dragging one end of a gate does. */
export function moveEnd(g: Gate, from: number, to: number): Gate {
  const swap = (w: number) => (w === from ? to : w === to ? from : w);
  return { ...g, wire: swap(g.wire), controls: g.controls.map(swap), ...(g.other === undefined ? {} : { other: swap(g.other) }) };
}

// ---- Links. A circuit is written as `3_H.0.0_X.1.1.c0_RY.2.2.a0.5` : wires, then gates.
const KINDS: Kind[] = ['H', 'X', 'Y', 'Z', 'S', 'T', 'RX', 'RY', 'RZ', 'P', 'SWAP', 'M'];
export function write(c: Circuit): string {
  return [c.n, ...c.gates.map((g) => `${g.kind}.${g.col}.${g.wire}${g.other === undefined ? '' : `.o${g.other}`}${g.back ? '.b' : ''}${g.controls.length ? `.c${g.controls.join('-')}` : ''}${g.angle === undefined ? '' : `.a${Math.round(g.angle * 1e4)}`}`)].join('_');
}
/** Reads a link. Anything that is not a circuit gives null. */
export function read(text: string): Circuit | null {
  const [head, ...rest] = text.split('_'), n = Number(head);
  if (!/^\d{1,2}$/.test(head) || n < 1 || n > MOST || rest.length > 400) return null;
  let c: Circuit = { n, gates: [] };
  for (const part of rest) {
    const [kind, col, wire, ...more] = part.split('.'), g: Gate = { kind: kind as Kind, col: Number(col), wire: Number(wire), controls: [] };
    if (!KINDS.includes(g.kind) || !/^\d{1,3}$/.test(col ?? '') || !/^\d{1,2}$/.test(wire ?? '')) return null;
    for (const m of more) {
      if (/^o\d{1,2}$/.test(m) && g.kind === 'SWAP') g.other = Number(m.slice(1));
      else if (m === 'b' && 'ST'.includes(g.kind)) g.back = true;
      else if (/^c\d{1,2}(-\d{1,2})*$/.test(m) && g.kind !== 'M') g.controls = m.slice(1).split('-').map(Number);
      else if (/^a-?\d{1,6}$/.test(m) && ['RX', 'RY', 'RZ', 'P'].includes(g.kind)) g.angle = Number(m.slice(1)) / 1e4;
      else return null;
    }
    if (g.kind === 'SWAP' && g.other === undefined) return null;
    if (['RX', 'RY', 'RZ', 'P'].includes(g.kind)) g.angle ??= Math.PI / 2;
    const w = wiresOf(g);
    if (g.col >= LONGEST * 4 || w.some((x) => x >= n) || new Set(w).size !== w.length || !fits(c, g)) return null;
    c = { n, gates: [...c.gates, g] };
  }
  return tidy(c);
}
