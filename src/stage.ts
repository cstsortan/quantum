// Runs what is on show. One job at a time has the machine: a new one asks the old one to stop, waits
// until it has left the state whole, and then starts.
import type { Machine, View } from './machine.ts';
import { insight, PAIRS, type Insight, type Run } from './machine.ts';

export interface Job { stop: boolean }
const smooth = (t: number) => t * t * (3 - 2 * t);
export const frame = () => new Promise<number>((r) => requestAnimationFrame(r));
/** People who ask for less motion get the steps without the way between them. */
export const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export class Stage {
  machine: Machine; view: View | null = null; insight: Insight | null = null;
  private tail: Promise<unknown> = Promise.resolve(); private job: Job = { stop: false };
  /** Called whenever there is something new to draw. */
  drawn: () => void = () => {};
  /** Called when a job fails, which is what happens if the graphics chip goes away. */
  failed: (e: unknown) => void = () => {};
  constructor(machine: Machine) { this.machine = machine; }

  do<T>(f: (job: Job) => Promise<T>): Promise<T | undefined> {
    this.job.stop = true;
    const job = (this.job = { stop: false }), next = this.tail.then(() => f(job)).catch((e) => { this.failed(e); return undefined; });
    this.tail = next;
    return next;
  }
  /** Draws the state. The globes of large machines are only worked out when it stands still. */
  async show(still = true) {
    this.view = await this.machine.see();
    if (still || this.machine.n <= 6) { await this.machine.settle(); this.insight = insight(this.machine, this.machine.n <= PAIRS); }
    this.drawn();
  }
  /** Applies one column of a run, a little more in every frame. */
  async step(run: Run, job: Job, ms: number) {
    if (calm() || ms <= 0 || job.stop) { await run.to(run.at + 1); await this.show(); return; }
    await run.open();
    const start = await frame();
    for (let t = 0; t < 1 && !job.stop;) {
      t = Math.min(1, ((await frame()) - start) / ms);
      if (t < 1) { run.part(smooth(t)); await this.show(false); }
    }
    run.part(0);
    await run.to(run.at + 1);
    await this.show();
  }
  async play(run: Run, to: number, job: Job, ms: number, each: () => void = () => {}) {
    while (run.at < to && !job.stop) { each(); await this.step(run, job, ms); }
    each();
  }
  async wait(ms: number, job: Job) { const start = await frame(); while (!job.stop && (await frame()) - start < ms); }
}
