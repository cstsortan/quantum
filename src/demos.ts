// The guided demos. Each is a real run on the machine, told in steps. A demo says what each step
// shows; guide.ts puts it on the screen.
import type { Circuit } from './circuit.ts';
import { columns, read } from './circuit.ts';
import { count, percent } from './field.ts';
import { work, type Gate, type Work } from './gates.ts';
import { chance, NOW, Run, type Machine } from './machine.ts';
import { decode, guesses, power, PUZZLES, shor, type Puzzle, type Reading } from './shor.ts';
import { calm, frame, type Job, type Stage } from './stage.ts';

export interface Choice { act: string; label: string; on?: boolean; main?: boolean; hint?: string }
export interface Page {
  title: string; text: string;
  /** The title while the step is still running, if its result is not known yet. */
  wait?: string;
  /** Buttons to choose with. */
  choices?: Choice[];
  /** Sliders: name, label, value, least, most, step, value in words. */
  sliders?: [string, string, number, number, number, number, string][];
  /** Named parts of an algorithm that is too large to show gate by gate. */
  stages?: { names: string[]; at: number };
  /** Chance against rounds, for Grover. */
  curve?: { points: [number, number][]; most: number; shape: (x: number) => number };
  tally?: { counts: Map<string, number>; done: number; expect: (label: string) => number };
}
export interface Demo {
  id: string; name: string; formal: string; steps: number;
  /** The circuit to draw, if it is small enough. */
  circuit?(): Circuit | null; at?(): number;
  ring?(): number | null; lens?(): number | null; across?: number; label?(k: number): string;
  /** Brings the machine to step i. `forward`: from step i - 1, so show the way. */
  go(i: number, forward: boolean, job: Job): Promise<void>;
  page(i: number): Page;
  /** A choice was tapped or a slider moved. Returns the step to be on, or null to stay as is. */
  act?(name: string, value: number, i: number, job: Job): Promise<void>;
  /** A finger moves over the window: x and y from 0 to 1. */
  drag?(x: number, y: number): void;
  /** A tap on an answer in the window. True if it means something here. */
  tap?(k: number, i: number, job: Job): Promise<boolean>;
  caption?(i: number): string;
}

/** A demo that is one circuit, stopped at certain columns. */
abstract class Walk implements Demo {
  abstract id: string; abstract name: string; abstract formal: string; abstract stops: number[];
  stage: Stage; run!: Run;
  constructor(stage: Stage) { this.stage = stage; }
  get steps() { return this.stops.length; }
  abstract circuit(): Circuit;
  abstract page(i: number): Page;
  at() { return this.run?.at ?? 0; }
  each: () => void = () => {};
  async go(i: number, forward: boolean, job: Job) {
    if (!forward || !this.run) { this.run = new Run(this.stage.machine, this.circuit()); await this.run.to(forward ? 0 : this.stops[i]); await this.stage.show(); }
    if (forward) await this.stage.play(this.run, this.stops[i], job, 1100);
  }
  /** Leaves the results of measurements behind and walks to the same place again. */
  protected async afresh(from: number, to: number, job: Job, ms = 700) { this.run.again(); await this.run.to(from); await this.stage.show(); await this.stage.play(this.run, to, job, ms); }
  protected bit(wire: number) { return [...this.run.seen].find(([k]) => k.endsWith(`.${wire}`))?.[1].bit ?? 0; }
}

