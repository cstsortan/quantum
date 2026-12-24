// Walks through every screen of the built app in WebKit at phone and desktop sizes. On each it takes a
// picture and checks that nothing sticks out of the page or its container, no text is tiny, and
// everything to tap is at least 44 by 44 pixels.
//
// The walk is cut in four parts that do not depend on each other, and the clock of the app's animations runs
// four times as fast (the simulator does all its work as ever).
//
//   npm run build && OUT=<folder for the pictures> node test/phones.mjs [names of sizes or parts]
import { mkdirSync, writeFileSync } from 'node:fs';
import { loadavg } from 'node:os';
import { devices, webkit } from 'playwright';
import { preview } from 'vite';

const OUT = process.env.OUT ?? 'node_modules/.phones', PARTS = ['demos', 'million', 'editor', 'sharing'], asked = process.argv.slice(2), parts = PARTS.filter((p) => !asked.some((a) => PARTS.includes(a)) || asked.includes(p)), only = asked.filter((a) => !PARTS.includes(a));
const phone = (width, height) => ({ ...devices['iPhone 14'], viewport: { width, height } });
const SIZES = {
  'iphone-14': devices['iPhone 14'], 'iphone-14-no-webgpu': devices['iPhone 14'], 'phone-360x780': phone(360, 780), 'phone-430x932': phone(430, 932),
  'landscape-844x390': phone(844, 390), 'iphone-14-landscape': devices['iPhone 14 landscape'], 'desktop-1440': { viewport: { width: 1440, height: 900 } },
};
const server = await preview({ preview: { port: 0 }, logLevel: 'error' }), url = server.resolvedUrls.local[0], report = {};

/** Runs in the page: everything wrong with what is on screen, and what has to be scrolled to be read. */
function faults() {
  const out = [], scrolls = [], W = innerWidth, H = innerHeight, sheet = document.querySelector('dialog[open]'), scope = sheet ?? document.querySelector('#device');
  if (document.documentElement.scrollWidth > W || document.documentElement.scrollHeight > H) out.push('the page scrolls');
  if (sheet && sheet.scrollWidth > sheet.clientWidth) out.push('the sheet scrolls sideways');
  const name = (el) => `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}.${el.className?.baseVal ?? el.className} "${(el.textContent ?? '').trim().slice(0, 30)}"`;
  for (const el of scope.querySelectorAll('*')) {
    if (!el.checkVisibility() || el.closest('svg') || el.matches('sub, sup')) continue;
    const r = el.getBoundingClientRect(), style = getComputedStyle(el), inWires = el.closest('.track') && !el.matches('.track'), inStory = el.closest('.story') && !el.matches('.story'), words = [...el.childNodes].some((n) => n.nodeType === 3 && n.data.trim());
    if (words && parseFloat(style.fontSize) < 13) out.push(`${name(el)} has tiny text`);
    if (el.matches('button, a.main, input') && !el.matches('dialog p a') && (r.width < 43.5 || r.height < 43.5)) out.push(`${name(el)} is ${Math.round(r.width)} by ${Math.round(r.height)}, too small to tap`);
    if (inWires) continue; // the circuit is a map one moves about in
    if (r.left < -0.5 || r.right > W + 0.5) out.push(`${name(el)} sticks out sideways`);
    if (!sheet && !inStory && (r.top < -0.5 || r.bottom > H + 0.5)) out.push(`${name(el)} sticks out of the page`);
    if (style.display !== 'inline' && el.clientWidth && el.scrollWidth > el.clientWidth + 1 && !el.matches('.track, .bar, input, .slider')) out.push(`${name(el)} overflows sideways`);
    if (el.matches('.story, #panel') && el.scrollHeight > el.clientHeight + 2) scrolls.push(`${name(el)}: ${el.scrollHeight - el.clientHeight} px more`);
  }
  if (!sheet) {
    const parts = ['header', '#window', '#panel'].map((s) => document.querySelector(s));
    for (const a of parts) for (const b of parts) { const p = a.getBoundingClientRect(), q = b.getBoundingClientRect(); if (a !== b && p.top < q.bottom - 1 && q.top < p.bottom - 1 && p.left < q.right - 1 && q.left < p.right - 1) out.push(`${name(a)} lies over ${name(b)}`); }
    const inside = [...document.querySelector('#panel').children];
    inside.forEach((a, k) => { const b = inside[k + 1]; if (b && a.getBoundingClientRect().bottom > b.getBoundingClientRect().top + 1) out.push(`${name(a)} lies over ${name(b)}`); });
    const w = document.querySelector('#window').getBoundingClientRect();
    if (Math.min(w.width, w.height) < 150) out.push(`only ${Math.round(w.width)} by ${Math.round(w.height)} left for the window`);
  }
  return { out: [...new Set(out)], scrolls };
}

