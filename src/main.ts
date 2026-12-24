import './style.css';
import wasm from './statevector.wasm?url';
import { CSS, WHEEL } from './colour.ts';
import { Cpu } from './cpu.ts';
import { columns, place, read, without, write, type Circuit, type Key } from './circuit.ts';
import { DEMOS, Fill, rings, type Choice, type Demo, type Grover } from './demos.ts';
import { answerAt, bits, count, paint, percent, split, type Look, type Spot } from './field.ts';
import { work } from './gates.ts';
import { Gpu } from './gpu.ts';
import { Machine, NOW, Run } from './machine.ts';
import { picture } from './share.ts';
import * as sheets from './sheets.ts';
import { calm, frame, Stage, type Job } from './stage.ts';
import { EDIT, face, SHOW, Track } from './track.ts';

declare global { interface Window { umami?: { track(name: string, data?: Record<string, unknown>): void } } }
const track = (name: string, data?: Record<string, unknown>) => { try { window.umami?.track(name, data); } catch { /* counting is never worth an error */ } };
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T, HOME = 'https://quantum.tsortanidis.app/';
const panel = $('panel'), canvas = $<HTMLCanvasElement>('field'), caption = $('caption'), ctx = canvas.getContext('2d')!;
document.documentElement.style.setProperty('--wheel', `conic-gradient(${Array.from({ length: 33 }, (_, k) => CSS[(k * 8) & 255]).join(', ')})`);

let stage: Stage, machine: Machine, demos: Demo[] = [], spots: Spot[] = [];
let view: 'home' | 'build' | 'demo' = 'home', demo: Demo | null = null, step = 0, busy = false;

// ---- The window.
function look(): Look {
  const scale = Math.min(3, devicePixelRatio || 1);
  if (view === 'demo' && demo) return { scale, ring: demo.ring?.() ?? null, across: demo.across, name: demo.label?.bind(demo) };
  return { scale, name: view === 'home' ? () => '' : undefined, labels: view !== 'home' };
}
/** The part of the window that holds the bubbles: room for the words below, and for the names of rows and columns of a chart. */
function inner() {
  const b = canvas.getBoundingClientRect(), chart = view === 'demo' && !!demo?.across, p = 11, left = chart ? 34 : p, low = (view === 'home' ? p : 44) + (chart ? 14 : 0);
  return { x: left, y: chart ? 16 : p, w: b.width - left - (chart ? 16 : p), h: b.height - (chart ? 16 : p) - low };
}
function draw() {
  const l = look(), b = canvas.getBoundingClientRect(), w = Math.round(b.width * l.scale), h = Math.round(b.height * l.scale), r = inner();
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h);
  if (stage.view && r.w > 0 && r.h > 0) spots = paint(ctx, Math.round(r.x * l.scale), Math.round(r.y * l.scale), Math.floor(r.w * l.scale), Math.floor(r.h * l.scale), stage.view, l);
  shown?.balls(stage.insight);
}
let shown: Track | null = null;
const say = (text: string) => { if (caption.textContent !== text) caption.textContent = text; };

canvas.addEventListener('click', (e) => {
  if (!stage?.view) return;
  const b = canvas.getBoundingClientRect(), r = inner(), l = look(), k = answerAt((e.clientX - b.left - r.x) * l.scale, (e.clientY - b.top - r.y) * l.scale, stage.view, spots, r.w * l.scale, r.h * l.scale, l.across);
  if (k === null || busy || view === 'home' || (demo?.drag && moved)) return;
  void stage.do(async (job) => {
    if (view === 'demo' && demo?.tap && (await demo.tap(k, step, job))) { aim(); await stage.show(); return; }
    await machine.settle();
    const a = machine.cpu.state(NOW, machine.n), re = a[2 * k], im = a[2 * k + 1], p = re * re + im * im, name = l.name?.(k) || bits(k, machine.n);
    say(p < 1e-9 ? `${name}: no chance` : `${name}: ${percent(p)}, phase ${Math.round(((Math.atan2(im, re) * 180) / Math.PI + 360) % 360)}°`);
  });
});