class Bell extends Walk {
  id = 'bell'; name = 'Link two qubits'; formal = 'Bell pair'; stops = [0, 1, 2, 3, 2];
  private tally: Page['tally'];
  circuit() { return read('2_H.0.0_X.1.1.c0_M.2.0')!; }
  async go(i: number, forward: boolean, job: Job) {
    if (i === 4) {
      this.run = new Run(this.stage.machine, read('2_H.0.0_X.1.1.c0')!);
      const { counts, done } = await this.run.shots(1000);
      this.tally = { counts, done, expect: (l) => (l[0] === l[1] ? 0.5 : 0) };
      await this.run.to(2); await this.stage.show();
      return;
    }
    if (this.run && columns(this.run.circuit) < 3) forward = false;
    await super.go(i, forward, job);
  }
  page(i: number): Page {
    const b = this.run ? this.bit(0) : 0;
    return ([
      { title: 'Two qubits, both 0', text: 'A qubit is a bit that can be 0, 1, or a mix of the two. Two of them have four possible answers. Each bubble is one, and its size is its chance. Now 00 has all of it.' },
      { title: 'Mix the first one', text: 'The gate H puts qubit 1 halfway between 0 and 1. The bubble splits: 00 and 10, half the chance each. Its arrow in the globe now lies on its side.' },
      { title: 'Tie the second to it', text: 'This gate flips qubit 2 wherever qubit 1 is 1. So 10 becomes 11. Now look at the globes: the arrows are gone. Each qubit alone is a pure coin toss. Only the pair has a state. That is entanglement.' },
      { title: `Look at qubit 1: it is ${b}`, wait: 'Look at qubit 1', text: `Now qubit 2 is ${b} as well, for certain, and nobody touched it. Do it again: the result changes, the match does not.`, choices: [{ act: 'again', label: 'Look again' }] },
      { title: 'Do it 1,000 times', text: 'About half the runs give 00, half give 11. Never 01, never 10. Which one you get is chance. That they agree is not.', tally: this.tally, choices: [{ act: 'more', label: 'Another 1,000' }] },
    ] as Page[])[i];
  }
  async act(name: string, _v: number, _i: number, job: Job) {
    if (name === 'again') await this.afresh(2, 3, job);
    if (name === 'more') { const { counts, done } = await this.run.shots(1000), t = this.tally!; for (const [k, v] of counts) t.counts.set(k, (t.counts.get(k) ?? 0) + v); t.done += done; await this.stage.show(); }
  }
}

class Teleport extends Walk {
  id = 'teleport'; name = 'Teleport a qubit'; formal = 'Teleportation'; stops = [2, 4, 6, 7, 9];
  tilt = 60; turn = 40;
  circuit(): Circuit {
    const rest = read('3_H.2.1_X.3.2.c1_X.4.1.c0_H.5.0_M.6.0_M.6.1_X.7.2.c1_Z.8.2.c0')!.gates.map((g) => ({ ...g, col: g.col + 2 }));
    return { n: 3, gates: [{ kind: 'RY', col: 0, wire: 0, controls: [], angle: (this.tilt * Math.PI) / 180 }, { kind: 'RZ', col: 1, wire: 0, controls: [], angle: (this.turn * Math.PI) / 180 }, ...rest] };
  }
  async go(i: number, forward: boolean, job: Job) { await super.go(i, forward && i > 0, job); }
  private match() {
    const b = this.stage.insight?.balls[2] ?? [0, 0, 0], t = (this.tilt * Math.PI) / 180, p = (this.turn * Math.PI) / 180;
    return (1 + b[0] * Math.sin(t) * Math.cos(p) + b[1] * Math.sin(t) * Math.sin(p) + b[2] * Math.cos(t)) / 2;
  }
  page(i: number): Page {
    const a = this.run ? this.bit(0) : 0, b = this.run ? this.bit(1) : 0;
    return ([
      { title: 'A qubit to send', text: 'Point the arrow of qubit 1 anywhere you like. That is the message. Qubit 3 is the destination.', sliders: [['tilt', 'Tilt', this.tilt, 0, 180, 1, `${this.tilt}°`], ['turn', 'Turn', this.turn, 0, 359, 1, `${this.turn}°`]] },
      { title: 'Share a linked pair', text: 'Qubits 2 and 3 are entangled, then taken as far apart as you like. The thread shows what they share. The message has not moved.' },
      { title: 'Mix the message in', text: 'Two gates tie qubit 1 to qubit 2. The arrow of qubit 1 is gone: the message is now spread over all three.' },
      { title: `Look at 1 and 2: they read ${a} and ${b}`, wait: 'Look at qubits 1 and 2', text: 'Looking destroys what was left of the message here. The arrow of qubit 3 is back, but it may point the wrong way. Those two readings say how to turn it.' },
      { title: 'Send two ordinary bits', wait: 'Send two ordinary bits', text: `${a || b ? `The readings ${a} and ${b} switch on ${a && b ? 'both corrections' : 'one correction'}.` : 'This time the readings are 0 and 0, so nothing needed turning.'} Qubit 3 now matches the message: ${percent(this.match())}. It moved no faster than the two bits, and no copy stayed behind.`, choices: [{ act: 'again', label: 'Send it again' }] },
    ] as Page[])[i];
  }
  async act(name: string, v: number, _i: number, job: Job) {
    if (name === 'again') { await this.afresh(6, 9, job); return; }
    if (name === 'tilt') this.tilt = v; else this.turn = v;
    this.run = new Run(this.stage.machine, this.circuit()); await this.run.to(2); await this.stage.show();
  }
}

