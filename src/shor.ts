// The parts of Shor's algorithm that an ordinary computer does, and the circuit for the part it cannot.
import type { Circuit } from './circuit.ts';
import type { Gate } from './gates.ts';

export const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
export const power = (a: number, e: number, m: number) => { let r = 1; for (let k = 0; k < e; k++) r = (r * a) % m; return r; };

export interface Puzzle { modulus: number; /** Qubits that count. */ count: number; /** Qubits that hold a number below the modulus. */ width: number }
export const PUZZLES: Puzzle[] = [{ modulus: 15, count: 8, width: 4 }, { modulus: 21, count: 10, width: 5 }];
/** Guesses that share no factor with the modulus: with any other the answer is already found. */
export const guesses = (n: number) => Array.from({ length: n - 3 }, (_, k) => k + 2).filter((a) => gcd(a, n) === 1);

/** Turns phases on wires 0 to t-1 back into a number: the quantum Fourier transform, run backwards. */
export function backwards(t: number, col: number): Gate[] {
  const out: Gate[] = [];
  for (let k = 0; k < t >> 1; k++) out.push({ kind: 'SWAP', col, wire: k, other: t - 1 - k, controls: [] });
  col++;
  for (let j = t - 1; j >= 0; j--) {
    for (let k = t - 1; k > j; k--) out.push({ kind: 'P', col: col++, wire: j, controls: [k], angle: -Math.PI / 2 ** (k - j) });
    out.push({ kind: 'H', col: col++, wire: j, controls: [] });
  }
  return out;
}

/** Order finding: counting wires on top, the work number below them, starting at 1. */
export function shor(p: Puzzle, guess: number): Circuit & { marks: { count: number; multiply: number; end: number } } {
  const { count: t, width: w, modulus } = p, gates: Gate[] = [];
  for (let k = 0; k < t; k++) gates.push({ kind: 'H', col: 0, wire: k, controls: [] });
  gates.push({ kind: 'X', col: 0, wire: t + w - 1, controls: [] });
  // Counting wire k stands for 2^(t-1-k): if it is 1, multiply by guess^(2^(t-1-k)).
  let col = 1, by = guess;
  for (let k = t - 1; k >= 0; k--) { gates.push({ kind: 'TIMES', col: col++, wire: t, size: w, controls: [k], number: by, modulus }); by = (by * by) % modulus; }
  const multiply = col;
  gates.push(...backwards(t, col));
  return { n: t + w, gates, marks: { count: 1, multiply, end: gates.reduce((m, g) => Math.max(m, g.col + 1), 0) } };
}

/** The fractions that come closer and closer to a / b. */
export function fractions(a: number, b: number): [number, number][] {
  const out: [number, number][] = [];
  let [p0, q0, p1, q1] = [0, 1, 1, 0];
  while (b) { const k = Math.floor(a / b); [a, b] = [b, a - k * b]; [p0, q0, p1, q1] = [p1, q1, k * p1 + p0, k * q1 + q0]; out.push([p1, q1]); }
  return out;
}

export interface Reading { value: number; size: number; fraction: [number, number]; period: number | null; factors: [number, number] | null; why: 'zero' | 'odd' | 'trivial' | 'unsure' | 'found' }
/** From a reading of the counting wires to the factors, or to the reason why not this time. */
export function decode(value: number, p: Puzzle, guess: number): Reading {
  const size = 2 ** p.count, near = fractions(value, size).filter(([, q]) => q < p.modulus), fraction = near.at(-1) ?? [0, 1];
  const base = { value, size, fraction };
  if (value === 0) return { ...base, period: null, factors: null, why: 'zero' };
  // The denominator is the period, or a part of it if the fraction could be shortened: try its small multiples.
  let period: number | null = null;
  for (let r = fraction[1]; r < p.modulus && !period; r += fraction[1]) if (power(guess, r, p.modulus) === 1) period = r;
  if (!period) return { ...base, period: null, factors: null, why: 'unsure' };
  if (period % 2) return { ...base, period, factors: null, why: 'odd' };
  const half = power(guess, period / 2, p.modulus), f = gcd(half + 1, p.modulus), g = gcd(half - 1 + p.modulus, p.modulus), hit = [f, g].find((x) => x > 1 && x < p.modulus);
  return hit ? { ...base, period, factors: [Math.min(hit, p.modulus / hit), Math.max(hit, p.modulus / hit)], why: 'found' } : { ...base, period, factors: null, why: 'trivial' };
}