// A finger on the home picture, or on the million of the last demo, moves the rings.
let finger: [number, number] | null = null, touched = -1e9, moved = false;
const place01 = (e: PointerEvent): [number, number] => { const b = canvas.getBoundingClientRect(), r = inner(), cut = (x: number) => Math.min(1, Math.max(0, x)); return [cut((e.clientX - b.left - r.x) / r.w), cut((e.clientY - b.top - r.y) / r.h)]; };
canvas.addEventListener('pointerdown', (e) => { moved = false; if (view === 'home' || demo?.drag) { finger = place01(e); touched = performance.now(); canvas.setPointerCapture(e.pointerId); } });
canvas.addEventListener('pointermove', (e) => {
  if (!finger) return;
  finger = place01(e); touched = performance.now();
  const d = demo;
  if (moved || busy || !d?.drag) return;
  moved = true;
  void stage.do(async (job) => { while (finger && !job.stop && demo === d) { d.drag!(...finger); await stage.show(false); await frame(); } await stage.show(); });
});
for (const end of ['pointerup', 'pointercancel']) canvas.addEventListener(end, () => { finger = null; });

// ---- Home: a real circuit runs behind the title. One bubble becomes thousands, and back.
function home() {
  view = 'home'; demo = null; shown = null; machine.lens = null;
  frameFor('A quantum computer in your pocket');
  panel.innerHTML = `<p class="lead">An exact simulator, up to 20 qubits. Each bubble is one possible answer.</p>
    <div class="demos">${demos.map((d) => `<button class="key" data-demo="${d.id}"><b>${d.name}</b><span>${d.formal}</span></button>`).join('')}</div>
    <button class="main" data-build>Build a circuit</button>`;
  say('');
  void stage.do(attract);
}
async function attract(job: Job) {
  const box = inner(), n = box.w > 1.45 * box.h ? 13 : 14, across = split(n, box.w, box.h), h = Array.from({ length: n }, (_, w) => (w * 5) % n), late = 0.3, total = 1 + (n - 1) * late;
  machine.start(n);
  let cx = 0.5, cy = 0.5;
  const show = (mix: number, tight: number, t: number) => {
    const [x, y] = finger ?? (performance.now() - touched < 1500 ? [cx, cy] : [0.5 + 0.34 * Math.sin(t * 0.31), 0.5 + 0.3 * Math.cos(t * 0.23)]);
    cx += (x - cx) * (finger ? 0.35 : 0.06); cy += (y - cy) * (finger ? 0.35 : 0.06);
    machine.start(n);
    h.forEach((wire, i) => { const u = Math.min(1, Math.max(0, mix * total - i * late)); if (u > 0) machine.apply(work({ kind: 'H', col: 0, wire, controls: [] }, n, u * u * (3 - 2 * u))); });
    if (tight > 0) machine.apply(rings(n, across, tight, cx, cy));
    return stage.show(false);
  };
  if (calm()) { await show(1, 40, 1); return; }
  let start = (await frame()) - 4600; // straight to the rings, the first thing anyone sees
  for (let t = 4.6; !job.stop; t = ((await frame()) - start) / 1000) {
    if (document.hidden) continue;
    if (finger && (t % 26 < 9 || t % 26 > 15)) { start -= (((9 - (t % 26)) + 26) % 26) * 1000; t = (performance.now() - start) / 1000; } // a touch goes straight to the rings
    const c = t % 26, ease = (x: number) => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };
    await show(c < 20 ? Math.min(1, 0.02 + c / 4) : Math.max(0, 1 - (c - 20.5) / 4.5), 62 * ease((c - 4.6) / 5) * (1 - ease((c - 16) / 4)), t);
  }
}

