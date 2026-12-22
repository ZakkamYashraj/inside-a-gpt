/** The show's clock. It knows when things happen, never what they look like. */
import type { Program } from "./scene/motion";

/** With reduced motion there is no movement: each step is shown as a picture for this long. */
const PICTURE_SECONDS = 3;
/** A slow frame never makes the show jump further than this. */
const LONGEST_FRAME = 0.1;

export interface Clock {
  /** Draw the show at `t`. */
  draw(): void;
  /** The end has been reached by playing. */
  ended(): void;
  /** Whether anyone can see it. The show waits otherwise. */
  watched(): boolean;
  /** Whether to go from picture to picture. */
  calm(): boolean;
}

export class Player {
  t = 0;
  playing = false;
  program!: Program;
  private last = 0;
  private shown = 0;
  private frame = 0;
  /** Where playing stops: the end, or partway for a stop of the tour. */
  private until = 0;

  constructor(private readonly clock: Clock) {}

  load(program: Program, t: number, play: boolean): void {
    this.program = program;
    this.t = play && this.clock.calm() ? program.beats[0].end : Math.min(program.length, Math.max(0, t));
    if (play) this.play();
    else this.pause();
  }

  play(until = this.program.length): void {
    this.until = until;
    if (this.t >= this.program.length) this.t = this.clock.calm() ? this.program.beats[0].end : 0;
    this.playing = true;
    this.last = performance.now();
    this.shown = 0;
    this.frame ||= requestAnimationFrame((now) => this.tick(now));
    this.clock.draw();
  }

  pause(): void {
    this.playing = false;
    this.clock.draw();
  }

  go(t: number): void {
    this.t = Math.min(this.program.length, Math.max(0, t));
    this.pause();
  }

  /** To the end of this step or the next, or back to the end of the one before. */
  step(by: 1 | -1): void {
    this.go(this.stop(by));
  }

  private stop(by: 1 | -1): number {
    const stops = [...(this.clock.calm() ? [] : [0]), ...this.program.beats.map((b) => b.end)];
    return by > 0 ? (stops.find((s) => s > this.t + 1e-6) ?? this.program.length) : (stops.filter((s) => s < this.t - 1e-6).at(-1) ?? stops[0]);
  }

  private tick(now: number): void {
    this.frame = 0;
    if (!this.playing) return;
    const passed = Math.min(LONGEST_FRAME, Math.max(0, now - this.last) / 1000);
    this.last = now;
    if (this.clock.watched()) {
      const { length } = this.program;
      if (!this.clock.calm()) this.t = Math.min(this.until, this.t + passed);
      else if ((this.shown += passed) >= PICTURE_SECONDS) {
        this.shown = 0;
        if (this.t >= length) return this.finish();
        this.t = this.stop(1);
      }
      // Between automatic picks, the last picture gets its time too.
      if (this.t >= length && !(this.clock.calm() && this.program.auto)) return this.finish();
      if (this.until < length && this.t >= this.until) return this.pause();
      this.clock.draw();
    }
    this.frame = requestAnimationFrame((time) => this.tick(time));
  }

  private finish(): void {
    this.playing = false;
    this.clock.draw();
    this.clock.ended();
  }
}
