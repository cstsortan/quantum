// The machine: holds the state, runs circuits column by column, measures. It hides which engine does
// the work. The processor engine always holds the analysis; big states live on the graphics chip.
import type { Cpu } from './cpu.ts';
import { columns, type Circuit } from './circuit.ts';
import { bitOf, wiresOf, work, type Gate, type Op, type Work } from './gates.ts';
import { FEWEST, type Gpu } from './gpu.ts';

/** What there is to draw. `index` and `value` hold triples: index, real, imaginary. */
export interface View { n: number; count: number; index: Uint32Array; value: Float32Array; pixels: Uint8ClampedArray<ArrayBuffer> | null; lens?: Lens }
/** The amplitudes round one answer, `SIDE` rows of `SIDE`, for the magnifying glass. NaN beyond the edge. */
export interface Lens { k: number; value: Float32Array }
export const SIDE = 7;
/** Up to this many qubits every amplitude is a bubble of its own. Above it, only the large ones. */
export const BUBBLES = 10;
export const NOW = 0, BEFORE = 1, SPARE = 2;

/** A fair random number from the browser's cryptographic generator. */
const pool = new Uint32Array(2048); let used = pool.length;
export function chance(): number {
  if (used + 2 > pool.length) { crypto.getRandomValues(pool); used = 0; }
  return (pool[used++] * 2 ** 21 + (pool[used++] >>> 11)) / 2 ** 53;
}

const scale = (by: number, mask = 0, value = 0): Op => ({ mask, value, flip: 0, m: [by, 0, 0, 0, 0, 0, 0, 0] });
/** The part of a state where the qubit `bit` reads `value`, made whole again. */
const keep = (bit: number, value: number, p: number): Op[] => [scale(0, bit, value ^ bit), scale(1 / Math.sqrt(p))];

export class Machine {
  n = 1;
  cpu: Cpu;
  gpu: Gpu | null;
  /** The answer to magnify, and how many answers there are in a row of the window. */
  lens: { k: number; cols: number } | null = null;
  /** Where the state is, and whether slot 0 of the processor has a fresh copy. */
  private onGpu = false; private fresh = true;
  constructor(cpu: Cpu, gpu: Gpu | null) { this.cpu = cpu; this.gpu = gpu; }
  get engine(): 'WebGPU' | 'WebAssembly' { return this.onGpu ? 'WebGPU' : 'WebAssembly'; }

  start(n: number) {
    this.n = n;
    this.onGpu = !!this.gpu && n >= FEWEST;
    if (this.onGpu) { this.gpu!.start(n); this.fresh = false; } else { this.cpu.reset(NOW, n); this.fresh = true; }
  }
  apply(all: Work[], repeat = 1) {
    if (this.onGpu) { this.gpu!.apply(all, repeat); this.fresh = false; }
    else for (let r = 0; r < repeat; r++) this.cpu.apply(NOW, this.n, all);
  }
  save() { if (this.onGpu) this.gpu!.save(); else this.cpu.copy(BEFORE, NOW, this.n); }
  load() { if (this.onGpu) { this.gpu!.load(); this.fresh = false; } else this.cpu.copy(NOW, BEFORE, this.n); }
  /** Resolves when the processor can read the state. */
  async settle() { if (this.fresh) return; await this.gpu!.fetch(() => this.cpu.state(NOW, this.n)); this.fresh = true; }