// ---- Guided demos.
function openDemo(id: string) {
  const d = demos.find((o) => o.id === id);
  if (!d) { home(); return; }
  track('demo', { demo: id });
  view = 'demo'; demo = d; step = 0; shown = null;
  frameFor(d.formal);
  if (d instanceof Fill) d.split = (n) => { const r = inner(); return split(n, r.w, r.h); };
  history.replaceState(null, '', `#${id}`);
  steady();
  void go(0, true);
}
/** Gives the words of a demo the room its longest step needs, so that the window keeps its size. */
function steady() {
  const d = demo!, was = step;
  panel.style.setProperty('--tall', '0px');
  let most = 0;
  for (step = 0; step < d.steps; step++) { tell(); const s = panel.querySelector<HTMLElement>('.story')!, stages = panel.querySelector<HTMLElement>('.stages'); const p = d.page(step), later = 'tally' in p && !p.tally ? 84 : p.curve ? 24 : 0; most = Math.max(most, s.scrollHeight + later + (stages ? stages.offsetHeight + 10 : 0)); }
  step = was; tell();
  panel.style.setProperty('--tall', `${Math.min(most, innerHeight * (innerWidth > innerHeight ? 0.62 : 0.46))}px`);
}
function aim() {
  const k = view === 'demo' ? demo?.lens?.() ?? null : null, r = inner();
  machine.lens = null;
  if (k === null) return;
  machine.lens = { k, cols: 2 ** split((demo as Grover).n, r.w, r.h) };
}
async function go(to: number, forward: boolean) {
  const d = demo!;
  step = to; busy = true; tell();
  await stage.do(async (job) => {
    aim();
    (d as unknown as { each: () => void }).each = tick;
    await d.go(to, forward, job);
    if (demo !== d || step !== to) return;
    if (!job.stop) { busy = false; tell(); draw(); }
  });
  if (to === d.steps - 1 && demo === d) track('demo-finished', { demo: d.id });
}
/** What changes while a step runs: the words in the window, the line on the wires, the curve. */
function tick() {
  if (!demo) return;
  say(demo.caption?.(step) ?? '');
  if (shown && demo.at) shown.head(demo.at(), busy ? demo.at() : -1);
  const c = panel.querySelector<HTMLCanvasElement>('.curve'), page = c && demo.page(step);
  if (!c || !page?.curve) return;
  curve(c, page.curve);
  const title = panel.querySelector('.story h2')!; // past the best moment the story changes while the rounds go on
  if (title.textContent !== page.title) { title.textContent = page.title; title.nextElementSibling!.textContent = page.text; }
}
function tell() {
  document.body.toggleAttribute('data-busy', busy);
  const d = demo!, p = d.page(step), last = step === d.steps - 1, waits = busy && p.wait;
  shown = null;
  const pictureOf = d.circuit?.() ?? null;
  panel.innerHTML = `${pictureOf ? '<div id="track"></div>' : ''}<div class="words">
    ${p.stages ? `<div class="stages">${p.stages.names.map((s, k) => `<span class="${k === p.stages!.at ? 'on' : ''}">${s}</span>`).join('')}</div>` : ''}
    <div class="story"><h2>${waits ? p.wait : p.title}</h2>${waits ? '' : `<p>${p.text}</p>`}
    ${p.curve ? '<canvas class="curve"></canvas>' : ''}${!busy && p.tally ? bars(p.tally.counts, p.tally.done, p.tally.expect) : ''}
    ${p.sliders ? p.sliders.map(([id, label, v, lo, hi, by, words]) => `<label class="slider"><span>${label}</span><input type="range" data-slide="${id}" min="${lo}" max="${hi}" step="${by}" value="${v}"><output>${words}</output></label>`).join('') : ''}
    ${p.choices ? `<div class="choices">${(busy && p.curve ? [{ act: 'pause', label: 'Pause' } as Choice] : p.choices).map((c) => `<button data-act="${c.act}" class="${c.on ? 'on' : ''}"${c.on === undefined ? '' : ` aria-pressed="${c.on}"`}${busy && !p.curve ? ' disabled' : ''}>${c.label}</button>`).join('')}</div>` : ''}</div></div>
    <div class="nav"><button class="round" data-step="-1" aria-label="Back"${step === 0 ? ' disabled' : ''}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg></button>
    <div class="dots" role="img" aria-label="Step ${step + 1} of ${d.steps}">${Array.from({ length: d.steps }, (_, k) => `<i class="${k <= step ? 'done' : ''}"></i>`).join('')}</div>
    <button class="main" data-step="1">${last ? (pictureOf && !['question'].includes(d.id) ? 'Open in editor' : 'More demos') : 'Next'}</button></div>`;
  if (pictureOf) { shown = new Track($('track'), SHOW); shown.at = d.at?.() ?? 0; shown.onBall = tapBall; shown.render(pictureOf); }
  tick();
}
function curve(c: HTMLCanvasElement, { points, most, shape }: NonNullable<ReturnType<Demo['page']>['curve']>) {
  const px = Math.min(3, devicePixelRatio || 1), b = c.getBoundingClientRect(), W = Math.round(b.width * px), H = Math.round(b.height * px), x = c.getContext('2d')!;
  if (!W) return;
  if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
  const at = (r: number, p: number): [number, number] => [8 * px + (r / most) * (W - 16 * px), H - 7 * px - p * (H - 14 * px)];
  x.clearRect(0, 0, W, H);
  x.lineJoin = 'round'; x.lineCap = 'round';
  x.strokeStyle = '#c98600'; x.lineWidth = 3 * px; x.beginPath();
  for (let k = 0; k <= 120; k++) x[k ? 'lineTo' : 'moveTo'](...at((k / 120) * most, shape((k / 120) * most)));
  x.stroke();
  x.fillStyle = '#20170a';
  if (points.length > 60) { x.strokeStyle = '#20170a'; x.lineWidth = 4 * px; x.beginPath(); points.forEach(([r, p], k) => x[k ? 'lineTo' : 'moveTo'](...at(r, p))); x.stroke(); }
  points.forEach(([r, p], k) => { const now = k === points.length - 1; if (points.length > 60 && !now) return; x.beginPath(); x.arc(...at(r, p), (now ? 6 : 3.4) * px, 0, 7); x.fill(); });
}
/** The most frequent readings, with a mark where theory puts them. */
function bars(counts: Map<string, number>, done: number, expect: ((label: string) => number) | null): string {
  const all = [...counts].sort((a, b) => b[1] - a[1]), some = all.slice(0, 8), rest = all.length - some.length;
  if (all.length <= 8) some.sort((a, b) => (a[0] < b[0] ? -1 : 1));
  const top = Math.max(...some.map(([l, v]) => Math.max(v / done, expect?.(l) ?? 0)));
  return `<div class="bars">${some.map(([l, v]) => `<span>${l}</span><span class="bar"><i style="width:${(v / done / top) * 97}%"></i>${expect ? `<u style="left:${(expect(l) / top) * 97}%"></u>` : ''}</span><span class="n">${count(v)}</span>`).join('')}</div>
    <p class="note">${count(done)} run${done > 1 ? 's' : ''}${rest > 0 ? `, and ${count(rest)} more different reading${rest > 1 ? 's' : ''}` : ''}.${expect ? ' The white mark is what theory expects.' : ''}</p>`;
}
const tapBall = (w: number) => { const i = stage.insight; if (i?.balls[w]) sheets.globe(w, i.balls[w], i.shared?.[w] ?? null); };

