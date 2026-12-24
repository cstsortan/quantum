// Runs both engines in a real browser: the graphics engine must agree with the processor engine, and both are timed.
//   node test/engines.mjs [chromium]
import { loadavg } from 'node:os';
import { chromium, devices, webkit } from 'playwright';
import { createServer } from 'vite';
const server = await createServer({ server: { port: 0 }, logLevel: 'error' });
await server.listen();
const browser = process.argv.includes('chromium') ? await chromium.launch({ channel: 'chromium', args: ['--enable-unsafe-webgpu', '--use-angle=metal'] }) : await webkit.launch();
const page = await (await browser.newContext(devices['iPhone 14'])).newPage();
page.on('console', (m) => console.log(m.text())); page.on('pageerror', (e) => console.log(String(e)));
await page.goto(`${server.resolvedUrls.local[0]}test/engines.html`);
const out = await page.evaluate(async () => {
  const [{ Cpu }, { Gpu }, { Machine }, { WHEEL }, { work }, { backwards }, { default: url }] = await Promise.all(['/src/cpu.ts', '/src/gpu.ts', '/src/machine.ts', '/src/colour.ts', '/src/gates.ts', '/src/shor.ts', '/src/statevector.wasm?url'].map((p) => import(/* @vite-ignore */ p)));
  const cpu = await Cpu.load(await (await fetch(url)).arrayBuffer()), gpu = await Gpu.open(WHEEL), out = { gpu: !!gpu };
  cpu.setWheel(WHEEL);
  let seed = 11; const dice = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
  const gates = (n, count) => Array.from({ length: count }, () => {
    const wires = Array.from({ length: n }, (_, w) => w).sort(() => dice() - 0.5), kind = ['H', 'X', 'Y', 'Z', 'S', 'T', 'RX', 'RY', 'RZ', 'P', 'SWAP'][Math.floor(dice() * 11)];
    return { kind, col: 0, wire: wires.pop(), other: kind === 'SWAP' ? wires.pop() : undefined, angle: dice() * 6 - 3, controls: wires.slice(0, Math.floor(dice() * 3)) };
  });
  const median = (xs) => xs.sort((a, b) => a - b)[xs.length >> 1], time = async (f, times = 7) => { const all = []; for (let k = 0; k < times; k++) { const t = performance.now(); await f(); all.push(performance.now() - t); } return Math.round(median(all) * 100) / 100; };
  if (gpu) for (const n of [18, 19, 20]) {
    const works = [...Array.from({ length: n }, (_, w) => ({ kind: 'H', col: 0, wire: w, controls: [] })), ...gates(n, 60)].flatMap((g) => work(g, n));
    const a = new Machine(cpu, null), b = new Machine(cpu, gpu);
    a.start(n); a.apply(works); const want = cpu.state(0, n).slice(), wantView = await a.see();
    b.start(n); b.apply(works); const gotView = await b.see(); await b.settle(); const got = cpu.state(0, n);
    let worst = 0, sum = 0; for (let k = 0; k < want.length; k++) { worst = Math.max(worst, Math.abs(want[k] - got[k])); sum += got[k] ** 2; }
    let pixels = 0; for (let k = 0; k < wantView.pixels.length; k++) if (Math.abs(wantView.pixels[k] - gotView.pixels[k]) > 12) pixels++;
    out[`agree ${n}`] = { engine: b.engine, worst: worst * 2 ** (n / 2), whole: sum, large: [wantView.count, gotView.count], pixelsOff: pixels / wantView.pixels.length };
  }
  for (const g of gpu ? [null, gpu] : [null]) for (const n of [10, 14, 16, 18, 20]) {
    if (g && n < 18) continue;
    const m = new Machine(cpu, g), layer = Array.from({ length: n }, (_, w) => ({ kind: 'H', col: 0, wire: w, controls: [] })).flatMap((x) => work(x, n)), qft = backwards(n, 0).flatMap((x) => work(x, n));
    const grover = [{ kind: 'FLIP', col: 0, wire: 0, controls: [], size: n, number: 5 }, { kind: 'MIRROR', col: 0, wire: 0, controls: [], size: n }].flatMap((x) => work(x, n));
    m.start(n); m.apply(layer);
    const done = () => (g ? g.device.queue.onSubmittedWorkDone() : 0), many = n < 18 ? 20 : g ? 10 : 2;
    out[`${m.engine} ${n}`] = {
      oneGate: Math.round((await time(async () => { m.apply(layer.slice(0, 1), many); await done(); })) / many * 1000) / 1000,
      grover: Math.round((await time(async () => { m.apply(grover, many); await done(); })) / many * 1000) / 1000,
      qft: await time(async () => { m.apply(qft); await done(); }), see: await time(() => m.see()),
    };
  }
  return out;
});
console.log(JSON.stringify({ load: loadavg()[0], ...out }, null, 1));
await browser.close(); await server.close();
process.exit(0);
