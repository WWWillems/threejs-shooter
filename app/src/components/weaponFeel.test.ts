import { describe, expect, it } from "vitest";
import { WEAPONS } from "@threejs-shooter/shared";
import { SpreadState, WEAPON_FEEL } from "./weaponFeel";

const spray = (s: SpreadState, shots: number): void => {
  for (let i = 0; i < shots; i++) {
    s.shot("rifle");
    for (let f = 0; f < 6; f++) s.update(1 / 60, WEAPONS.rifle.fireRate);
  }
};

describe("spread", () => {
  it("grows while the trigger is held, up to a cap, and settles once it is released", () => {
    const s = new SpreadState();
    const rested = s.angle("rifle");
    spray(s, 3);
    const early = s.angle("rifle");
    expect(early).toBeGreaterThan(rested);
    spray(s, 30);
    expect(s.angle("rifle")).toBeCloseTo(rested + WEAPON_FEEL.rifle.maxBloom);
    for (let f = 0; f < 60; f++) s.update(1 / 60, WEAPONS.rifle.fireRate);
    expect(s.angle("rifle")).toBeLessThan(rested + 0.001);
  });

  it("widens on the move and tightens when crouched", () => {
    const s = new SpreadState();
    const still = s.angle("rifle");
    s.setStance(10, false);
    expect(s.angle("rifle")).toBeCloseTo(still + WEAPON_FEEL.rifle.moveSpread);
    s.setStance(0, true);
    expect(s.angle("rifle")).toBeLessThan(still);
  });
});