const RULES: [string, string, number[]][] = [
  ['zero', 'All 0', []], ['one', 'All 1', [0, 1, 2, 3, 4, 5, 6, 7]], ['first', 'First bit', [4, 5, 6, 7]], ['odd', 'Odd', [1, 2, 4, 7]],
];
class Question extends Walk {
  id = 'question'; name = 'Ask one question'; formal = 'Deutsch-Jozsa'; stops = [0, 1, 2, 3, 4];
  private rule = 'odd'; private ones = RULES[3][2];
  circuit(): Circuit {
    const all = [0, 1, 2], h = (col: number): Gate[] => all.map((wire) => ({ kind: 'H', col, wire, controls: [] }));
    const box: Gate[] = this.ones.map((number) => ({ kind: 'FLIP', col: 1, wire: 0, size: 3, number, controls: [] }));
    if (!box.length) box.push({ kind: 'FLIP', col: 1, wire: 0, size: 3, number: 8, controls: [] }); // a rule that is always 0 changes nothing: there is no answer number 8
    return { n: 3, gates: [...h(0), ...box, ...h(2), ...all.map((wire): Gate => ({ kind: 'M', col: 3, wire, controls: [] }))] };
  }
  page(i: number): Page {
    const got = this.run ? [0, 1, 2].map((w) => this.bit(w)).join('') : '', same = got === '000', hidden = this.rule === 'secret';
    return ([
      { title: 'A rule in a box', text: 'A rule answers 0 or 1 to each of eight inputs: either the same for all, or 1 for exactly half. Which kind? An ordinary computer may have to ask five times. Pick a rule.', choices: [...RULES.map(([act, label]) => ({ act, label, on: act === this.rule })), { act: 'secret', label: 'Secret', on: hidden }] },
      { title: 'Prepare all eight inputs', text: 'H on every qubit turns one bubble into eight equal ones: every input from 000 to 111 at once.' },
      { title: 'Ask once', text: `Where the rule says 1, the colour turns half way round, from blue to orange. No bubble changes size, so a look now would tell you nothing.${hidden ? '' : this.ones.length === 8 ? ' This rule says 1 to all.' : this.ones.length ? ` This rule says 1 to ${this.ones.map((k) => k.toString(2).padStart(3, '0')).join(', ')}.` : ' This rule never does.'}` },
      { title: 'Let them meet', text: 'H again brings all bubbles together at every place. Same colours add up, opposite colours cancel. If the rule is the same for all, everything lands on 000. If it is half and half, 000 cancels completely.' },
      { title: `It reads ${got}`, wait: 'Look', text: `${same ? 'That is 000, so the rule gives everyone the same answer.' : 'That is not 000, so the rule is half and half.'} One question was enough, and this is certain, not a guess.${hidden ? ` The secret rule says 1 to ${this.ones.length === 8 ? 'every input' : this.ones.length ? this.ones.map((k) => k.toString(2).padStart(3, '0')).join(', ') : 'none'}.` : ''}` },
    ] as Page[])[i];
  }
  async act(name: string, _v: number, _i: number, job: Job) {
    this.rule = name;
    if (name === 'secret') this.ones = chance() < 0.4 ? (chance() < 0.5 ? [] : [0, 1, 2, 3, 4, 5, 6, 7]) : Array.from({ length: 8 }, (_, k): [number, number] => [chance(), k]).sort((a, b) => a[0] - b[0]).slice(0, 4).map(([, k]) => k).sort();
    else this.ones = RULES.find(([id]) => id === name)![2];
    await this.go(0, false, job);
  }
}

