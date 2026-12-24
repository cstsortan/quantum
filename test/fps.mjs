// Pictures a second in WebKit with the iPhone 14 profile, on both engines, for everything that moves.
// The browser runs on this computer, so this shows that nothing is slow by design, not what a phone does.
//
//   npm run build && node test/fps.mjs
import { loadavg } from 'node:os';
import { devices, webkit } from 'playwright';
import { preview } from 'vite';

const server = await preview({ preview: { port: 0 }, logLevel: 'error' }), url = server.resolvedUrls.local[0], browser = await webkit.launch();
console.log(`load ${loadavg()[0].toFixed(0)}`);
for (const query of ['', '?cpu']) {
  const context = await browser.newContext(devices['iPhone 14']);
  await context.route(/umami/, (r) => r.abort());
  const page = await context.newPage(), wait = (ms) => page.waitForTimeout(ms), out = {};
  const still = () => page.waitForFunction(() => !document.body.hasAttribute('data-busy'), null, { timeout: 60_000 });
  /** Frames a second while something runs, and the longest wait between two. */
  const fps = (ms) => page.evaluate((ms) => new Promise((done) => { const at = []; const f = (t) => { at.push(t); if (t - at[0] < ms) requestAnimationFrame(f); else { const gaps = at.slice(1).map((x, k) => x - at[k]); done(`${((1000 * gaps.length) / (at.at(-1) - at[0])).toFixed(0)} fps, longest ${Math.max(...gaps).toFixed(0)} ms`); } }; requestAnimationFrame(f); }), ms);
  await page.goto(url + query);
  await page.waitForFunction(() => document.body.dataset.ready);
  const engine = await page.evaluate(() => document.body.dataset.ready);
  await wait(500); out['home, 8 to 16 thousand answers'] = await fps(2500);
  await page.click('[data-demo=teleport]'); await still(); page.click('[data-step="1"]'); await wait(100); out['a gate on three qubits'] = await fps(1500); await still();
  await page.click('#back'); await page.click('[data-demo=shor]'); await still(); for (let k = 0; k < 2; k++) { await page.click('[data-step="1"]'); await still(); } page.click('[data-step="1"]'); await wait(100); out['Shor, 12 qubits'] = await fps(1500); await still();
  await page.click('#back'); await page.click('[data-demo=fill]'); await still(); await page.click('[data-step="1"]'); await still();
  const b = await page.locator('#field').boundingBox(); await page.mouse.move(b.x + 90, b.y + 90); await page.mouse.down();
  const moving = (async () => { for (let k = 0; k < 150; k++) await page.mouse.move(b.x + 180 + 90 * Math.sin(k / 9), b.y + 120 + 60 * Math.cos(k / 7)); })();
  out['a finger over a million answers'] = await fps(2000); await moving; await page.mouse.up(); await still();
  await page.click('[data-act=time]'); await still(); out['one gate on 20 qubits'] = (await page.textContent('[data-act=time]')).replace('Again: ', '');
  await page.click('#back'); await page.click('[data-demo=grover]'); await still(); if (query) { await page.click('[data-act=size20]'); await still(); }
  for (let k = 0; k < 2; k++) { await page.click('[data-step="1"]'); await still(); }
  const start = Date.now(); page.click('[data-step="1"]'); await wait(300); out['Grover in a million'] = await fps(2000); await still(); out['Grover in a million'] += `, 803 rounds in ${((Date.now() - start) / 1000).toFixed(1)} s`;
  console.log(engine); for (const [k, v] of Object.entries(out)) console.log(`  ${k}: ${v}`);
  await context.close();
}
await browser.close(); await server.close();
