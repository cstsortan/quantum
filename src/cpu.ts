// The processor engine: Rust compiled to WebAssembly with SIMD (core/src/lib.rs), 4 KB.
import type { Work } from './gates.ts';

interface Exports {
  memory: WebAssembly.Memory;
  slot(s: number, n: number): number; space(bytes: number): number;
  reset(a: number, n: number): void; copy(to: number, from: number, n: number): void;
  apply(a: number, n: number, mask: number, value: number, flip: number, m: number): void;
  times(a: number, n: number, width: number, control: number, mult: number, modulus: number): void;
  chance(a: number, n: number, mask: number, value: number): number;
  bloch(a: number, n: number, bit: number, out: number): void;
  pair(a: number, n: number, p: number, q: number, out: number): void;
  sample(a: number, n: number, dice: number, count: number): void;
  picture(a: number, n: number, gain: number, wheel: number, out: number): void;
  large(a: number, n: number, least: number, out: number, room: number): number;
}
/** Room for the list of large amplitudes, and for this many dice. */
export const LIST = 4096, DICE = 4096;

export class Cpu {
  private x: Exports;
  private scratch: number; private wheel: number; private list: number; private dice: number; private pixels = 0; private pixelRoom = 0;
  constructor(instance: WebAssembly.Instance) {
    this.x = instance.exports as unknown as Exports;
    const at = this.x.space(1024 + LIST * 12 + DICE * 8);
    this.scratch = at; this.wheel = at + 256; this.list = at + 1024; this.dice = this.list + LIST * 12;
  }
  static async load(bytes: BufferSource): Promise<Cpu> { return new Cpu((await WebAssembly.instantiate(bytes)).instance); }

  /** The amplitudes of a slot. Valid until memory grows: do not keep it. */
  state(s: number, n: number): Float32Array<ArrayBuffer> { const at = this.x.slot(s, n); return new Float32Array(this.x.memory.buffer as ArrayBuffer, at, 2 << n); }
  reset(s: number, n: number) { this.x.reset(this.x.slot(s, n), n); }
  copy(to: number, from: number, n: number) { const b = this.x.slot(from, n); this.x.copy(this.x.slot(to, n), b, n); }
  apply(s: number, n: number, all: Work[]) {
    const a = this.x.slot(s, n);
    for (const o of all) {
      if ('times' in o) this.x.times(a, n, o.width, o.control, o.times, o.modulus);
      else { new Float32Array(this.x.memory.buffer, this.scratch, 8).set(o.m); this.x.apply(a, n, o.mask, o.value, o.flip, this.scratch); }
    }
  }
  chance(s: number, n: number, mask: number, value: number) { return this.x.chance(this.x.slot(s, n), n, mask, value); }
  bloch(s: number, n: number, bit: number): [number, number, number] {
    this.x.bloch(this.x.slot(s, n), n, bit, this.scratch);
    const [x, y, z] = new Float64Array(this.x.memory.buffer, this.scratch, 3);
    return [x, y, z];
  }
  pair(s: number, n: number, p: number, q: number): Float64Array { this.x.pair(this.x.slot(s, n), n, p, q, this.scratch); return new Float64Array(this.x.memory.buffer, this.scratch, 32).slice(); }
  /** Measures the whole state `count` times without disturbing it. */
  sample(s: number, n: number, count: number, random: () => number): number[] {
    const out: number[] = [], a = this.x.slot(s, n);
    for (let left = count; left > 0; left -= DICE) {
      const k = Math.min(left, DICE), dice = new Float64Array(this.x.memory.buffer, this.dice, k);
      for (let i = 0; i < k; i++) dice[i] = random();
      dice.sort();
      this.x.sample(a, n, this.dice, k);
      out.push(...new Float64Array(this.x.memory.buffer, this.dice, k));
    }
    return out;
  }
  setWheel(rgb: Uint8Array) { new Uint8Array(this.x.memory.buffer, this.wheel, 768).set(rgb); }
  picture(s: number, n: number, gain: number): Uint8ClampedArray<ArrayBuffer> {
    if (this.pixelRoom < 4 << n) { this.pixels = this.x.space(4 << n); this.pixelRoom = 4 << n; }
    this.x.picture(this.x.slot(s, n), n, gain, this.wheel, this.pixels);
    return new Uint8ClampedArray(this.x.memory.buffer as ArrayBuffer, this.pixels, 4 << n);
  }
  /** Index, real, imaginary for every amplitude with a chance above `least`. The index is stored as an integer. */
  large(s: number, n: number, least: number): { count: number; index: Uint32Array; value: Float32Array } {
    const count = this.x.large(this.x.slot(s, n), n, least, this.list, LIST), b = this.x.memory.buffer;
    return { count, index: new Uint32Array(b, this.list, count * 3).slice(), value: new Float32Array(b, this.list, count * 3).slice() };
  }
}
