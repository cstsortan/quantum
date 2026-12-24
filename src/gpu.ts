// The graphics engine: the same state and the same one operation as core/src/lib.rs, as WebGPU
// compute shaders. Operations that move amplitudes along at most four qubits between them are
// fused into one pass over the state. Controls and phases cost nothing extra, wherever they are.
import type { Op, Work } from './gates.ts';
import { LIST } from './cpu.ts';

const COMMON = /* wgsl */ `
fn times(a: vec2f, b: vec2f) -> vec2f { return vec2f(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x); }`;

const APPLY = /* wgsl */ `
struct Op { mask: u32, value: u32, flip: u32, outerMask: u32, outerValue: u32, a: u32, b: u32, c: u32, m0: vec2f, m1: vec2f, m2: vec2f, m3: vec2f }
struct Block { bits: vec4u, first: u32, count: u32 }
@group(0) @binding(0) var<storage, read_write> state: array<vec2f>;
@group(0) @binding(1) var<storage, read> ops: array<Op>;
@group(0) @binding(2) var<uniform> block: Block;
${COMMON}
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) {
  // Sixteen amplitudes that differ in the block's four bits.
  var base = id.x;
  for (var k = 0u; k < 4u; k++) { let b = block.bits[k]; base = ((base >> b) << (b + 1u)) | (base & ((1u << b) - 1u)); }
  var at: array<u32, 16>;
  var a: array<vec2f, 16>;
  for (var l = 0u; l < 16u; l++) {
    at[l] = base | ((l & 1u) << block.bits.x) | (((l >> 1u) & 1u) << block.bits.y) | (((l >> 2u) & 1u) << block.bits.z) | ((l >> 3u) << block.bits.w);
    a[l] = state[at[l]];
  }
  for (var o = block.first; o < block.first + block.count; o++) {
    if ((base & ops[o].outerMask) != ops[o].outerValue) { continue; }
    let mask = ops[o].mask; let value = ops[o].value; let flip = ops[o].flip;
    for (var l = 0u; l < 16u; l++) {
      if ((l & mask) != value) { continue; }
      if (flip == 0u) { a[l] = times(ops[o].m0, a[l]); continue; }
      let x = a[l]; let y = a[l ^ flip];
      a[l] = times(ops[o].m0, x) + times(ops[o].m1, y);
      a[l ^ flip] = times(ops[o].m2, x) + times(ops[o].m3, y);
    }
  }
  for (var l = 0u; l < 16u; l++) { state[at[l]] = a[l]; }
}`;

const SEE = /* wgsl */ `
struct Look { gain: f32, least: f32, room: u32 }
struct Large { count: atomic<u32>, items: array<u32> }
@group(0) @binding(0) var<storage, read> state: array<vec2f>;
@group(0) @binding(1) var<storage, read_write> pixels: array<u32>;
@group(0) @binding(2) var<storage, read_write> large: Large;
@group(0) @binding(3) var<uniform> look: Look;
@group(0) @binding(4) var<storage, read> wheel: array<u32>;
fn hue(a: vec2f) -> u32 {
  let d = abs(a); let hi = max(d.x, d.y);
  if (hi == 0.0) { return 0u; }
  let t = min(d.x, d.y) / hi; let s = t * t;
  var turn = t * (0.15886 + s * (-0.05175 + s * 0.01806));
  if (d.x < d.y) { turn = 0.25 - turn; }
  if (a.x < 0.0) { turn = 0.5 - turn; }
  if (a.y < 0.0) { turn = 1.0 - turn; }
  return u32(turn * 256.0 + 0.5) & 255u;
}
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u, @builtin(num_workgroups) groups: vec3u) {
  let k = id.x + id.y * groups.x * 64u;
  let a = state[k]; let p = dot(a, a);
  let v = min(1.0, sqrt(p) * look.gain);
  let c = wheel[hue(a)];
  let rgb = vec3u(vec3f(f32(c & 255u), f32((c >> 8u) & 255u), f32((c >> 16u) & 255u)) * v);
  pixels[k] = 0xff000000u | (rgb.z << 16u) | (rgb.y << 8u) | rgb.x;
  if (p > look.least) {
    let slot = atomicAdd(&large.count, 1u);
    if (slot < look.room) { large.items[slot * 3u] = k; large.items[slot * 3u + 1u] = bitcast<u32>(a.x); large.items[slot * 3u + 2u] = bitcast<u32>(a.y); }
  }
}`;

/** The least number of qubits this engine takes. Below it, waking the graphics chip costs more than the work. */
export const FEWEST = 18;
const OP = 64, STRIDE = 256, NEAR = 64;