const every = (n: number): Work[] => Array.from({ length: n }, (_, wire) => wire).flatMap((wire) => work({ kind: 'H', col: 0, wire, controls: [] }, n));
const bestRounds = (n: number) => Math.round(Math.PI / 4 / Math.asin(2 ** (-n / 2)) - 0.5);

export class Grover implements Demo {
  id = 'grover'; name = 'Find one in a million'; formal = 'Grover’s search'; steps = 5;
  n = 10; mark = 700; rounds = 0; found: number | null = null;
  points: [number, number][] = [];
  each: () => void = () => {};
  private stage: Stage; private machine: Machine;
  constructor(stage: Stage) { this.stage = stage; this.machine = stage.machine; if (this.machine.gpu) { this.n = 20; this.mark = 734111; } }
  private get size() { return 2 ** this.n; }
  private box(kind: 'FLIP' | 'MIRROR'): Gate { return { kind, col: 0, wire: 0, controls: [], size: this.n, number: this.mark }; }
  ring() { return this.mark; }
  /** Where to hold the magnifying glass: over the marked answer, while it is too small to see. */
  lens() { return this.n > 4 && this.found === null ? this.mark : null; }
  label(k: number) { return this.n === 4 ? k.toString(2).padStart(4, '0') : count(k + 1); }
  private expect(rounds: number) { return Math.sin((2 * rounds + 1) * Math.asin(1 / Math.sqrt(this.size))) ** 2; }
  /** The chance of the marked answer, read from the machine. */
  private async chance() { await this.machine.settle(); const a = this.machine.cpu.state(NOW, this.n); return a[2 * this.mark] ** 2 + a[2 * this.mark + 1] ** 2; }
  private async note() { const p = await this.chance(); if (this.points.at(-1)?.[0] !== this.rounds) this.points.push([this.rounds, p]); return p; }