// ---- The editor.
const KEYS: Key[] = ['H', 'X', 'Y', 'Z', 'S', 'T', 'M', 'RX', 'RY', 'RZ', 'CX', 'CZ', 'SWAP', 'CCX'];
let circuit: Circuit = { n: 3, gates: [] }, past: Circuit[] = [], run: Run, editor: Track, results = false;
const keepCircuit = () => { history.replaceState(null, '', `#c=${write(circuit)}`); try { localStorage.setItem('circuit', write(circuit)); } catch { /* private mode */ } };

function build(c?: Circuit) {
  if (c) { circuit = c; past = []; }
  view = 'build'; demo = null; results = false; machine.lens = null;
  frameFor('Your circuit');
  keepCircuit();
  layBuild();
  void stage.do(async () => { run = new Run(machine, circuit); await run.to(run.length); await stage.show(); editor.head(run.at); told(); });
}
const icon = (d: string) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
function layBuild() {
  panel.innerHTML = `<div id="track"></div>
    <div class="tools"><button data-tool="undo" aria-label="Undo">${icon('<path d="M8 4L3.5 8.5 8 13M4 8.500h10a6 6 0 0 1 0 12H8"/>')}</button><button data-tool="start" aria-label="To the start">${icon('<path d="M6 5v14M19 5l-9 7 9 7z"/>')}</button><button data-tool="less" aria-label="One step back">${icon('<path d="M15 5l-7 7 7 7"/>')}</button><button data-tool="more" aria-label="One step on">${icon('<path d="M9 5l7 7-7 7"/>')}</button><button data-tool="play" aria-label="Play">${icon('<path d="M8 5l11 7-11 7z" style="fill:currentColor"/>')}</button><button class="main" data-tool="measure">Measure</button></div>
    <div class="keypad">${KEYS.map((k) => `<button data-key="${k}" aria-label="${sheets.ABOUT[k][0]}">${face(k)}</button>`).join('')}</div>`;
  shown = editor = new Track($('track'), EDIT);
  editor.edit = { change, seek, gate: (g) => sheets.gate(circuit, g, (now) => { const base = without(circuit, g); if (now) { const same = columns(base) < columns(circuit); change(place(same ? { n: base.n, gates: base.gates.map((o) => (o.col >= now.col ? { ...o, col: o.col + 1 } : o)) } : base, now), now.col); } else change(base, g.col); }) };
  editor.onBall = tapBall;
  editor.at = run?.at ?? 0;
  editor.render(circuit);
  for (const b of panel.querySelectorAll<HTMLElement>('[data-key]')) {
    const key = b.dataset.key as Key;
    b.addEventListener('pointerdown', (e) => editor.bring(e, key, b, () => arm(key)));
    b.addEventListener('click', (e) => { if (e.detail === 0) arm(key); }); // from the keyboard
  }
}
function arm(key: Key) {
  editor.armed = editor.armed === key ? null : key;
  for (const b of panel.querySelectorAll<HTMLElement>('[data-key]')) b.classList.toggle('on', b.dataset.key === editor.armed);
  editor.render();
  if (editor.armed) say(`${sheets.ABOUT[key][0]}. ${sheets.ABOUT[key][1]}`); else told();
}
function change(c: Circuit, col: number) {
  if (write(c) === write(circuit)) { editor.render(circuit); return; }
  if (c.gates.length > circuit.gates.length) track('gate', { gate: c.gates.find((g) => !circuit.gates.includes(g))?.kind });
  past.push(circuit); if (past.length > 100) past.shift();
  setCircuit(c, col);
}
function setCircuit(c: Circuit, col: number) {
  circuit = c; keepCircuit();
  for (const b of panel.querySelectorAll('.keypad .on')) b.classList.remove('on');
  editor.render(circuit);
  void stage.do(async (job) => {
    run = new Run(machine, circuit);
    await run.to(Math.min(col, run.length)); await stage.show();
    await stage.play(run, run.length, job, 620, () => { editor.head(run.at, run.at < run.length && !job.stop ? run.at : -1); told(); });
    editor.head(run.at); told();
  });
}
function seek(col: number) { void stage.do(async () => { await run.to(col); await stage.show(); editor.head(run.at); told(); }); }
/** What the last step did, in the window. */
function told() {
  if (view !== 'build' || results) return;
  const g = circuit.gates.filter((o) => o.col === run.at - 1), v = 2 ** circuit.n, read_ = g.filter((o) => o.kind === 'M').map((o) => `qubit ${o.wire + 1} reads ${[...run.seen].find(([k]) => k === `${o.col}.${o.wire}`)?.[1].bit}`);
  say(!circuit.gates.length ? `${circuit.n} qubit${circuit.n > 1 ? 's' : ''}, ${count(v)} possible answers` : run.at === 0 ? 'Before the first gate' : `Step ${run.at} of ${run.length}: ${read_.length ? read_.join(', ') : g.length === 1 ? sheets.aboutOf(g[0])[0] : `${g.length} gates at once`}`);
}
async function tool(name: string) {
  if (name === 'undo') { const c = past.pop(); if (c) setCircuit(c, columns(c)); return; }
  if (name === 'measure') { measure(1); return; }
  void stage.do(async (job) => {
    if (name === 'start') { run.again(); await stage.show(); }
    if (name === 'less') { await run.to(Math.max(0, run.at - 1)); await stage.show(); }
    if (name === 'more' && run.at < run.length) await stage.play(run, run.at + 1, job, 800, () => editor.head(run.at, run.at));
    if (name === 'play') { if (run.at >= run.length) { run.again(); await stage.show(); } await stage.play(run, run.length, job, 800, () => { editor.head(run.at, run.at < run.length ? run.at : -1); told(); }); }
    editor.head(run.at); told();
  });
}
/** Runs the circuit from start to end `times` times and counts what comes out. */
function measure(times: number) {
  track('measure', { shots: times });
  results = true;
  void stage.do(async () => {
    await run.to(run.length);
    const middle = circuit.gates.some((g) => g.kind === 'M'), all = !middle;
    let label = '', expect: ((l: string) => number) | null = null, tally: { counts: Map<string, number>; done: number };
    if (times === 1) {
      // One run: the window shows what is left after looking.
      if (middle) { run.again(); await run.to(run.length); }
      const k = await machine.look(); await stage.show();
      label = run.read.map((w) => bits(k, circuit.n)[w]).join('');
      if (middle) label = run.read.map((w) => { const last = circuit.gates.filter((g) => g.kind === 'M' && g.wire === w).at(-1)!; return run.seen.get(`${last.col}.${w}`)!.bit; }).join('');
      tally = { counts: new Map([[label, 1]]), done: 1 };
      run.at = Infinity; // the state was looked at: the next step starts from the beginning
    } else {
      if (run.at > run.length) await run.to(0);
      tally = await run.shots(times);
      await run.to(run.length); await stage.show();
      const p = new Map<string, number>();
      if (all) { await machine.settle(); const a = machine.cpu.state(NOW, circuit.n); for (const l of tally.counts.keys()) { const k = parseInt(l, 2); p.set(l, a[2 * k] ** 2 + a[2 * k + 1] ** 2); } expect = (l) => p.get(l) ?? 0; }
    }
    if (view !== 'build') return;
    const wires = run.read;
    panel.innerHTML = `<div class="story"><h2>${times === 1 ? `It reads ${label}` : `${count(tally.done)} runs`}</h2>
      <p>${times === 1 ? 'One look gives one answer, and the rest is gone. Run it many times to see the chances.' : 'Every run starts from the beginning and ends with one look.'}${wires.length < circuit.n ? ` Only the measured qubit${wires.length > 1 ? 's' : ''} ${wires.map((w) => w + 1).join(', ')} count${wires.length > 1 ? '' : 's'}.` : ''}</p>
      ${times === 1 ? '' : bars(tally.counts, tally.done, expect)}</div>
      <div class="choices">${[1, 100, 1000, 10000].map((k) => `<button data-shots="${k}" class="${k === times ? 'on' : ''}">${k === 1 ? 'Once' : count(k)}</button>`).join('')}</div>
      <button class="main" data-back>Back to the circuit</button>`;
    shown = null;
    say(times === 1 ? '' : 'The state just before the look');
    draw();
  });
}
function backToCircuit() { results = false; layBuild(); void stage.do(async () => { if (run.at > run.length) { run.at = run.length + 1; await run.to(run.length); } await stage.show(); editor.head(run.at); told(); }); }