async function walk(size, part, browser) {
  const dir = `${OUT}/${size}`, id_ = `${size} ${part}`, problems = {}, scrolls = {}, errors = [];
  mkdirSync(dir, { recursive: true });
  const context = await browser.newContext(SIZES[size]);
  context.setDefaultTimeout(45_000);
  await context.route(/umami/, (r) => r.abort()); // a test is not a visit
  await context.addInitScript(() => {
    window.events = []; window.shared = [];
    const raf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (f) => raf((t) => f(4 * t));
    window.umami = { track: (name, data) => window.events.push([name, data]) };
    navigator.canShare = () => !window.noShare;
    navigator.share = async (d) => { window.shared.push({ files: d.files.map((f) => [f.name, f.type, f.size]), text: d.text, url: d.url }); window.file = d.files[0]; };
  });
  const page = await context.newPage(), wait = (ms) => page.waitForTimeout(ms);
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && !/umami|ERR_FAILED|Failed to load/.test(m.text())) errors.push(m.text()); });
  let n = 0;
  const shoot = async (name) => {
    await wait(120);
    const f = await page.evaluate(faults), file = `${part}-${String(++n).padStart(2, '0')}-${name}`;
    if (f.out.length) problems[file] = f.out;
    if (f.scrolls.length) scrolls[file] = f.scrolls;
    await page.screenshot({ path: `${dir}/${file}.png` });
    report[id_].screens = n;
  };
  const still = () => page.waitForFunction(() => !document.body.hasAttribute('data-busy'), null, { timeout: 60_000 }), close = () => page.click('dialog .close');
  report[id_] = { engine: '', screens: 0, problems, scrolls, errors };

  await page.goto(url + (size.includes('no-webgpu') ? '?cpu' : ''));
  await page.waitForFunction(() => document.body.dataset.ready);
  report[id_].engine = await page.evaluate(() => document.body.dataset.ready);
  if (part === 'demos') {
  await wait(250); await shoot('home');
  await wait(1400); await shoot('home-rings');
  const steps = { grover: 5, shor: 6, bell: 5, teleport: 5, question: 5, fill: 3 };
  for (const [id, count] of Object.entries(steps)) {
    if (id !== 'grover') await page.click('#back');
    await page.click(`[data-demo=${id}]`); await still(); await shoot(`${id}-1`);
    if (id === 'grover') { await page.click('[data-act=size10]'); await still(); await shoot('grover-1024'); await page.click('[data-act=size4]'); await still(); await shoot('grover-16'); }
    if (id === 'shor') { await page.click('[data-act=n21]'); await still(); await shoot('shor-21'); await page.click('[data-act=n15]'); await still(); }
    if (id === 'question') { await page.click('[data-act=secret]'); await still(); await shoot('question-secret'); }
    for (let k = 2; k <= count; k++) { await page.click('[data-step="1"]'); if (id === 'grover' && k === 4) { await wait(500); await shoot('grover-running'); } await still(); await shoot(`${id}-${k}`); }
    if (id === 'fill') { await page.click('[data-step="-1"]'); await still(); await page.click('[data-act=time]'); await still(); await shoot('fill-timed'); report[id_].gate = await page.textContent('[data-act=time]'); }
  }
  }
  if (part === 'million' && report[id_].engine === 'WebGPU') { // the search over a million, all the way
  await page.click('[data-demo=grover]'); await still();
    await shoot('million-1');
    const b = await page.locator('#field').boundingBox(); await page.mouse.click(b.x + b.width * 0.3, b.y + b.height * 0.4); await wait(300); await shoot('million-hidden');
    for (let k = 2; k < 6; k++) { await page.click('[data-step="1"]'); if (k === 4) { await wait(1500); await shoot('million-running'); } const start = Date.now(); await still(); if (k === 4) report[id_].million = `${Date.now() - start + 1500} ms for 804 rounds`; await shoot(`million-${k}`); }
  }
  if (part === 'editor') {
  await page.click('[data-build]'); await wait(400); await shoot('editor-empty');
  const drop = async (key, wire, col, name) => {
    const k = await page.locator(`[data-key=${key}]`).boundingBox(), t = await page.locator('.wires').boundingBox();
    await page.mouse.move(k.x + 20, k.y + 20); await page.mouse.down(); await page.mouse.move(k.x + 24, k.y - 20, { steps: 3 }); await page.mouse.move(t.x + 82 + (col + 0.5) * 48, t.y + (wire + 0.5) * 46, { steps: 4 });
    if (name) await shoot(name);
    await page.mouse.up(); await wait(450);
  };
  await drop('H', 0, 0); await drop('CX', 0, 1, 'editor-dragging'); await shoot('editor-pair');
  await page.click('[data-key=RY]'); await shoot('editor-armed'); await page.click('[data-slot="2 0"]'); await wait(450);
  const tapGate = async () => { const g = await page.locator('.gate.key').last().boundingBox(); await page.mouse.click(g.x + 20, g.y + 20); await wait(350); };
  await tapGate(); await shoot('gate-sheet'); await page.click('[data-angle="45"]'); await page.click('[data-control="1"]'); await page.click('[data-done]'); await wait(600); await shoot('editor-changed');
  if ((await page.evaluate(() => location.hash)) !== '#c=3_RY.0.2.a15708_H.0.0_X.1.1.c0'.replace('RY.0.2.a15708_', '') + '_RY.2.2.c1.a7854') errors.push(`the circuit is ${await page.evaluate(() => location.hash)}`);
  await page.click('[data-tool=undo]'); await wait(450); await page.click('[data-tool=start]'); await wait(200); await page.click('[data-tool=more]'); await wait(450); await shoot('editor-stepped');
  await page.click('.ball >> nth=0'); await wait(300); await shoot('globe-sheet'); await close();
  await page.click('[data-tool=measure]'); await wait(300); await shoot('measured-once'); await page.click('[data-shots="1000"]'); await wait(400); await shoot('measured-1000'); await page.click('[data-back]'); await wait(300);
  for (let k = 0; k < 5; k++) { await page.click('[data-more="1"]'); await wait(80); }
  await wait(500); await shoot('editor-8-qubits');
  // A link opens a circuit; a broken one opens the first screen.
  await page.goto(`${url}#c=5_H.0.0_X.1.1.c0_X.2.2.c1_X.3.3.c2_X.4.4.c3_M.5.0_H.6.1_T.7.1.b_SWAP.8.1.o2`); await page.reload(); await page.waitForFunction(() => document.body.dataset.view === 'build'); await wait(600); await shoot('from-a-link');
  await page.click('[data-tool=measure]'); await wait(300); await page.click('[data-shots="100"]'); await wait(500); await shoot('from-a-link-100');
  await page.goto(`${url}#c=<b>`); await page.reload(); await page.waitForFunction(() => document.body.dataset.view === 'home');
  }
  if (part === 'sharing') {
  const shareAll = async (name) => { const before = await page.evaluate(() => window.shared.length); await page.click('#share'); await page.waitForFunction((k) => window.shared.length > k, before); writeFileSync(`${dir}/picture-${name}.jpg`, Buffer.from(await page.evaluate(async () => [...new Uint8Array(await window.file.arrayBuffer())]))); };
  await wait(1500); await shareAll('home');
  await page.goto(`${url}#c=3_H.0.0_X.1.1.c0_RY.1.2.a7854_X.2.2.c0-1`); await page.reload(); await page.waitForFunction(() => document.body.dataset.view === 'build'); await wait(400); await shareAll('circuit'); await page.click('#back');
  for (const id of ['grover', 'shor', 'bell', 'fill']) { await page.click(`[data-demo=${id}]`); await still(); for (let k = 0; k < (id === 'bell' ? 2 : id === 'fill' ? 1 : 3); k++) { await page.click('[data-step="1"]'); await still(); } await shareAll(id); await page.click('#back'); }
  await page.evaluate(() => { window.noShare = true; }); await page.click('#share'); await page.waitForSelector('dialog[open]'); await wait(300); await shoot('share-sheet'); await close();
  await page.click('#wheel'); await wait(300); await shoot('colours-sheet'); await close();
  await page.click('#how'); await wait(300); await shoot('how');
  for (const f of [0.25, 0.5, 0.75, 1]) { await page.evaluate((f) => { const d = document.querySelector('dialog'); d.scrollTop = f * (d.scrollHeight - d.clientHeight); }, f); await shoot(`how-${Math.round(f * 100)}`); }
  await close();
  }
  Object.assign(report[id_], { shared: await page.evaluate(() => window.shared), events: await page.evaluate(() => window.events) });
}

