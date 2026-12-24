// What each gate does to the amplitudes. Every gate, large or small, becomes a list of one kind of
// operation (Op), so both engines need a single kernel.
//
// Every gate can also be applied in part: `power` 0.5 is the gate whose double is the gate itself.
// The pictures between two steps are made this way, so they are real states too, not a cross-fade.

export type Kind = 'H' | 'X' | 'Y' | 'Z' | 'S' | 'T' | 'RX' | 'RY' | 'RZ' | 'P' | 'SWAP' | 'M' | 'FLIP' | 'MIRROR' | 'TIMES';

export interface Gate {
  kind: Kind;
  col: number;
  /** The wire it acts on. For blocks: the first of `size` wires. */
  wire: number;
  /** Wires that must be 1 for the gate to act. */
  controls: number[];
  /** The other wire of a SWAP. */
  other?: number;
  /** For RX, RY, RZ and P, in radians. */
  angle?: number;
  /** S and T can run backwards. */
  back?: boolean;
  /** Blocks (FLIP, MIRROR, TIMES) cover several wires. */
  size?: number;
  /** FLIP: the pattern whose sign changes. TIMES: the multiplier. */
  number?: number;
  /** TIMES: the modulus. */
  modulus?: number;
}

/** Mixes the amplitudes k and k ^ flip wherever k & mask === value. See core/src/lib.rs. */
export interface Op { mask: number; value: number; flip: number; m: number[] }
export interface Times { times: number; modulus: number; width: number; control: number }
export type Work = Op | Times;

const { PI, SQRT1_2, cos, sin } = Math;

/** (nx X + ny Y + nz Z) to a power: a turn about that axis, with the phase that makes power 1 exact. */
function about(nx: number, ny: number, nz: number, turn: number, phase: number): number[] {
  const c = cos(turn / 2), s = sin(turn / 2);
  // exp(i phase) (c I - i s n.sigma)
  const raw = [c, -s * nz, -s * ny, -s * nx, s * ny, -s * nx, c, s * nz], out: number[] = [], pr = cos(phase), pi = sin(phase);
  for (let k = 0; k < 8; k += 2) out.push(raw[k] * pr - raw[k + 1] * pi, raw[k] * pi + raw[k + 1] * pr);
  return out;
}
const phase = (angle: number) => [cos(angle), sin(angle), 0, 0, 0, 0, 0, 0];
/** H without its factor of one over root two. */
const SUM = [1, 0, 1, 0, 1, 0, -1, 0];
const HADAMARD = [SQRT1_2, 0, SQRT1_2, 0, SQRT1_2, 0, -SQRT1_2, 0], NOT = [0, 0, 1, 0, 1, 0, 0, 0], FLIPY = [0, 0, 0, -1, 0, 1, 0, 0];

/** The 2 by 2 matrix of a gate with one target, to a power. */
export function matrix(kind: Kind, angle: number, power: number): number[] {
  switch (kind) {
    case 'H': return power === 1 ? HADAMARD : about(SQRT1_2, 0, SQRT1_2, PI * power, (PI / 2) * power);
    case 'X': return power === 1 ? NOT : about(1, 0, 0, PI * power, (PI / 2) * power);
    case 'Y': return power === 1 ? FLIPY : about(0, 1, 0, PI * power, (PI / 2) * power);
    case 'RX': return about(1, 0, 0, angle * power, 0);
    case 'RY': return about(0, 1, 0, angle * power, 0);
    case 'RZ': return about(0, 0, 1, angle * power, 0);
    default: throw new Error(`${kind} has no matrix`);
  }
}

/** The phase that Z and its fractions give to 1. */
export function phaseOf(g: Pick<Gate, 'kind' | 'angle' | 'back'>): number | null {
  const sign = g.back ? -1 : 1;
  return g.kind === 'Z' ? PI : g.kind === 'S' ? (sign * PI) / 2 : g.kind === 'T' ? (sign * PI) / 4 : g.kind === 'P' ? g.angle ?? 0 : null;
}

/** Wire 0 is the top wire and the first digit of a label, so it is the highest bit. */
export const bitOf = (wire: number, n: number) => 1 << (n - 1 - wire);

/** The work of one gate in a machine of n qubits. Measurements have none: see machine.ts. */
export function work(g: Gate, n: number, power = 1): Work[] {
  const t = bitOf(g.wire, n), on = g.controls.reduce((sum, w) => sum | bitOf(w, n), 0), angle = phaseOf(g);
  if (angle !== null) return [{ mask: on | t, value: on | t, flip: 0, m: phase(angle * power) }];
  const low = n - g.wire - (g.size ?? 1), field = ((1 << (g.size ?? 1)) - 1) << low;
  switch (g.kind) {
    case 'M': return [];
    case 'SWAP': {
      const o = bitOf(g.other!, n);
      return [{ mask: on | t | o, value: on | t, flip: t | o, m: matrix('X', 0, power) }];
    }
    case 'FLIP': return [{ mask: on | field, value: on | (g.number! << low), flip: 0, m: phase(PI * power) }];
    case 'MIRROR': { // every amplitude is reflected in the average of them all
      const all: Work[] = [];
      // The factors of all the H together are a power of two, which a 32-bit number holds exactly. One by
      // one, their rounding would cost a tenth of a percent over the 804 rounds of a search in a million.
      for (let b = low; b < low + g.size!; b++) all.push({ mask: 1 << b, value: 0, flip: 1 << b, m: SUM });
      return [...all, { mask: 0, value: 0, flip: 0, m: phase(PI * power).map((x) => x * 2 ** -g.size!) }, { mask: field, value: 0, flip: 0, m: phase(-PI * power) }, ...all];
    }
    case 'TIMES': return power === 1 ? [{ times: g.number!, modulus: g.modulus!, width: g.size!, control: on }] : [];
    default: return [{ mask: on | t, value: on, flip: t, m: matrix(g.kind, g.angle ?? 0, power) }];
  }
}

/** The wires a gate touches. */
export function wiresOf(g: Gate): number[] {
  const own = Array.from({ length: g.size ?? 1 }, (_, k) => g.wire + k);
  return [...own, ...(g.other === undefined ? [] : [g.other]), ...g.controls];
}
export const spanOf = (g: Gate): [number, number] => { const w = wiresOf(g); return [Math.min(...w), Math.max(...w)]; };