// ---- Sharing: a picture of what is on the screen and a link that opens it.
let file: File | null = null;
async function share() {
  const link = view === 'build' ? `${HOME}#c=${write(circuit)}` : demo ? `${HOME}#${demo.id}` : HOME;
  const title = view === 'home' ? 'A quantum computer\nin your pocket' : demo ? demo.name : 'My quantum circuit';
  const line = view === 'home' ? 'An exact simulator, up to 20 qubits' : demo ? `${demo.formal}. ${demo.caption?.(step) || demo.page(step).title}` : `${circuit.n} qubits, ${circuit.gates.length} gates`;
  const text = view === 'home' ? 'A quantum computer in your pocket' : demo ? `${demo.formal}, running on my phone` : 'I built a quantum circuit';
  const small = view === 'build' ? circuit : demo?.circuit?.() ?? null;
  const scale = look().scale;
  file = await picture({ title, line, view: stage.view!, look: { ...look(), scale: Math.max(2.4, scale * 0.9) }, circuit: small, insight: stage.insight });
  const data = { files: [file], text, url: link };
  if (navigator.canShare?.(data)) {
    try { await navigator.share(data); track('shared', { view: demo?.id ?? view, by: 'share' }); return; } catch (e) { if ((e as Error).name === 'AbortError') return; }
  }
  const at = URL.createObjectURL(file), d = sheets.open('Share', `<img class="story-picture" src="${at}" alt="The picture to share"><div class="stack"><a class="main" style="display:grid;place-items:center;text-decoration:none;color:var(--light)" download="${file.name}" href="${at}">Save the picture</a><button class="plain" data-copy>Copy the link</button></div>`, () => URL.revokeObjectURL(at));
  d.querySelector('a')!.addEventListener('click', () => track('shared', { view: demo?.id ?? view, by: 'picture' }));
  d.querySelector<HTMLElement>('[data-copy]')!.addEventListener('click', async (e) => { const b = e.currentTarget as HTMLElement; try { await navigator.clipboard.writeText(link); b.textContent = 'Link copied'; track('shared', { view: demo?.id ?? view, by: 'link' }); } catch { b.textContent = link; b.style.userSelect = 'all'; } });
}