  async see(): Promise<View> {
    const { n } = this, size = 2 ** n, small = n <= BUBBLES;
    // A bubble is wider than its dot from about 12 times the average chance. At most 4096 can have more than 1/4096.
    const gain = 0.9 * Math.sqrt(size), least = small ? -1 : Math.max(12 / size, 1 / 4096);
    const places = this.lens && this.lens.k < size ? this.around(this.lens.k, this.lens.cols, size) : null;
    if (this.onGpu) {
      const { near, ...view } = await this.gpu!.see(gain, least, places?.filter((k) => k >= 0) ?? []);
      let i = 0;
      return { n, ...view, ...(places && { lens: { k: this.lens!.k, value: Float32Array.from(places.flatMap((k) => (k < 0 ? [NaN, NaN] : [near[2 * i], near[2 * i++ + 1]]))) } }) };
    }
    const large = this.cpu.large(NOW, n, least), a = this.cpu.state(NOW, n), lens = places && { k: this.lens!.k, value: Float32Array.from(places.flatMap((k) => (k < 0 ? [NaN, NaN] : [a[2 * k], a[2 * k + 1]]))) };
    return { n, ...large, ...(lens && { lens }), pixels: small ? null : this.cpu.picture(NOW, n, gain).slice() };
  }

  private around(k: number, cols: number, size: number): number[] {
    const r = Math.floor(k / cols), c = k % cols, half = SIDE >> 1;
    return Array.from({ length: SIDE * SIDE }, (_, i) => { const y = r + Math.floor(i / SIDE) - half, x = c + (i % SIDE) - half; return x < 0 || x >= cols || y < 0 || y * cols >= size ? -1 : y * cols + x; });
  }

  /** The chance that a wire reads 1. */
  async one(wire: number) { await this.settle(); const b = bitOf(wire, this.n); return this.cpu.chance(NOW, this.n, b, b); }
  collapse(wire: number, bit: number, p: number) { const b = bitOf(wire, this.n); this.apply(keep(b, bit ? b : 0, p)); }
  /** Looks at every qubit at once and leaves only what was seen. */
  async look(): Promise<number> {
    await this.settle();
    const [k] = this.cpu.sample(NOW, this.n, 1, chance), all = 2 ** this.n - 1, a = this.cpu.state(NOW, this.n), p = a[2 * k] ** 2 + a[2 * k + 1] ** 2;
    const kept = [a[2 * k], a[2 * k + 1]];
    a.fill(0); a[2 * k] = kept[0] / Math.sqrt(p); a[2 * k + 1] = kept[1] / Math.sqrt(p);
    if (this.onGpu) this.gpu!.push(a);
    return k & all;
  }
}

const key = (g: Gate) => `${g.col}.${g.wire}`;

/** One run of a circuit: where it is, and what its measurements gave. Stepping back and forth keeps them. */
export class Run {
  readonly machine: Machine; circuit: Circuit;
  at = 0;
  seen = new Map<string, { bit: number; p: number }>();
  constructor(machine: Machine, circuit: Circuit) { this.machine = machine; this.circuit = circuit; machine.start(circuit.n); }
  get length() { return columns(this.circuit); }
  private in(col: number) { return this.circuit.gates.filter((g) => g.col === col); }
  private works(gates: Gate[], power = 1) { return gates.flatMap((g) => work(g, this.circuit.n, power)); }

