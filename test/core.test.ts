// The simulator against a slow, plain one in 64-bit numbers, and the algorithms against what theory says.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { addWire, columns, dropWire, fits, fresh, moveEnd, place, read, tidy, without, write, type Circuit } from '../src/circuit.ts';
import { Cpu } from '../src/cpu.ts';
import { bitOf, matrix, phaseOf, work, type Gate, type Kind } from '../src/gates.ts';
import { fuse } from '../src/gpu.ts';
import { insight, levels, Machine, Run } from '../src/machine.ts';
import { decode, guesses, PUZZLES, shor } from '../src/shor.ts';

const cpu = await Cpu.load(readFileSync(new URL('../src/statevector.wasm', import.meta.url)));
const machine = new Machine(cpu, null), close = (a: number, b: number, by = 1e-5, what = '') => assert.ok(Math.abs(a - b) < by, `${what} ${a} is not ${b}`);
const run = async (c: Circuit) => { const r = new Run(machine, c); await r.to(columns(c)); return r; };
const chances = (n: number) => { const a = cpu.state(0, n); return Array.from({ length: 2 ** n }, (_, k) => a[2 * k] ** 2 + a[2 * k + 1] ** 2); };
let seed = 7; const dice = () => ((seed = (seed * 48271) % 2147483647) / 2147483647), pick = (n: number) => Math.floor(dice() * n);

/** The textbook way: write out the whole matrix element by element, one gate at a time. */
function plain(c: Circuit): [number, number][] {
  let a: [number, number][] = Array.from({ length: 2 ** c.n }, (_, k) => [k ? 0 : 1, 0]);
  for (const g of c.gates) {
    const ph = phaseOf(g), m = ph === null && g.kind !== 'SWAP' ? matrix(g.kind, g.angle ?? 0, 1) : [1, 0, 0, 0, 0, 0, Math.cos(ph ?? 0), Math.sin(ph ?? 0)];
    const t = bitOf(g.wire, c.n), out: [number, number][] = a.map(() => [0, 0]);
    a.forEach(([re, im], k) => {
      const go = g.controls.every((w) => k & bitOf(w, c.n));
      if (!go) { out[k][0] += re; out[k][1] += im; return; }
      if (g.kind === 'SWAP') { const o = bitOf(g.other!, c.n), b = !!(k & t) !== !!(k & o) ? k ^ t ^ o : k; out[b][0] += re; out[b][1] += im; return; }
      const from = k & t ? 1 : 0;
      for (const to of [0, 1]) { const i = 2 * (2 * to + from), j = to ? k | t : k & ~t; out[j][0] += m[i] * re - m[i + 1] * im; out[j][1] += m[i] * im + m[i + 1] * re; }
    });
    a = out;
  }
  return a;
}
function random(n: number, count: number): Circuit {
  const kinds: Kind[] = ['H', 'X', 'Y', 'Z', 'S', 'T', 'RX', 'RY', 'RZ', 'P', 'SWAP'], gates: Gate[] = [];
  for (let col = 0; col < count; col++) {
    const wires = Array.from({ length: n }, (_, w) => w).sort(() => dice() - 0.5), kind = n > 1 ? kinds[pick(11)] : kinds[pick(10)], g: Gate = { kind, col, wire: wires.pop()!, controls: [] };
    if (kind === 'SWAP') g.other = wires.pop()!;
    if ('RXRYRZP'.includes(kind) && kind !== 'X' && kind !== 'Y' && kind !== 'Z') g.angle = dice() * 6 - 3;
    if (kind === 'S' || kind === 'T') g.back = dice() < 0.5;
    g.controls = wires.slice(0, pick(Math.min(4, wires.length + 1)));
    gates.push(g);
  }
  return { n, gates };
}

