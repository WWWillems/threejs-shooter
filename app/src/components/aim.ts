import {
  playerHitbox,
  sweepSegmentRotatedAABB,
  type Vec3,
} from "@threejs-shooter/shared";
import type { WorldCollider } from "../environment/WorldColliders";

/** Height above the ground at which a standing / crouched player holds the muzzle. */
export const GUN_HEIGHT = { standing: 1.38, crouched: 0.88 } as const;

/** Solid world geometry up to this height counts as something you can point at. */
const MAX_COVER_HEIGHT = 2;
/** Keep the aim point this far inside the top / bottom of whatever is targeted. */
const COVER_MARGIN = 0.15;
const BODY_MARGIN = 0.35;
const RAY_LENGTH = 200;

export interface AimPlayer {
  position: Vec3;
  yaw: number;
  crouched: boolean;
}

export interface AimQuery {
  /** The view ray through the crosshair; `direction` is unit length. */
  origin: Vec3;
  direction: Vec3;
  gunHeight: number;
  players: Iterable<AimPlayer>;
  obstacles: Iterable<WorldCollider>;
}

export interface AimResult {
  point: Vec3;
  /** The crosshair is on a player or on cover, rather than on open space. */
  onTarget: boolean;
}

/**
 * Turn "the crosshair is here on screen" into a world point to shoot at.
 *
 * Over open space that is a point at muzzle height, so shots fly level and carry
 * on past the crosshair. Over a player or a piece of cover it is a point on that
 * thing: from an angled camera, the level plane would otherwise put the aim
 * point behind or in front of what the player is plainly pointing at, and level
 * shots could never touch a crate lower than the muzzle.
 */
export function resolveAim(query: AimQuery): AimResult | null {
  const { origin, direction, gunHeight } = query;
  const end = {
    x: origin.x + direction.x * RAY_LENGTH,
    y: origin.y + direction.y * RAY_LENGTH,
    z: origin.z + direction.z * RAY_LENGTH,
  };

  let nearest = Infinity;
  let point: Vec3 | null = null;

  for (const player of query.players) {
    const { box, yaw } = playerHitbox(player.position, player.yaw, player.crouched);
    const t = sweepSegmentRotatedAABB(origin, end, box, yaw);
    if (t === null || t >= nearest) continue;
    nearest = t;
    // Where the ray passes closest to the body's vertical axis. This keeps any
    // sideways lead the player is giving, unlike snapping to the centre.
    const planar = direction.x ** 2 + direction.z ** 2;
    const along = planar < 1e-9 ? 0 :
      ((player.position.x - origin.x) * direction.x +
        (player.position.z - origin.z) * direction.z) / planar;
    point = {
      x: origin.x + direction.x * along,
      y: clamp(gunHeight, box.min.y + BODY_MARGIN, box.max.y - BODY_MARGIN),
      z: origin.z + direction.z * along,
    };
  }

  for (const { kind, box } of query.obstacles) {
    if (kind === "movement-only") continue; // bullets pass through these
    if (kind !== "crate" && box.max.y > MAX_COVER_HEIGHT) continue;
    const t = sweepSegmentRotatedAABB(origin, end, box, 0);
    if (t === null || t >= nearest) continue;
    nearest = t;
    point = {
      x: origin.x + direction.x * RAY_LENGTH * t,
      y: clamp(gunHeight, box.min.y + COVER_MARGIN, box.max.y - COVER_MARGIN),
      z: origin.z + direction.z * RAY_LENGTH * t,
    };
  }

  if (point) return { point, onTarget: true };

  if (Math.abs(direction.y) < 1e-6) return null;
  const t = (gunHeight - origin.y) / direction.y;
  if (t <= 0) return null;
  return {
    point: { x: origin.x + direction.x * t, y: gunHeight, z: origin.z + direction.z * t },
    onTarget: false,
  };
}

/** Shots converge on a level aim point no nearer than this, so the offset muzzle does not toe in. */
const MIN_CONVERGENCE = 3.5;

/**
 * Unit direction from the muzzle to the aim point. The muzzle is well in front
 * of the body, so an aim point close to the player can be beside or behind it;
 * shots still leave forwards.
 */
export function shotDirection(shooter: Vec3, muzzle: Vec3, aim: AimResult): Vec3 | null {
  let ax = aim.point.x - shooter.x;
  let az = aim.point.z - shooter.z;
  const reach = Math.hypot(ax, az);
  if (reach < 1e-3) return null;
  ax /= reach;
  az /= reach;

  const distance = aim.onTarget ? reach : Math.max(reach, MIN_CONVERGENCE);
  let dx = shooter.x + ax * distance - muzzle.x;
  let dz = shooter.z + az * distance - muzzle.z;
  const dy = aim.onTarget ? aim.point.y - muzzle.y : 0;
  if (dx * ax + dz * az < 0.1) {
    dx = ax * 0.1;
    dz = az * 0.1;
  }
  const length = Math.hypot(dx, dy, dz);
  return { x: dx / length, y: dy / length, z: dz / length };
}

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));