  async spread(job: Job) { // one bubble becomes all of them
    this.machine.start(this.n);
    await this.stage.show(false);
    if (!calm()) {
      this.machine.save();
      const start = await frame(), last = 1.6, all = every(this.n);
      for (let t = 0; t < last && !job.stop;) {
        t = Math.min(last, ((await frame()) - start) / 1000);
        this.machine.load();
        // The qubits are mixed one after the other, from the last to the first, each overlapping the next.
        all.forEach((_, w) => { const u = Math.min(1, Math.max(0, (t / last) * (1 + (this.n - 1) * 0.35) - (this.n - 1 - w) * 0.35)); if (u > 0) this.machine.apply(work({ kind: 'H', col: 0, wire: w, controls: [] }, this.n, u * u * (3 - 2 * u))); });
        await this.stage.show(false);
      }
    }
    this.machine.start(this.n); this.machine.apply(every(this.n));
    await this.stage.show();
  }
  private async part(kind: 'FLIP' | 'MIRROR', job: Job, ms: number) {
    this.machine.save();
    if (!calm()) {
      const start = await frame();
      for (let t = 0; t < 1 && !job.stop;) { t = Math.min(1, ((await frame()) - start) / ms); this.machine.load(); this.machine.apply(work(this.box(kind), this.n, t * t * (3 - 2 * t))); await this.stage.show(false); this.each(); }
    }
    this.machine.load(); this.machine.apply(work(this.box(kind), this.n));
  }
  private reset() { this.rounds = 0; this.found = null; this.points = []; this.machine.start(this.n); this.machine.apply(every(this.n)); }
  async go(i: number, forward: boolean, job: Job) {
    if (i === 0) { this.rounds = 0; this.points = []; this.found = null; if (forward) await this.spread(job); else { this.reset(); await this.stage.show(); } return; }
    if (i === 1) { this.reset(); await this.note(); if (forward) await this.part('FLIP', job, 900); else this.machine.apply(work(this.box('FLIP'), this.n)); await this.stage.show(); return; }
    if (i === 2) {
      if (forward) await this.part('MIRROR', job, 1300); else { this.reset(); await this.note(); this.machine.apply([...work(this.box('FLIP'), this.n), ...work(this.box('MIRROR'), this.n)]); }
      this.rounds = 1; await this.note(); await this.stage.show(); return;
    }
    if (i === 3) {
      if (!forward) { this.reset(); await this.note(); this.machine.apply(this.round(), 1); this.rounds = 1; await this.note(); }
      await this.repeat(bestRounds(this.n), job); return;
    }
    if (!forward) this.reset();
    const short = bestRounds(this.n) - this.rounds; // the run may have been cut short
    if (short > 0) { this.machine.apply(this.round(), short); this.rounds += short; }
    if (!forward || short > 0 || this.points.at(-1)?.[0] !== this.rounds) await this.note();
    this.found = await this.machine.look();
    await this.stage.show();
  }
  private round() { return [...work(this.box('FLIP'), this.n), ...work(this.box('MIRROR'), this.n)]; }
  /** Rounds until `to`, as many in each frame as it takes to be done in a few seconds. */
  async repeat(to: number, job: Job) {
    const some = Math.max(1, Math.ceil((to - this.rounds) / 420)), slow = to - this.rounds < 40;
    if (slow) while (this.rounds < to && !job.stop) { const ms = this.n === 4 ? 700 : 170; await this.part('FLIP', job, ms / 2); await this.part('MIRROR', job, ms); this.rounds++; await this.note(); this.each(); }
    else for (let k = 0; this.rounds < to && !job.stop; k++) {
      const now = Math.min(some, to - this.rounds);
      this.machine.apply(this.round(), now); this.rounds += now;
      await this.stage.show(false);
      const v = this.stage.view!; // the marked answer is in the list as soon as it is large enough to see
      let p = this.expect(this.rounds);
      for (let i = 0; i < v.count; i++) if (v.index[3 * i] === this.mark) p = v.value[3 * i + 1] ** 2 + v.value[3 * i + 2] ** 2;
      if (k % 6) this.points.pop(); // a point for every sixth picture, and the newest always at the end
      this.points.push([this.rounds, p]);
      this.each();
      await frame();
    }
    await this.note(); await this.stage.show();
  }
  caption(i: number) { return i >= 2 && i < 4 ? `Round ${count(this.rounds)}: chance ${percent(this.points.at(-1)?.[1] ?? 0)}` : i === 4 ? '' : `${count(this.size)} answers, one is right`; }
  page(i: number): Page {
    const N = this.size, best = bestRounds(this.n), p = this.points.at(-1)?.[1] ?? 0, tries = count(Math.round(N / 2)), hit = this.found === this.mark, stages = (at: number) => ({ names: ['All at once', 'Check', 'Mirror', 'Look'], at });
    const curve = { points: this.points, most: Math.max(best * 2, this.rounds), shape: (x: number) => this.expect(x) };
    return ([
      { title: 'Hide something', stages: stages(0), text: `Here are ${count(N)} possible answers, all tried at once, each as likely as the next. Tap one to make it the right one. The machine is not told where it is. It can only check: right or wrong.`, choices: [[4, '16'], [10, '1,024'], [20, '1,048,576']].map(([n, label]) => ({ act: `size${n}`, label: String(label), on: n === this.n })) },
      { title: 'The check turns one colour', stages: stages(1), text: 'The check runs on all answers together. The right one turns from blue to orange, its phase reversed. Its size is the same as before, so looking now would still be a blind guess.' },
      { title: 'Reflect in the average', stages: stages(2), text: `Now every answer is reflected in the average of them all. The blue ones are the average, so they stay. The odd one out lies far on the other side: its chance grows ${this.n === 4 ? 'more than sevenfold' : 'ninefold'}, from ${percent(1 / N)} to ${percent(this.expect(1))}.` },
      { title: this.rounds > best ? 'Too many rounds' : this.rounds === best ? `${count(best)} rounds: ${percent(p)}` : 'Check, mirror, repeat', stages: stages(2), curve,
        text: this.rounds > best ? 'Keep going and the bubble shrinks again. The search has a right moment to stop, and it is known beforehand.' : this.rounds === best ? `The right answer now has almost all the chance. This is the moment to look. An ordinary search needs about ${tries} tries.` : `Every round feeds the right answer a little more. The best moment comes after ${count(best)} rounds.`,
        choices: [{ act: 'on', label: this.rounds >= best * 2 ? 'Start over' : this.rounds >= best ? 'Keep going' : 'Run on' }] },
      { wait: 'Look', title: hit ? `Found: ${this.label(this.found!)}` : `Missed: ${this.label(this.found ?? 0)}`, stages: stages(3), text: hit ? `One look, and it is the one you marked, after ${count(this.rounds)} checks. Trying them one by one takes ${tries} on average. The more answers, the bigger the gap: a hundred times more need only ten times the rounds.` : `After ${count(this.rounds)} rounds that happens in ${percent(1 - this.expect(this.rounds))} of the runs. A check shows at once that it is wrong, and you run it again.`, choices: [{ act: 'restart', label: 'Hide another' }] },
    ] as Page[])[i];
  }
  /** Where a choice leads. */
  next: (i: number, forward: boolean) => void = () => {};
  async act(name: string, _v: number, _i: number, job: Job) {
    if (name.startsWith('size')) { this.n = Number(name.slice(4)); this.mark = Math.floor(this.size * 0.68); await this.go(0, true, job); }
    if (name === 'on') { const best = bestRounds(this.n); if (this.rounds >= best * 2) { this.reset(); await this.note(); await this.repeat(best, job); } else await this.repeat(this.rounds >= best ? best * 2 : best, job); }
  }
  async tap(k: number, i: number) { if (i !== 0) return false; this.mark = k; this.stage.drawn(); return true; }
}

