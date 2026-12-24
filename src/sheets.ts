// The leaflet that comes with the machine, and the small sheets for a gate, a globe and the colours.
import { ball } from './balls.ts';
import type { Circuit } from './circuit.ts';
import type { Gate } from './gates.ts';

const sheet = () => document.getElementById('sheet') as HTMLDialogElement;
let closed: () => void = () => {};
export function open(title: string, body: string, onClose: () => void = () => {}) {
  const d = sheet();
  if (d.open) d.close();
  d.innerHTML = `<div class="top"><h2>${title}</h2><button class="round close" aria-label="Close"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>${body}`;
  d.scrollTop = 0;
  d.onclick = (e) => { if (e.target === d || (e.target as Element).closest('.close')) d.close(); };
  closed = onClose;
  d.onclose = () => closed();
  d.showModal();
  (document.activeElement as HTMLElement | null)?.blur();
  return d;
}

export function how(engine: string) {
  open('How it works', `
    <p><b>This is not a quantum computer.</b> It is an exact simulator of one: an ordinary program that does, number by number, what the laws of quantum mechanics say a perfect machine of up to 20 qubits would do. Nothing is prerecorded. Every bubble you see is worked out on this device, at this moment.</p>
    <h3>What the window shows</h3>
    <p>Qubits together have every possible answer at once, each with an <em>amplitude</em>: a number with a size and a phase, like the length and direction of a clock hand. The size, squared, is the chance to read that answer. That is the area of the bubble. All chances add up to one, so all bubbles together always cover the same area.</p>
    <p>The phase is the colour. It cannot be read off a real quantum computer, but it decides everything: when two ways lead to the same answer, equal phases add up and opposite ones cancel. Every quantum algorithm is a plan to cancel the wrong answers.</p>
    <h3>What a qubit looks like alone</h3>
    <p>The small globes show each qubit by itself. Up is 0, down is 1. If the arrow shrinks, the qubit is entangled: it has no state of its own any more. The threads show which qubits share information, up to 2 bits a pair. They are drawn for circuits of up to 8 qubits.</p>
    <h3>Why twenty qubits</h3>
    <p>One more qubit doubles the list of amplitudes, and with it the memory and the work of every gate.</p>
    <table class="doubling"><tr><th>Qubits</th><th>Numbers</th><th>Memory</th></tr><tr><td>10</td><td>1,024</td><td>8 KB</td></tr><tr><td>20</td><td>1,048,576</td><td>8 MB</td></tr><tr><td>30</td><td>1 billion</td><td>8 GB</td></tr><tr><td>40</td><td>1 trillion</td><td>8 TB</td></tr><tr><td>50</td><td>1 quadrillion</td><td>8 million GB</td></tr></table>
    <p>A phone could hold a few more than 20. But at 20 every gate still takes a blink, every amplitude has its own dot on the screen, and at 30 no phone gives an app that much memory. That wall is the reason to build real quantum computers: they do not store the list, they are it.</p>
    <h3>What does the work</h3>
    <p>Now running: <b>${engine}</b>. All amplitudes are pairs of 32-bit numbers. Up to 17 qubits, a small WebAssembly program with SIMD is quickest. From 18 on, the graphics chip takes over through WebGPU, if the browser has it. Every gate is the same operation in both: take two amplitudes, mix them by a small matrix. The two engines were checked against each other and against a slower 64-bit simulator.</p>
    <h3>What is real, and what is simplified</h3>
    <ul>
      <li>Between two steps you see the gate applied in part: half a gate is a real gate, and these are real states. Two exceptions: a measurement is sudden in nature and is slowed down here, and the multiplications in Shor’s algorithm are blended from before to after.</li>
      <li>Measurements draw random numbers from the browser’s cryptographic generator. A real quantum computer needs no generator: its randomness is nature’s own.</li>
      <li>There is no noise. Real qubits lose their state in a fraction of a second to a few minutes and every gate errs a little. Fighting that is most of the work of building one.</li>
      <li>The check in Grover’s search and the multiplication in Shor’s algorithm are applied as whole blocks. A real machine has to build them from many small gates. The check also has to know a right answer when it sees one, though not where it is.</li>
      <li>Grover’s search is much quicker than trying one by one, but only by the square root. It does not make every problem easy.</li>
      <li>You can factor 15 in your head. A code in use today has numbers of 617 digits. A 2025 estimate says that breaking one would take just under a million noisy qubits for less than a week. No such machine exists yet.</li>
      <li>Teleportation moves a state, not a thing, and never faster than light.</li>
    </ul>
    <h3>Sources</h3>
    <ul>
      <li>M. Nielsen, I. Chuang, <i>Quantum Computation and Quantum Information</i>, Cambridge, 2000. The conventions used here: the top wire is the first digit.</li>
      <li>L. Grover, <a href="https://arxiv.org/abs/quant-ph/9605043" target="_blank" rel="noopener">A fast quantum mechanical algorithm for database search</a>, 1996</li>
      <li>P. Shor, <a href="https://arxiv.org/abs/quant-ph/9508027" target="_blank" rel="noopener">Polynomial-time algorithms for prime factorization and discrete logarithms</a>, 1995</li>
      <li>C. Bennett and others, <a href="https://doi.org/10.1103/PhysRevLett.70.1895" target="_blank" rel="noopener">Teleporting an unknown quantum state</a>, 1993</li>
      <li>D. Deutsch, R. Jozsa, <a href="https://doi.org/10.1098/rspa.1992.0167" target="_blank" rel="noopener">Rapid solution of problems by quantum computation</a>, 1992</li>
      <li>C. Gidney, <a href="https://arxiv.org/abs/2505.15917" target="_blank" rel="noopener">How to factor 2048 bit RSA integers with less than a million noisy qubits</a>, 2025</li>
    </ul>
    <h3>Credits</h3>
    <p>Made by Christos Tsortanidis as one of <a href="https://tsortanidis.app" target="_blank" rel="noopener">a new app almost every day</a>. The code is open: <a href="https://github.com/cstsortan/quantum" target="_blank" rel="noopener">github.com/cstsortan/quantum</a>. Typeface: Saira by Omnibus-Type. The look owes a lot to Mario Bellini’s Divisumma 18 calculator of 1973. Idea of a drag and drop simulator with live state: Craig Gidney’s <a href="https://algassert.com/quirk" target="_blank" rel="noopener">Quirk</a>.</p>
    <p>Visits and a few taps are counted without cookies. Your circuits stay on this device unless you share them.</p>`);
}

