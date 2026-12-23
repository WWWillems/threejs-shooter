import { describe, expect, it } from "vitest";
import { aabbFromCenterSize, playerHitbox, sweepSegmentRotatedAABB, vec3, type Vec3 } from "@threejs-shooter/shared";
import type { WorldCollider } from "../environment/WorldColliders";
import { GUN_HEIGHT, resolveAim, shotDirection, type AimPlayer } from "./aim";

const camera = vec3(14.142, 16, 14.142);
/** A view ray through the world point the crosshair covers. */
const lookAt = (p: Vec3) => {
  const d = vec3(p.x - camera.x, p.y - camera.y, p.z - camera.z);
  const l = Math.hypot(d.x, d.y, d.z);
  return { origin: camera, direction: vec3(d.x / l, d.y / l, d.z / l) };
};
const aimAt = (p: Vec3, over: { players?: AimPlayer[]; obstacles?: WorldCollider[]; gunHeight?: number } = {}) =>
  resolveAim({ ...lookAt(p), gunHeight: GUN_HEIGHT.standing, players: [], obstacles: [], ...over })!;
const shooter = vec3(0, 1, 0);
/** Fire from a muzzle in front of the shooter and see whether the shot crosses `box`. */
const hits = (aim: ReturnType<typeof aimAt>, box: { box: ReturnType<typeof aabbFromCenterSize>; yaw?: number }, range = 60) => {
  const reach = Math.hypot(aim.point.x, aim.point.z);
  const muzzle = vec3((aim.point.x / reach) * 1.2, GUN_HEIGHT.standing, (aim.point.z / reach) * 1.2);
  const d = shotDirection(shooter, muzzle, aim)!;
  const end = vec3(muzzle.x + d.x * range, muzzle.y + d.y * range, muzzle.z + d.z * range);
  return sweepSegmentRotatedAABB(muzzle, end, box.box, box.yaw ?? 0) !== null;
};
const crate = (position: Vec3, size: number): WorldCollider => ({
  id: "crate", kind: "crate", box: aabbFromCenterSize(position, vec3(size, size, size)),
});

describe("resolveAim", () => {
  it("fires level over open ground, so shots carry past the crosshair", () => {
    const aim = aimAt(vec3(-5, GUN_HEIGHT.standing, 0));
    expect(aim.onTarget).toBe(false);
    expect(aim.point.x).toBeCloseTo(-5);
    expect(shotDirection(shooter, vec3(-1.2, 1.36, 0), aim)!.y).toBe(0);
    expect(hits(aim, playerHitbox(vec3(-15, 1, 0), 0))).toBe(true);
  });

  it("hits the player the crosshair is on, from feet to head and from any side", () => {
    for (const at of [vec3(8, 1, -8), vec3(-8, 1, 8), vec3(-7, 1, -7), vec3(6, 1, 6)]) {
      const enemy: AimPlayer = { position: at, yaw: 0.4, crouched: false };
      for (const y of [0.2, 1, 1.9]) {
        const aim = aimAt(vec3(at.x, y, at.z), { players: [enemy] });
        expect(aim.onTarget).toBe(true);
        expect(hits(aim, playerHitbox(at, 0.4))).toBe(true);
      }
    }
  });

  it("aims down at a crouched player, whom level fire would clear", () => {
    const at = vec3(-8, 0.5, 0);
    const box = playerHitbox(at, 0, true);
    expect(hits(aimAt(vec3(-20, GUN_HEIGHT.standing, 0)), box)).toBe(false);
    expect(hits(aimAt(vec3(-8, 0.8, 0), { players: [{ position: at, yaw: 0, crouched: true }] }), box)).toBe(true);
  });

  it("lets low cover protect a crouched player", () => {
    const at = vec3(-10, 0.5, 0);
    const cover = crate(vec3(-9, 0.5, 0), 1);
    const aim = aimAt(vec3(-10, 1.1, 0), { players: [{ position: at, yaw: 0, crouched: true }] });
    expect(aim.onTarget).toBe(true);
    expect(hits(aim, cover)).toBe(true);
  });

  it("can hit a crate lower than the muzzle when pointing at it, and shoots over it otherwise", () => {
    const low = crate(vec3(-6, 0.5, 2), 1);
    expect(hits(aimAt(vec3(-6, 0.5, 2), { obstacles: [low] }), low)).toBe(true);
    expect(hits(aimAt(vec3(-18, GUN_HEIGHT.standing, 6), { obstacles: [low] }), low)).toBe(false);
  });

  it("looks past tall buildings and things bullets pass through", () => {
    const wall: WorldCollider = { id: "w", kind: "solid", box: aabbFromCenterSize(vec3(-3, 3, -3), vec3(2, 6, 2)) };
    const bush: WorldCollider = { ...crate(vec3(-3, 0.5, -3), 1), kind: "movement-only" };
    expect(aimAt(vec3(-3, 1, -3), { obstacles: [wall, bush] }).onTarget).toBe(false);
  });
});

describe("shotDirection", () => {
  it("still fires forwards when the crosshair is between the player and the muzzle", () => {
    const d = shotDirection(shooter, vec3(0.19, 1.38, -1.2), { point: vec3(0, 1.38, -0.6), onTarget: false })!;
    expect(d.z).toBeLessThan(-0.98);
  });
});