export class Shor implements Demo {
  id = 'shor'; name = 'Factor 15'; formal = 'Shor’s algorithm'; steps = 6;
  puzzle: Puzzle = PUZZLES[0]; guess = 7; reading: Reading | null = null; run!: Run;
  private marks!: { count: number; multiply: number; end: number };
  each: () => void = () => {};
  private stage: Stage;
  constructor(stage: Stage) { this.stage = stage; }
  get across() { return this.puzzle.count; }
  private get N() { return this.puzzle.modulus; }
  label(k: number) { return this.run?.at === this.marks?.end ? count(k >> this.puzzle.width) : `${k >> this.puzzle.width}, ${k & (2 ** this.puzzle.width - 1)}`; }
  private fresh() { const c = shor(this.puzzle, this.guess); this.marks = c.marks; this.run = new Run(this.stage.machine, c); this.reading = null; }
  private stop(i: number) { return [0, this.marks.count, this.marks.multiply, this.marks.end, this.marks.end, this.marks.end][i]; }
  async go(i: number, forward: boolean, job: Job) {
    if (!forward || !this.run || i === 0) this.fresh();
    if (forward && i > 0 && i < 4) await this.stage.play(this.run, this.stop(i), job, i === 1 ? 1200 : i === 2 ? 520 : 50, this.each);
    else if (this.run.at !== this.stop(i)) await this.run.to(this.stop(i));
    if (i >= 4 && !this.reading) await this.look();
    await this.stage.show();
  }
  private async look() {
    await this.run.to(0); await this.run.to(this.marks.end);
    this.reading = decode((await this.stage.machine.look()) >> this.puzzle.width, this.puzzle, this.guess);
  }
  caption(i: number) { return i === 0 ? '' : i < 4 ? 'Across: power. Down: remainder' : ''; }
  page(i: number): Page {
    const { N, guess: a, reading: r } = this, size = 2 ** this.puzzle.count, loop = [1], stages = (at: number) => ({ names: ['Count', 'Raise', 'Interfere', 'Look'], at });
    for (let x = a % N; x !== 1; x = (x * a) % N) loop.push(x);
    const some = Array.from({ length: 6 }, (_, k) => power(a, k, N)).join(', '), half = r?.period ? power(a, r.period / 2, N) : 0;
    const said = !r ? '' : r.why === 'zero' ? 'A 0 says nothing about the loop. That is one of the possible readings, so look again.'
      : r.why === 'unsure' ? `${r.value} out of ${size} is close to ${r.fraction.join('/')}, but ${r.fraction[1]} is not the loop. Shor’s algorithm may miss. Look again.`
      : `${r.value} out of ${size} is ${r.value / size === r.fraction[0] / r.fraction[1] ? '' : 'very close to '}${r.fraction.join('/')}. ${r.period === r.fraction[1] ? `So the loop is ${r.period} long.` : `The loop is a multiple of ${r.fraction[1]}. Trying them gives ${r.period}.`}`;
    const end = !r ? '' : r.why === 'found' ? `Half the loop: ${a}<sup>${r.period! / 2}</sup> leaves ${half}. Its neighbours ${half - 1} and ${half + 1} each share a factor with ${N}. The rest is school arithmetic.`
      : r.why === 'odd' ? `The loop of ${a} is ${r.period} long, an odd number, so it cannot be halved. That guess was no use. Go back and pick another.` : r.why === 'trivial' ? `Half the loop leaves ${half}, which is one less than ${N}. That guess only gives 1 and ${N}. Go back and pick another.` : 'This reading does not give the loop. Look again.';
    return ([
      { title: `Factor ${N}`, text: `Take a guess, ${a}, and its powers. Divide each by ${N} and keep the remainder: ${some}… They run in a loop, and the length of the loop gives away the factors. For large numbers, no ordinary way is known to find that length in time.`,
        choices: [...PUZZLES.map((p) => ({ act: `n${p.modulus}`, label: `Factor ${p.modulus}`, on: p.modulus === N })), { act: 'guess', label: `Guess: ${a}`, hint: 'Tap for another guess' }] },
      { title: `Count to ${count(size)}, all at once`, stages: stages(0), text: `${this.puzzle.count} qubits hold every number from 0 to ${size - 1} at the same time: one dot each, side by side. ${this.puzzle.width} more qubits wait at 1.` },
      { title: `Raise ${a} to every power`, stages: stages(1), text: `Each dot drops to the row of its own remainder, ${size} powers in ${this.puzzle.count} steps. The pattern repeats, and the loop is in it. But looking now would show a single dot.` },
      { title: 'Let the pattern interfere', stages: stages(2), text: `The Fourier transform turns the pattern into waves. Waves that do not fit the loop cancel out. What is left stands in even steps: ${loop.length} of them, as many as the loop is long.` },
      { wait: 'Look', title: r ? `It reads ${count(r.value)}` : 'Look', stages: stages(3), text: said, choices: [{ act: 'look', label: 'Look again' }] },
      { wait: 'From the loop to the factors', title: r?.factors ? `${N} = ${r.factors[0]} × ${r.factors[1]}` : 'Not this time', stages: stages(3), text: end, choices: [{ act: 'look', label: 'Look again' }] },
    ] as Page[])[i];
  }
  async act(name: string, _v: number, i: number, job: Job) {
    if (name === 'look') { await this.look(); await this.stage.show(); return; }
    if (name === 'guess') { const all = guesses(this.N); this.guess = all[(all.indexOf(this.guess) + 1) % all.length]; }
    else { this.puzzle = PUZZLES.find((p) => name === `n${p.modulus}`)!; this.guess = this.N === 15 ? 7 : 2; }
    await this.go(i, false, job);
  }
}