export const ABOUT: Record<string, [string, string]> = {
  H: ['H, the Hadamard gate', 'Turns a certain 0 or 1 into an even mix of both. Used twice, it undoes itself.'],
  X: ['X, the NOT gate', 'Swaps 0 and 1.'], Y: ['Y', 'Swaps 0 and 1 and turns the phase a quarter either way.'], Z: ['Z', 'Leaves 0 alone and reverses the phase of 1.'],
  S: ['S', 'Turns the phase of 1 a quarter of the way round. Two make a Z.'], T: ['T', 'Turns the phase of 1 an eighth of the way round. Two make an S.'],
  RX: ['Rotation about x', 'Tips the arrow about the axis that points at you.'], RY: ['Rotation about y', 'Tips the arrow from 0 towards 1 by any angle.'], RZ: ['Rotation about z', 'Turns the arrow round the equator: only the phase changes.'],
  P: ['Phase', 'Turns the phase of 1 by any angle.'], CX: ['CNOT', 'Flips one qubit where the other is 1. This is what ties qubits together.'], CZ: ['CZ', 'Reverses the phase where both qubits are 1.'],
  CCX: ['Toffoli', 'Flips one qubit where two others are both 1.'], SWAP: ['SWAP', 'Exchanges two qubits.'], M: ['Measure', 'Reads the qubit: 0 or 1, by chance. The state is never the same after.'],
};
export function aboutOf(g: Gate): [string, string] {
  const c = g.controls.length;
  return ABOUT[g.kind === 'X' && c ? (c > 1 ? 'CCX' : 'CX') : g.kind === 'Z' && c === 1 ? 'CZ' : g.kind] ?? [g.kind, ''];
}

