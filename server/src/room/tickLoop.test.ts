import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GameRoom } from "./GameRoom";
import { startTickLoop } from "./tickLoop";

describe("startTickLoop", () => {
  const calls: Array<{ dt: number; now: number }> = [];
  const room = {
    tick: (dt: number, now: number) => {
      calls.push({ dt, now });
    },
  } as unknown as GameRoom;
  let stop: () => void;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(100_000);
    calls.length = 0;
  });

  afterEach(() => {
    stop();
    vi.useRealTimers();
  });

  it("ticks once per step in exact dt increments", () => {
    stop = startTickLoop(room, 20);
    vi.advanceTimersByTime(150);
    expect(calls.map((c) => c.dt)).toEqual([0.05, 0.05, 0.05]);
    expect(calls.map((c) => c.now)).toEqual([100_050, 100_100, 100_150]);
  });

  it("gives each catch-up step its own increasing time, never ahead of the clock", () => {
    stop = startTickLoop(room, 20);
    // The process stalled: by the time the interval first fires, 250 ms have
    // passed and five steps are owed. Each gets the time it simulates up to.
    vi.setSystemTime(100_200);
    vi.advanceTimersByTime(50);

    expect(calls.map((c) => c.now)).toEqual([100_050, 100_100, 100_150, 100_200, 100_250]);
  });
});