interface Block { bits: number[]; ops: Op[] }
/** Groups operations that move amplitudes along at most four bits together. */
export function fuse(all: Op[]): Block[] {
  const out: Block[] = [];
  let now: Block | null = null;
  for (const op of all) {
    const extra: number[] = [];
    for (let b = 0; b < 20; b++) if (op.flip & (1 << b) && !now?.bits.includes(b)) extra.push(b);
    if (!now || now.bits.length + extra.length > 4) { now = { bits: [], ops: [] }; out.push(now); extra.length = 0; for (let b = 0; b < 20; b++) if (op.flip & (1 << b)) extra.push(b); }
    now.bits.push(...extra);
    now.ops.push(op);
  }
  for (const block of out) {
    for (let b = 0; block.bits.length < 4; b++) if (!block.bits.includes(b)) block.bits.push(b);
    block.bits.sort((a, b) => a - b);
  }
  return out;
}

export class Gpu {
  readonly device: GPUDevice;
  private run: GPUComputePipeline; private look: GPUComputePipeline;
  private n = 0;
  private state!: GPUBuffer; private before!: GPUBuffer; private pixels!: GPUBuffer; private read!: GPUBuffer; private pull!: GPUBuffer;
  private large: GPUBuffer; private lookAt: GPUBuffer; private wheel: GPUBuffer;
  private ops: GPUBuffer; private blocks: GPUBuffer;
  private constructor(device: GPUDevice, run: GPUComputePipeline, look: GPUComputePipeline, wheel: Uint8Array) {
    this.device = device; this.run = run; this.look = look;
    const make = (size: number, usage: number) => device.createBuffer({ size, usage: usage | GPUBufferUsage.COPY_DST });
    this.large = make(16 + LIST * 12, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC);
    this.lookAt = make(16, GPUBufferUsage.UNIFORM);
    this.wheel = make(1024, GPUBufferUsage.STORAGE);
    this.ops = make(OP * 64, GPUBufferUsage.STORAGE);
    this.blocks = make(STRIDE * 16, GPUBufferUsage.UNIFORM);
    device.queue.writeBuffer(this.wheel, 0, Uint32Array.from({ length: 256 }, (_, k) => wheel[3 * k] | (wheel[3 * k + 1] << 8) | (wheel[3 * k + 2] << 16)));
  }
  /** Null where there is no WebGPU. */
  static async open(wheel: Uint8Array): Promise<Gpu | null> {
    try {
      const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
      if (!adapter) return null;
      const device = await adapter.requestDevice();
      const pipe = (code: string) => device.createComputePipelineAsync({ layout: 'auto', compute: { module: device.createShaderModule({ code }), entryPoint: 'main' } });
      // The block's place in its buffer changes from pass to pass, so this layout is written out.
      const buffer = (binding: number, type: GPUBufferBindingType, moving = false) => ({ binding, visibility: GPUShaderStage.COMPUTE, buffer: { type, hasDynamicOffset: moving } });
      const layout = device.createPipelineLayout({ bindGroupLayouts: [device.createBindGroupLayout({ entries: [buffer(0, 'storage'), buffer(1, 'read-only-storage'), buffer(2, 'uniform', true)] })] });
      const run = await device.createComputePipelineAsync({ layout, compute: { module: device.createShaderModule({ code: APPLY }), entryPoint: 'main' } });
      return new Gpu(device, run, await pipe(SEE), wheel);
    } catch { return null; }
  }

  start(n: number) {
    if (n !== this.n) {
      for (const b of [this.state, this.before, this.pixels, this.read, this.pull]) b?.destroy();
      const { STORAGE, COPY_SRC, COPY_DST, MAP_READ } = GPUBufferUsage, make = (size: number, usage: number) => this.device.createBuffer({ size, usage });
      this.n = n;
      this.state = make(8 << n, STORAGE | COPY_SRC | COPY_DST);
      this.before = make(8 << n, COPY_SRC | COPY_DST);
      this.pixels = make(4 << n, STORAGE | COPY_SRC);
      this.read = make((4 << n) + 16 + LIST * 12 + NEAR * 8, MAP_READ | COPY_DST);
      this.pull = make(8 << n, MAP_READ | COPY_DST);
    }
    const e = this.device.createCommandEncoder();
    e.clearBuffer(this.state);
    this.device.queue.submit([e.finish()]);
    this.device.queue.writeBuffer(this.state, 0, new Float32Array([1, 0]));
  }
  private move(from: GPUBuffer, to: GPUBuffer) { const e = this.device.createCommandEncoder(); e.copyBufferToBuffer(from, 0, to, 0, 8 << this.n); this.device.queue.submit([e.finish()]); }
  save() { this.move(this.state, this.before); }
  load() { this.move(this.before, this.state); }
  push(amplitudes: Float32Array<ArrayBuffer>) { this.device.queue.writeBuffer(this.state, 0, amplitudes); }

