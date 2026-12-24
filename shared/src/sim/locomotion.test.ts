import { describe, expect, it } from "vitest";
import { LOCOMOTION, Locomotion, ROLL, targetSpeed, type LocomotionInput } from "./locomotion";

const input = (over: Partial<LocomotionInput> = {}): LocomotionInput => ({
  move: { x: 0, z: 0 },
  facing: { x: 0, z: -1 },
  sprint: false,
  crouch: false,
  firing: false,
  ...over,
});
const forward = { x: 0, z: -1 };
const back = { x: 0, z: 1 };
const side = { x: 1, z: 0 };

const run = (l: Locomotion, seconds: number, i: LocomotionInput, hz = 60): number => {
  let distance = 0;
  for (let n = 0; n < Math.round(seconds * hz); n++) {
    const v = l.step(1 / hz, i);
    distance += Math.hypot(v.x, v.z) / hz;
  }
  return distance;
};

describe("target speed", () => {
  it("sprints forwards only", () => {
    expect(targetSpeed(input({ move: forward, sprint: true }))).toBeCloseTo(LOCOMOTION.sprintSpeed);
    expect(targetSpeed(input({ move: side, sprint: true }))).toBe(targetSpeed(input({ move: side })));
    expect(targetSpeed(input({ move: back, sprint: true }))).toBe(targetSpeed(input({ move: back })));
  });

  it("is slower backwards, crouched and while firing", () => {
    const plain = targetSpeed(input({ move: forward }));
    expect(targetSpeed(input({ move: back }))).toBeLessThan(targetSpeed(input({ move: side })));
    expect(targetSpeed(input({ move: side }))).toBeLessThan(plain);
    expect(targetSpeed(input({ move: forward, crouch: true, sprint: true }))).toBeCloseTo(LOCOMOTION.crouchSpeed);
    expect(targetSpeed(input({ move: forward, firing: true, sprint: true }))).toBeLessThan(plain);
  });
});

describe("momentum", () => {
  it("takes about a tenth of a second to get going and to stop", () => {
    const l = new Locomotion();
    run(l, 0.05, input({ move: forward }));
    expect(l.speed).toBeGreaterThan(2);
    expect(l.speed).toBeLessThan(4);
    run(l, 0.07, input({ move: forward }));
    expect(l.speed).toBeCloseTo(LOCOMOTION.runSpeed);
    run(l, 0.05, input());
    expect(l.speed).toBeGreaterThan(0);
    run(l, 0.05, input());
    expect(l.speed).toBe(0);
  });

  it("covers the same ground at different frame rates", () => {
    const at60 = run(new Locomotion(), 1, input({ move: forward }), 60);
    const at240 = run(new Locomotion(), 1, input({ move: forward }), 240);
    expect(Math.abs(at60 - at240)).toBeLessThan(0.06);
  });
});

describe("dodge roll", () => {
  it("bursts along its own direction whatever the keys say, then cools down", () => {
    const l = new Locomotion();
    expect(l.tryRoll(side)).toBe(true);
    expect(l.tryRoll(side)).toBe(false);
    const distance = run(l, ROLL.duration, input({ move: back }));
    expect(l.velocity.z).toBe(0);
    expect(distance).toBeGreaterThan(3.5);
    expect(distance).toBeLessThan(4.5);
    run(l, 0.05, input());
    expect(l.isRolling).toBe(false);
    expect(l.tryRoll(side)).toBe(false);
    run(l, ROLL.cooldown, input());
    expect(l.tryRoll(side)).toBe(true);
  });

  it("is dropped by halt, so losing control mid-roll cannot leave the player stuck in it", () => {
    const l = new Locomotion();
    l.tryRoll(side);
    run(l, 0.1, input());
    l.halt();
    expect(l.rollProgress).toBe(0);
    expect(l.speed).toBe(0);
  });
});