const degrees = (a: number) => `${Math.round((a * 180) / Math.PI)}°`;
/** Settings of one gate. Calls back with the changed gate, or null to take it away. */
export function gate(c: Circuit, g: Gate, change: (g: Gate | null) => void) {
  const [title, text] = aboutOf(g), turns = g.angle !== undefined, names = Array.from({ length: c.n }, (_, w) => w);
  let now = g;
  const d = open(title, `<p>${text}</p>
    ${turns ? `<div class="slider"><span>Angle</span><input type="range" min="-180" max="180" step="1" value="${Math.round((g.angle! * 180) / Math.PI)}" aria-label="Angle in degrees"><output>${degrees(g.angle!)}</output></div><div class="choices">${[45, 90, 180, -90].map((a) => `<button data-angle="${a}">${a}°</button>`).join('')}</div>` : ''}
    ${g.kind === 'S' || g.kind === 'T' ? `<div class="choices"><button data-back class="${g.back ? 'on' : ''}" aria-pressed="${!!g.back}">Run it backwards</button></div>` : ''}
    ${g.kind !== 'M' && c.n > 1 ? `<h3>Only act where these are 1</h3><div class="choices">${names.filter((w) => w !== g.wire && w !== g.other).map((w) => `<button data-control="${w}" class="${g.controls.includes(w) ? 'on' : ''}" aria-pressed="${g.controls.includes(w)}">Qubit ${w + 1}</button>`).join('')}</div>` : ''}
    <div class="stack"><button class="main" data-done>Done</button><button class="plain" data-remove>Remove this gate</button></div>`, () => { if (now !== g) change(now); });
  const slider = d.querySelector<HTMLInputElement>('input'), set = (a: number) => { now = { ...now, angle: (a * Math.PI) / 180 }; slider!.value = String(a); d.querySelector('output')!.textContent = `${a}°`; };
  slider?.addEventListener('input', () => set(Number(slider.value)));
  d.querySelectorAll<HTMLElement>('.choices button, .stack button').forEach((b) => b.addEventListener('click', () => {
    if (b.dataset.angle) set(Number(b.dataset.angle));
    if ('back' in b.dataset) { now = { ...now, back: !now.back }; b.classList.toggle('on', now.back); b.ariaPressed = String(now.back); }
    if (b.dataset.control) { const w = Number(b.dataset.control), on = now.controls.includes(w); now = { ...now, controls: on ? now.controls.filter((x) => x !== w) : [...now.controls, w].sort((x, y) => x - y) }; b.classList.toggle('on', !on); b.ariaPressed = String(!on); }
    if ('done' in b.dataset) d.close();
    if ('remove' in b.dataset) { closed = () => {}; d.close(); change(null); }
  }));
}

export function globe(w: number, arrow: [number, number, number], shared: number[] | null) {
  const long = Math.min(1, Math.hypot(...arrow)), one = Math.round((50 - 50 * arrow[2]) * 10) / 10, with_ = (shared ?? []).map((s, k) => [s, k]).filter(([s]) => s > 0.01).sort((a, b) => b[0] - a[0]);
  const d = open(`Qubit ${w + 1} on its own`, `<canvas class="globe"></canvas>
    <p style="margin-top:12px">Read alone, it gives 1 in ${one}% of the runs. ${long > 0.995 ? 'Its arrow reaches the surface, so it has a state of its own, not tied to any other qubit.' : long < 0.005 ? 'Its arrow is gone: alone, it is a pure coin toss. Everything there is to know about it lies in its ties to the others.' : `Its arrow is ${Math.round(long * 100)}% of full length: it is partly entangled with the rest.`}</p>
    ${with_.length ? `<p>It shares ${with_.map(([s, k]) => `${s.toFixed(2)} bits with qubit ${k + 1}`).join(', ')}. The most a pair can share is 2.</p>` : ''}
    <p class="note">Top is 0, bottom is 1. The colour is the direction round the equator, the phase between the two.</p>`);
  const c = d.querySelector('canvas')!, px = Math.min(3, devicePixelRatio || 1);
  c.width = c.height = 220 * px;
  ball(c.getContext('2d')!, 110 * px, 110 * px, 88 * px, arrow, px * 1.4, true);
}

export function colours() {
  open('What the colours mean', `<div class="legend"><i></i><p>The colour of a bubble is its <b>phase</b>, and so is the clock hand inside. Blue with the hand up is plus. Orange with the hand down is minus, exactly opposite.</p></div>
    <p style="margin-top:14px">When a gate brings two bubbles together, the same colour adds up and opposite colours cancel. That is all the magic there is.</p>`);
}