// Four at a time, two on a busy machine: more and the browsers fight over the graphics chip.
const todo = Object.keys(SIZES).filter((s) => !only.length || only.includes(s)).flatMap((s) => parts.map((p) => [s, p])).filter(([s, p]) => p !== 'million' || !s.includes('no-webgpu'));
await Promise.all((loadavg()[0] > 30 ? [1, 2] : [1, 2, 3, 4]).map(async () => {
  for (let s; (s = todo.shift());) {
    const id = s.join(' '), browser = await webkit.launch(), late = setTimeout(() => browser.close(), 240_000), start = Date.now(); // a stuck browser must not hold up the rest
    await walk(...s, browser).catch((e) => { report[id] = { errors: [], problems: {}, ...report[id], failed: String(e).slice(0, 500) }; });
    report[id].seconds = Math.round((Date.now() - start) / 1000);
    clearTimeout(late);
    await browser.close();
  }
}));
await server.close();
mkdirSync(OUT, { recursive: true });
writeFileSync(`${OUT}/report${asked.length ? '-' + asked.join('-') : ''}.json`, JSON.stringify(report, null, 1));
for (const [s, r] of Object.entries(report)) {
  console.log(`${r.failed || r.errors.length || Object.keys(r.problems).length ? 'BAD ' : 'good'} ${s}: ${r.engine}, ${r.screens} screens, ${r.seconds} s`, r.gate ?? '', r.million ?? '', r.failed ?? '', r.errors.join(' | '));
  for (const [k, v] of Object.entries(r.problems)) console.log('    ', k, v.join('; '));
  for (const [k, v] of Object.entries(r.scrolls)) console.log('     scrolls:', k, v.join('; '));
}
process.exit(Object.values(report).some((r) => r.failed || r.errors.length || Object.keys(r.problems).length) ? 1 : 0);