  apply(all: Work[], repeat = 1) {
    const blocks = fuse(all as Op[]);
    if (!blocks.length) return;
    const count = blocks.reduce((s, b) => s + b.ops.length, 0), grow = (old: GPUBuffer, size: number) => {
      if (old.size >= size) return old;
      old.destroy();
      return this.device.createBuffer({ size: size * 2, usage: old.usage });
    };
    this.ops = grow(this.ops, count * OP); this.blocks = grow(this.blocks, blocks.length * STRIDE);
    const ops = new ArrayBuffer(count * OP), places = new Uint32Array((blocks.length * STRIDE) / 4), whole = (1 << this.n) - 1;
    let o = 0;
    blocks.forEach((b, k) => {
      places.set([...b.bits, o, b.ops.length], (k * STRIDE) / 4);
      const inside = b.bits.reduce((s, x) => s | (1 << x), 0), local = (x: number) => b.bits.reduce((s, bit, i) => s | (((x >> bit) & 1) << i), 0);
      for (const op of b.ops) {
        new Uint32Array(ops, o * OP, 5).set([local(op.mask), local(op.value), local(op.flip), op.mask & ~inside & whole, op.value & ~inside & whole]);
        new Float32Array(ops, o * OP + 32, 8).set(op.m);
        o++;
      }
    });
    this.device.queue.writeBuffer(this.ops, 0, ops);
    this.device.queue.writeBuffer(this.blocks, 0, places);
    const group = this.device.createBindGroup({ layout: this.run.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: this.state } }, { binding: 1, resource: { buffer: this.ops } }, { binding: 2, resource: { buffer: this.blocks, size: 32 } }] });
    const e = this.device.createCommandEncoder(), pass = e.beginComputePass(), groups = Math.max(1, (1 << (this.n - 4)) / 64);
    pass.setPipeline(this.run);
    for (let r = 0; r < repeat; r++) for (let k = 0; k < blocks.length; k++) { pass.setBindGroup(0, group, [k * STRIDE]); pass.dispatchWorkgroups(groups); }
    pass.end();
    this.device.queue.submit([e.finish()]);
  }

  /** The picture of the state and its large amplitudes, as cpu.ts makes them. */
  async see(gain: number, least: number, places: number[] = []) {
    const size = 4 << this.n, { device } = this, read = this.read, look = new ArrayBuffer(16);
    new Float32Array(look, 0, 2).set([gain, least]); new Uint32Array(look, 8, 1)[0] = LIST;
    device.queue.writeBuffer(this.lookAt, 0, look);
    const e = device.createCommandEncoder();
    e.clearBuffer(this.large, 0, 4);
    const pass = e.beginComputePass();
    pass.setPipeline(this.look);
    pass.setBindGroup(0, device.createBindGroup({ layout: this.look.getBindGroupLayout(0), entries: [this.state, this.pixels, this.large, this.lookAt, this.wheel].map((buffer, binding) => ({ binding, resource: { buffer } })) }));
    pass.dispatchWorkgroups(Math.max(1, (1 << this.n) / 64));
    pass.end();
    e.copyBufferToBuffer(this.pixels, 0, read, 0, size);
    e.copyBufferToBuffer(this.large, 0, read, size, 16 + LIST * 12);
    const after = size + 16 + LIST * 12;
    places.slice(0, NEAR).forEach((k, i) => e.copyBufferToBuffer(this.state, 8 * k, read, after + 8 * i, 8));
    device.queue.submit([e.finish()]);
    await read.mapAsync(GPUMapMode.READ);
    const all = read.getMappedRange(), near = new Float32Array(all, after, 2 * Math.min(NEAR, places.length)).slice(), count = Math.min(LIST, new Uint32Array(all, size, 1)[0]);
    const pixels = new Uint8ClampedArray(all, 0, size).slice(), index = new Uint32Array(all, size + 4, count * 3).slice();
    read.unmap();
    return { pixels, count, near, index, value: new Float32Array(index.buffer) };
  }
  /** All amplitudes, copied into `to`. */
  async fetch(to: () => Float32Array) {
    this.move(this.state, this.pull);
    await this.pull.mapAsync(GPUMapMode.READ);
    to().set(new Float32Array(this.pull.getMappedRange()));
    this.pull.unmap();
  }
}
