import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GameRoom } from "./GameRoom";
import { PausableClock } from "./PausableClock";
import { startTickLoop, type TickLoop } from "./tickLoop";

describe("startTickLoop", () => {
  const calls: Array<{ dt: number; now: number }> = [];
  const room = {
    tick: (dt: number, now: number) => {
      calls.push({ dt, now });
    },
  } as unknown as GameRoom;
  let loop: TickLoop;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(100_000);
    calls.length = 0;
  });

  afterEach(() => {
    loop.stop();
    vi.useRealTimers();
  });

  it("ticks once per step in exact dt increments", () => {
    loop = startTickLoop(room, 20);
    vi.advanceTimersByTime(150);
    expect(calls.map((c) => c.dt)).toEqual([0.05, 0.05, 0.05]);
    expect(calls.map((c) => c.now)).toEqual([100_050, 100_100, 100_150]);
  });

  it("gives each catch-up step its own increasing time, never ahead of the clock", () => {
    loop = startTickLoop(room, 20);
    // The process stalled: by the time the interval first fires, 250 ms have
    // passed and five steps are owed. Each gets the time it simulates up to.
    vi.setSystemTime(100_200);
    vi.advanceTimersByTime(50);

    expect(calls.map((c) => c.now)).toEqual([100_050, 100_100, 100_150, 100_200, 100_250]);
  });

  it("stops and starts without owing the time spent stopped", () => {
    loop = startTickLoop(room, 20);
    vi.advanceTimersByTime(100);
    expect(calls).toHaveLength(2);
    expect(loop.running).toBe(true);

    loop.stop();
    expect(loop.running).toBe(false);
    vi.advanceTimersByTime(1000);
    expect(calls).toHaveLength(2);

    loop.start();
    expect(loop.running).toBe(true);
    vi.advanceTimersByTime(100);
    expect(calls).toHaveLength(4);
    expect(calls[calls.length - 1]?.now).toBe(101_200);
  });

  it("stamps ticks from the room's pausable clock", () => {
    const clock = new PausableClock();
    loop = startTickLoop(room, 20, { now: () => clock.now() });
    vi.advanceTimersByTime(100);
    expect(calls.map((c) => c.now)).toEqual([100_050, 100_100]);

    // Paused: wall time passes, room time does not, so no steps are owed.
    clock.pause();
    loop.stop();
    vi.advanceTimersByTime(5000);
    clock.resume();
    loop.start();
    vi.advanceTimersByTime(100);
    expect(calls.map((c) => c.now)).toEqual([100_050, 100_100, 100_150, 100_200]);
  });
});

describe("PausableClock", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000);
  });
  afterEach(() => vi.useRealTimers());

  it("follows the source clock until paused, then holds", () => {
    const clock = new PausableClock();
    expect(clock.now()).toBe(1_000);
    vi.setSystemTime(1_500);
    expect(clock.now()).toBe(1_500);
    clock.pause();
    vi.setSystemTime(9_000);
    expect(clock.now()).toBe(1_500);
    expect(clock.paused).toBe(true);
  });

  it("resumes from where it stopped, not from wall time", () => {
    const clock = new PausableClock();
    clock.pause();
    vi.setSystemTime(4_000);
    clock.resume();
    expect(clock.now()).toBe(1_000);
    vi.setSystemTime(4_250);
    expect(clock.now()).toBe(1_250);
  });

  it("ignores repeated pause and resume calls", () => {
    const clock = new PausableClock();
    clock.pause();
    clock.pause();
    vi.setSystemTime(2_000);
    clock.resume();
    clock.resume();
    expect(clock.now()).toBe(1_000);
  });
});