  /** Starts a new run: the next measurements are drawn afresh. */
  again() { this.seen.clear(); this.at = 0; this.machine.start(this.circuit.n); }
  /** Brings the state to just before column `col`. */
  async to(col: number) {
    if (col < this.at) { this.at = 0; this.machine.start(this.circuit.n); }
    let batch: Work[] = [];
    for (; this.at < col; this.at++) {
      const gates = this.in(this.at), looks = gates.filter((g) => g.kind === 'M');
      batch.push(...this.works(gates));
      if (!looks.length) continue;
      this.machine.apply(batch); batch = [];
      for (const g of looks) { const { bit, p } = await this.draw(g); this.machine.collapse(g.wire, bit, p); }
    }
    if (batch.length) this.machine.apply(batch);
  }
  private async draw(g: Gate) {
    const old = this.seen.get(key(g));
    if (old) return old;
    const one = await this.machine.one(g.wire), bit = chance() < one ? 1 : 0, now = { bit, p: bit ? one : 1 - one };
    this.seen.set(key(g), now);
    return now;
  }
  /** Gets ready to show the next column being applied little by little. */
  async open() {
    this.machine.save();
    // One after the other, each on what the ones before it left: entangled qubits have to agree.
    for (const g of this.in(this.at)) if (g.kind === 'M') { const { bit, p } = await this.draw(g); this.machine.collapse(g.wire, bit, p); }
    this.machine.load();
  }
  /** After open(): the state with a part of the column applied. The caller ends with to(at + 1) after part(0). */
  part(power: number) {
    const m = this.machine, gates = this.in(this.at);
    m.load();
    if (power <= 0) return;
    if (gates.some((g) => g.kind === 'TIMES')) { this.blend(gates, power); return; }
    m.apply(this.works(gates, power));
    // What was not read fades. `p` is the chance of all the readings of this column together.
    const rest = Math.cos((Math.PI / 2) * power);
    let mask = 0, value = 0, p = 1;
    for (const g of gates) if (g.kind === 'M') { const r = this.seen.get(key(g))!, b = bitOf(g.wire, m.n); mask |= b; if (r.bit) value |= b; p *= r.p; }
    if (mask) m.apply([scale(rest / Math.sqrt(p + (1 - p) * rest * rest)), scale(1 / rest, mask, value)]);
  }
  /** A multiplication has no simple half, so its picture is a mix of before and after, made whole. */
  private blend(gates: Gate[], power: number) {
    const { cpu, n } = this.machine;
    this.machine.apply(this.works(gates));
    const b = cpu.state(BEFORE, n), a = cpu.state(NOW, n);
    let sum = 0;
    for (let k = 0; k < a.length; k++) { a[k] = b[k] + (a[k] - b[k]) * power; sum += a[k] * a[k]; }
    this.machine.apply([scale(1 / Math.sqrt(sum))]);
  }

  /** The wires whose reading a shot reports: those that are measured, or all of them. */
  get read(): number[] {
    const m = new Set(this.circuit.gates.filter((g) => g.kind === 'M').map((g) => g.wire));
    return Array.from({ length: this.circuit.n }, (_, w) => w).filter((w) => !m.size || m.has(w));
  }
  /**
   * Runs the whole circuit `count` times and counts the readings, as bit strings of the wires in `read`.
   * A measurement with nothing after it on its wire can wait until the end. One in the middle splits
   * the shots in two groups, and each group is run again from the start with that result.
   */
  async shots(count: number, budget = 4000): Promise<{ counts: Map<string, number>; done: number }> {
    const { cpu } = this.machine, { circuit } = this, { n } = circuit, wires = this.read, counts = new Map<string, number>(), end = performance.now() + budget;
    const last = (g: Gate) => !circuit.gates.some((o) => o.col > g.col && wiresOf(o).includes(g.wire));
    const middle = circuit.gates.filter((g) => g.kind === 'M' && !last(g)), tail = (g: Gate) => g.kind === 'M' && last(g);
    let done = 0;
    const tally = (from: (count: number) => number[], shots: number, given: Map<number, number>) => {
      const late = new Set(circuit.gates.filter(tail).map((g) => g.wire)), any = circuit.gates.some((g) => g.kind === 'M');
      for (const k of from(shots)) {
        const label = wires.map((w) => (!any || late.has(w) ? (k & bitOf(w, n) ? 1 : 0) : given.get(w))).join('');
        counts.set(label, (counts.get(label) ?? 0) + 1);
      }
      done += shots;
    };
    if (!middle.length) {
      const plain = { n, gates: circuit.gates.filter((g) => g.kind !== 'M') }, was = this.at;
      this.machine.start(n);
      this.machine.apply(plain.gates.sort((a, b) => a.col - b.col).flatMap((g) => work(g, n)));
      await this.machine.settle();
      tally((c) => cpu.sample(NOW, n, c, chance), count, new Map());
      this.at = 0; this.machine.start(n);
      await this.to(was);
      return { counts, done };
    }
    const groups: { given: number[]; shots: number }[] = [{ given: [], shots: count }];
    while (groups.length && performance.now() < end) {
      const { given, shots } = groups.shift()!, results = new Map<number, number>();
      let m = 0, left = shots;
      cpu.reset(SPARE, n);
      for (const g of circuit.gates) {
        if (g.kind !== 'M') { cpu.apply(SPARE, n, work(g, n)); continue; }
        if (tail(g)) continue;
        const b = bitOf(g.wire, n), one = cpu.chance(SPARE, n, b, b);
        let bit = given[m];
        if (bit === undefined) {
          let ones = 0;
          for (let s = 0; s < left; s++) if (chance() < one) ones++;
          bit = ones * 2 > left ? 1 : 0;
          const others = bit ? left - ones : ones;
          if (others) groups.push({ given: [...given.slice(0, m), 1 - bit], shots: others });
          left -= others;
          given[m] = bit;
        }
        cpu.apply(SPARE, n, keep(b, bit ? b : 0, bit ? one : 1 - one));
        results.set(g.wire, bit); m++;
      }
      tally((c) => cpu.sample(SPARE, n, c, chance), left, results);
      await new Promise((r) => setTimeout(r));
    }
    return { counts, done };
  }
}