/** Phases that make rings round a point: a P on every qubit and a controlled P on every pair, nothing more. */
export function rings(n: number, across: number, tight: number, cx: number, cy: number): Work[] {
  const out: Work[] = [], halves: [number, number, number][] = [[0, across, cx], [across, n - across, cy]];
  for (const [low, m, centre] of halves) {
    const a = tight / 2 ** (2 * m); // phase = a (v - centre)^2 for the number v these qubits hold
    for (let i = 0; i < m; i++) {
      out.push({ mask: 1 << (low + i), value: 1 << (low + i), flip: 0, m: turn(a * (4 ** i - 2 * centre * 2 ** m * 2 ** i)) });
      for (let j = i + 1; j < m; j++) { const both = (1 << (low + i)) | (1 << (low + j)); out.push({ mask: both, value: both, flip: 0, m: turn(a * 2 ** (i + j + 1)) }); }
    }
  }
  return out;
}
const turn = (angle: number) => [Math.cos(angle), Math.sin(angle), 0, 0, 0, 0, 0, 0];

export class Fill implements Demo {
  id = 'fill'; name = 'Fill the phone'; formal = 'One to twenty qubits'; steps = 3;
  n = 1; private took = 0;
  each: () => void = () => {};
  /** How many qubits run along the rows of the window. */
  split: (n: number) => number = (n) => (n + 1) >> 1;
  private stage: Stage; private machine: Machine;
  constructor(stage: Stage) { this.stage = stage; this.machine = stage.machine; }
  label(k: number) { return this.n < 7 ? k.toString(2).padStart(this.n, '0') : count(k + 1); }
  private middle: [number, number] = [0.38, 0.44];
  private set(power = 1) { // all qubits mixed, the newest only in part, and rings of phase over everything
    this.machine.start(this.n);
    this.machine.apply(every(this.n).slice(0, -1)); this.machine.apply(work({ kind: 'H', col: 0, wire: this.n - 1, controls: [] }, this.n, power));
    this.machine.apply(rings(this.n, this.split(this.n), this.n < 4 ? 2 : Math.min(26, 5 + this.n) * 2, ...this.middle));
  }
  private async grow(to: number, job: Job, ms: number) {
    while (this.n < to && !job.stop) {
      this.n++;
      if (!calm()) { const start = await frame(); for (let t = 0; t < 1 && !job.stop;) { t = Math.min(1, ((await frame()) - start) / ms); this.set(t); await this.stage.show(false); this.each(); } }
      this.set(); await this.stage.show(false);
      this.each();
    }
    this.set(); await this.stage.show();
  }
  /** The middle of the rings follows the finger: every phase is worked out again. */
  drag(x: number, y: number) { this.middle = [x, y]; this.set(); }
  async go(i: number, forward: boolean, job: Job) {
    if (i === 0) { this.n = 1; this.set(); await this.stage.show(); return; }
    if (i === 1 && forward) { await this.grow(20, job, 260); return; }
    if (this.n !== 20) { this.n = 20; this.set(); await this.stage.show(); }
  }
  caption() { return `${this.n} qubit${this.n > 1 ? 's' : ''}: ${count(2 ** this.n)} numbers`; }
  page(i: number): Page {
    const bytes = 8 * 2 ** this.n, memory = bytes < 1024 ? `${bytes} bytes` : bytes < 2 ** 20 ? `${bytes / 1024} KB` : `${bytes / 2 ** 20} MB`;
    return ([
      { title: 'One qubit is two numbers', text: `One for the answer 0, one for the answer 1. Each number has a size and a phase, so it takes 8 bytes. Every qubit you add doubles them all.`, sliders: [['n', 'Qubits', this.n, 1, 20, 1, `${this.n}, ${memory}`]] },
      { title: 'Twenty qubits: a million', text: `${count(2 ** 20)} numbers in 8 MB, each one a dot in the window. Drag your finger over them: this device turns every phase again for each picture. Or run one gate and time it.`, choices: [{ act: 'time', label: this.took ? `Again: ${this.took < 1 ? this.took.toFixed(2) : this.took.toFixed(1)} ms` : 'Run a gate' }] },
      { title: 'Why stop at twenty?', text: 'Here every gate is quick and every number still has its own dot. Then the doubling wins: 30 qubits need 8 GB, more than a phone gives an app. 50 need 8 million GB. A real quantum computer stores none of it. It simply has 50 qubits.' },
    ] as Page[])[i];
  }
  async act(name: string, v: number, _i: number, job: Job) {
    if (name === 'n') { if (v === this.n + 1) await this.grow(v, job, 260); else { this.n = v; this.set(); await this.stage.show(); } return; }
    // One gate once, then the same a hundred and one times, each followed by a read of the result, so that
    // nothing is still under way when the clock stops. The difference is a hundred gates.
    const h = work({ kind: 'H', col: 0, wire: Math.floor(chance() * 20), controls: [] }, 20), run = async (times: number) => { const start = performance.now(); this.machine.apply(h, times); await this.machine.settle(); return performance.now() - start; };
    await run(1);
    const one = await run(1);
    this.took = Math.max(0.01, ((await run(101)) - one) / 100);
    await this.stage.show();
  }
}

export const DEMOS = (stage: Stage): Demo[] => [new Grover(stage), new Shor(stage), new Bell(stage), new Teleport(stage), new Question(stage), new Fill(stage)];