// ---- Putting it together.
function frameFor(title: string) { document.body.dataset.view = view; $('title').textContent = title; if (view === 'home') history.replaceState(null, '', location.pathname + location.search); }
panel.addEventListener('click', (e) => {
  const b = (e.target as Element).closest<HTMLElement>('button');
  if (!b) return;
  const d = b.dataset;
  if (d.demo) openDemo(d.demo);
  else if ('build' in d) { let old: Circuit | null = null; try { old = read(localStorage.getItem('circuit') ?? ''); } catch { /* private mode */ } track('build'); build(old ?? { n: 3, gates: [] }); }
  else if (d.step === '-1') void go(step - 1, false);
  else if (d.step === '1') {
    if (step < demo!.steps - 1) void go(step + 1, true);
    else if (b.textContent === 'Open in editor') { track('remix', { demo: demo!.id }); build(demo!.circuit!()!); } else home();
  }
  else if (d.act === 'pause') void stage.do(async () => { busy = false; tell(); });
  else if (d.act) { if (d.act === 'restart') void go(0, true); else act(d.act, 0); }
  else if (d.tool) void tool(d.tool);
  else if (d.shots) measure(Number(d.shots));
  else if ('back' in d) backToCircuit();
});
function act(name: string, value: number) {
  const d = demo!, at = step, slide = name === 'tilt' || name === 'turn' || name === 'n';
  if (!slide) { busy = true; tell(); }
  void stage.do(async (job) => {
    aim();
    await d.act!(name, value, at, job); aim();
    if (demo !== d || step !== at || job.stop) return;
    busy = false;
    if (slide) { const p = d.page(at); panel.querySelectorAll('output').forEach((o, k) => { o.textContent = p.sliders![k][6]; }); tick(); shown?.balls(stage.insight); } else { tell(); if (machine.lens) await stage.show(); }
  });
}
panel.addEventListener('input', (e) => { const s = e.target as HTMLInputElement; if (s.dataset.slide) act(s.dataset.slide, Number(s.value)); });
$('back').addEventListener('click', home);
$('how').addEventListener('click', () => { track('how'); sheets.how(machine?.engine ?? 'WebAssembly'); });
$('wheel').addEventListener('click', () => sheets.colours());
$('share').addEventListener('click', () => void share());
addEventListener('hashchange', () => route());
function route() {
  const h = location.hash.slice(1), c = h.startsWith('c=') ? read(decodeURIComponent(h.slice(2))) : null;
  if (c) build(c); else if (demos.some((d) => d.id === h)) openDemo(h); else home();
}