// ---- What the qubits are like one by one, and in pairs.
export interface Insight { balls: [number, number, number][]; /** shared[i][j]: bits of information wires i and j share, 0 to 2. */ shared: number[][] | null }
export const PAIRS = 8;

/** Reads slot 0: call settle() first. */
export function insight(m: Machine, pairs = m.n <= PAIRS): Insight {
  const { cpu, n } = m, balls = Array.from({ length: n }, (_, w) => cpu.bloch(NOW, n, n - 1 - w));
  if (!pairs) return { balls, shared: null };
  const alone = balls.map(([x, y, z]) => { const r = Math.min(1, Math.hypot(x, y, z)); return entropy([(1 + r) / 2, (1 - r) / 2]); });
  const shared = balls.map(() => new Array<number>(n).fill(0));
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    // Two qubits that are both certain on their own share nothing.
    if (alone[i] < 1e-5 || alone[j] < 1e-5) continue;
    shared[i][j] = shared[j][i] = Math.max(0, alone[i] + alone[j] - entropy(levels(cpu.pair(NOW, n, n - 1 - i, n - 1 - j))));
  }
  return { balls, shared };
}
const entropy = (p: number[]) => p.reduce((s, x) => (x > 1e-12 ? s - x * Math.log2(x) : s), 0);

/** Eigenvalues of a 4 by 4 Hermitian matrix, by Jacobi turns on its 8 by 8 real form, where each appears twice. */
export function levels(h: Float64Array): number[] {
  const a = Array.from({ length: 8 }, (_, r) => Array.from({ length: 8 }, (_, c) => { const re = h[8 * (r & 3) + 2 * (c & 3)], im = h[8 * (r & 3) + 2 * (c & 3) + 1]; return r < 4 === c < 4 ? re : r < 4 ? -im : im; }));
  for (let sweep = 0; sweep < 12; sweep++) {
    let off = 0;
    for (let p = 0; p < 8; p++) for (let q = p + 1; q < 8; q++) {
      if (Math.abs(a[p][q]) < 1e-14) continue;
      off += a[p][q] ** 2;
      const theta = (a[q][q] - a[p][p]) / (2 * a[p][q]), t = Math.sign(theta || 1) / (Math.abs(theta) + Math.hypot(theta, 1)), c = 1 / Math.hypot(t, 1), s = t * c;
      for (let k = 0; k < 8; k++) { const x = a[k][p], y = a[k][q]; a[k][p] = c * x - s * y; a[k][q] = s * x + c * y; }
      for (let k = 0; k < 8; k++) { const x = a[p][k], y = a[q][k]; a[p][k] = c * x - s * y; a[q][k] = s * x + c * y; }
    }
    if (off < 1e-20) break;
  }
  return a.map((row, k) => row[k]).sort((x, y) => x - y).filter((_, k) => k % 2 === 0);
}
