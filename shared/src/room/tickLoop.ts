import type { GameRoom } from "./GameRoom";

/** Something the tick loop can drive: the room, or the room plus its bots. */
export interface Tickable {
  tick(dt: number, now: number): void;
}

/** A running (or paused) tick loop. */
export interface TickLoop {
  /** Stop ticking. Time that passes while stopped is not simulated. */
  stop(): void;
  /** Resume ticking from the clock's current reading. No-op while running. */
  start(): void;
  readonly running: boolean;
}

export interface TickLoopOptions {
  /**
   * The clock that stamps ticks, `Date.now` by default. Pass the room's own
   * clock so a paused clock also pauses the loop's notion of owed steps.
   */
  now?: () => number;
}

/**
 * Drive `room.tick` at a fixed rate. Uses an accumulator so the simulation
 * always advances in exact `1 / hz` steps regardless of timer jitter, and
 * catches up (bounded) after a stall.
 *
 * The loop starts running. Returns a handle that can stop and start it.
 */
export function startTickLoop(
  room: GameRoom | Tickable,
  hz: number,
  options: TickLoopOptions = {}
): TickLoop {
  const stepMs = 1000 / hz;
  const dt = 1 / hz;
  const maxCatchUpSteps = 5;
  const now = options.now ?? Date.now;

  let last = 0;
  let accumulator = 0;
  let handle: ReturnType<typeof setInterval> | null = null;

  const step = () => {
    const current = now();
    accumulator += current - last;
    last = current;

    // Each catch-up step gets the time it simulates up to, so the snapshots
    // it produces carry distinct, increasing `serverTime`s (clients
    // interpolate between them) and none is stamped ahead of real time.
    let stepNow = current - accumulator;
    let steps = 0;
    while (accumulator >= stepMs && steps < maxCatchUpSteps) {
      stepNow += stepMs;
      room.tick(dt, stepNow);
      accumulator -= stepMs;
      steps += 1;
    }
    // Drop time we could not catch up on rather than spiralling.
    if (steps === maxCatchUpSteps) accumulator = 0;
  };

  const start = () => {
    if (handle !== null) return;
    last = now();
    accumulator = 0;
    handle = setInterval(step, stepMs);
  };

  const stop = () => {
    if (handle === null) return;
    clearInterval(handle);
    handle = null;
  };

  start();
  return {
    stop,
    start,
    get running() {
      return handle !== null;
    },
  };
}