async function start() {
  const bytes = await (await fetch(wasm)).arrayBuffer(), cpu = await Cpu.load(bytes), gpu = new URLSearchParams(location.search).has('cpu') ? null : await Gpu.open(WHEEL);
  cpu.setWheel(WHEEL);
  machine = new Machine(cpu, gpu);
  stage = new Stage(machine);
  stage.drawn = draw;
  demos = DEMOS(stage);
  // If the graphics chip goes away, the processor takes over and the present screen starts again.
  const lost = () => { if (!machine.gpu) return; machine.gpu = null; machine.start(1); if (view === 'demo') void go(step, false); else route(); };
  void gpu?.device.lost.then(lost);
  stage.failed = (e) => { if (machine.gpu) lost(); else console.error(e); };
  new ResizeObserver(() => { if (view === 'demo') aim(); if (view === 'home') void stage.do(attract); draw(); if (shown) shown.balls(stage.insight); tick(); }).observe($('window'));
  addEventListener('resize', () => { if (view === 'demo') steady(); }); // a phone turned on its side
  await document.fonts.load('700 20px "Saira Variable"').catch(() => {});
  route();
  document.body.dataset.ready = machine.gpu ? 'WebGPU' : 'WebAssembly';
}
start().catch((e) => { console.error(e); panel.innerHTML = '<h2>This browser is too old for the simulator</h2><p>It needs WebAssembly with SIMD: Safari 16.4, Chrome 91, Firefox 89 or newer.</p>'; });