test('random circuits agree with the plain simulator', async () => {
  for (let k = 0; k < 60; k++) {
    const c = random(1 + (k % 8), 30), want = plain(c);
    await run(c);
    const got = cpu.state(0, c.n);
    want.forEach(([re, im], i) => { close(got[2 * i], re, 3e-6, write(c)); close(got[2 * i + 1], im, 3e-6, write(c)); });
  }
});
test('qubits that are tied read alike, also when a step is shown little by little', async () => {
  const seen = new Set<string>();
  for (let k = 0; k < 60; k++) {
    const r = new Run(machine, read('3_H.0.0_X.1.1.c0_X.2.2.c1_M.3.0_M.3.1_M.3.2')!);
    await r.to(3); await r.open();
    r.part(0.5); close(cpu.chance(0, 3, 0, 0), 1);
    r.part(0); await r.to(4);
    const got = [...r.seen.values()].map((s) => s.bit).join('');
    assert.ok(got === '000' || got === '111', got); seen.add(got);
    close(chances(3)[parseInt(got, 2)], 1);
  }
  assert.equal(seen.size, 2);
});
test('two halves of any gate make the gate', () => {
  for (let k = 0; k < 60; k++) {
    const c = random(4, 6), g = c.gates[5];
    machine.start(4); for (const o of c.gates.slice(0, 5)) machine.apply(work(o, 4));
    cpu.copy(1, 0, 4);
    machine.apply(work(g, 4)); const whole = cpu.state(0, 4).slice();
    cpu.copy(0, 1, 4); machine.apply(work(g, 4, 0.3)); machine.apply(work(g, 4, 0.7));
    cpu.state(0, 4).forEach((x, i) => close(x, whole[i], 1e-5, write({ n: 4, gates: [g] })));
  }
});
test('fusing keeps every operation in order and at most four moving bits', () => {
  const all = random(12, 80).gates.flatMap((g) => work(g, 12)) as Parameters<typeof fuse>[0], blocks = fuse(all);
  assert.deepEqual(blocks.flatMap((b) => b.ops), all);
  for (const b of blocks) { assert.equal(new Set(b.bits).size, 4); for (const o of b.ops) for (let k = 0; k < 20; k++) if (o.flip & (1 << k)) assert.ok(b.bits.includes(k)); }
});
test('a Bell pair: agreeing results, one half unknown alone, two shared bits', async () => {
  const c = read('2_H.0.0_X.1.1.c0')!, r = await run(c), i = insight(machine);
  for (const b of i.balls) close(Math.hypot(...b), 0, 1e-6);
  close(i.shared![0][1], 2, 1e-5);
  const { counts } = await r.shots(4000);
  assert.deepEqual([...counts.keys()].sort(), ['00', '11']);
  close(counts.get('00')! / 4000, 0.5, 0.05);
});
test('Bloch vectors and shared information of known states', async () => {
  await run(read('3_H.0.0_X.1.1.c0_X.2.2.c1')!);
  close(insight(machine).shared![0][2], 1, 1e-5, 'three in a row share one bit');
  await run(read('2_H.0.0_S.1.0')!);
  const [x, y, z] = insight(machine).balls[0]; close(x, 0); close(y, 1); close(z, 0);
  assert.equal(insight(machine).shared![0][1], 0);
  levels(Float64Array.from({ length: 32 }, (_, k) => (k % 10 === 0 ? k / 10 : 0))).forEach((v, k) => close(v, k, 1e-9));
});
test('teleportation delivers any state, and shots with a measurement in the middle count right', async () => {
  for (let k = 0; k < 12; k++) {
    const a = dice() * 3, b = dice() * 6;
    const c: Circuit = tidy({ n: 3, gates: [{ kind: 'RY', col: 0, wire: 0, controls: [], angle: a }, { kind: 'P', col: 1, wire: 0, controls: [], angle: b }, ...read('3_H.0.1_X.1.2.c1_X.2.1.c0_H.3.0_M.4.0_M.4.1_X.5.2.c1_Z.6.2.c0')!.gates.map((g) => ({ ...g, col: g.col + 2 }))] });
    await run(c);
    const [x, y, z] = insight(machine).balls[2];
    close(x, Math.sin(a) * Math.cos(b)); close(y, Math.sin(a) * Math.sin(b)); close(z, Math.cos(a));
  }
  const r = await run(read('2_H.0.0_M.1.0_H.2.0_X.3.1.c0_M.4.1')!), { counts, done } = await r.shots(8000);
  assert.equal(done, 8000); assert.equal([...counts.values()].reduce((s, x) => s + x), 8000);
  for (const l of ['00', '01', '10', '11']) close(counts.get(l)! / 8000, 0.25, 0.03, l);
});
test('Grover finds the marked item with the chance theory gives', async () => {
  for (const [n, rounds] of [[4, 3], [7, 8], [10, 25], [14, 100]]) {
    const mark = pick(2 ** n), one: Gate = { kind: 'FLIP', col: 0, wire: 0, controls: [], size: n, number: mark }, two: Gate = { kind: 'MIRROR', col: 1, wire: 0, controls: [], size: n };
    machine.start(n); for (let w = 0; w < n; w++) machine.apply(work({ kind: 'H', col: 0, wire: w, controls: [] }, n));
    const turn = Math.asin(2 ** (-n / 2));
    for (let k = 1; k <= rounds; k++) { machine.apply([...work(one, n), ...work(two, n)]); close(chances(n)[mark], Math.sin((2 * k + 1) * turn) ** 2, 2e-5); }
    assert.ok(chances(n)[mark] > 0.95);
  }
});
test('Shor: the period of every guess, and the factors', async () => {
  for (const p of PUZZLES) for (const guess of guesses(p.modulus)) {
    const c = shor(p, guess), r = await run(c), all = chances(c.n), byValue = new Array<number>(2 ** p.count).fill(0);
    all.forEach((x, k) => { byValue[k >> p.width] += x; });
    close(byValue.reduce((s, x) => s + x), 1, 1e-4);
    let order = 1; for (let x = guess; x !== 1; x = (x * guess) % p.modulus) order++;
    let found = 0;
    byValue.forEach((x, v) => { if (x < 1e-9) return; const d = decode(v, p, guess); if (d.period) assert.equal(d.period % order, 0); if (d.factors) { assert.equal(d.factors[0] * d.factors[1], p.modulus); found += x; } });
    const half = guess ** (order / 2) % p.modulus;
    if (order % 2 === 0 && half !== p.modulus - 1) assert.ok(found > 0.4, `${guess} mod ${p.modulus}: ${found}`);
    assert.equal(r.at, c.marks.end);
  }
});
test('editing: placing, moving ends, dropping wires, links', () => {
  let c: Circuit = { n: 3, gates: [] };
  c = place(c, fresh('H', 0, 0, 3)!); c = place(c, fresh('CX', 0, 1, 3)!); c = place(c, fresh('CX', 1, 1, 3)!);
  assert.equal(columns(c), 3); assert.ok(c.gates.every((g) => fits(c, g, g)));
  assert.equal(write(c), '3_H.0.0_X.1.2.c1_X.2.1.c0');
  assert.deepEqual(moveEnd(c.gates[2], 1, 2), { kind: 'X', col: 2, wire: 2, controls: [0] });
  assert.equal(columns(without(c, c.gates[1])), 2);
  assert.equal(dropWire(c).gates.length, 2); assert.equal(addWire(c).n, 4);
  for (let k = 0; k < 40; k++) { const r = tidy(random(1 + (k % 20), 20)), back = read(write(r))!; assert.equal(write(back), write(r)); }
  for (const bad of ['', '0', '21', '2_H.0.2', '2_X.0.0.c0', '2_Q.0.0', '2_H.0.0_H.0.0', '2_RX.0.0.aNaN', '3_SWAP.0.0', '2_TIMES.0.0', '2_H.0.0.c5', '<img>']) assert.equal(read(bad), null, bad);
});
