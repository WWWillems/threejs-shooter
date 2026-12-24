import type { Vec3 } from "../types";
import { CROUCH_CENTER_HEIGHT, PLAYER_SIZE, type Inventory, type NavGrid, type Rng, type WeaponId } from "../sim";
import { flatDistance, turnBetween } from "./BotBody";
import type { BotProfile } from "./BotProfile";
import type { BotSenses } from "./BotSenses";

/** Where to stand, given where everybody else is. Pure choices: `BotBrain` decides when to ask. */
export interface Ground {
  nav: NavGrid;
  senses: BotSenses;
  rng: Rng;
}

/** Rockets hurt the shooter too inside the blast radius; keep them for range. */
export const ROCKET_MIN_RANGE = 8;
/** Between which ranges a favourite weapon makes sense, metres. */
const SUITS: Partial<Record<WeaponId, readonly [number, number]>> = { shotgun: [0, 10], precision: [12, 60], rifle: [5, 40] };
/** Teammates closer than this crowd a spot, metres. */
const CROWDED = 2.5;
/** How far out to look for cover, metres, nearest first. */
const COVER_RINGS = [1.5, 3, 4.5, 6.5, 9];

/** The spot on the ground at `x`, `z` as the position of someone standing (or crouching) there. */
export const standingAt = (nav: NavGrid, { x, z }: { x: number; z: number }, crouched = false): Vec3 => ({
  x,
  y: nav.groundAt(x, z) + (crouched ? CROUCH_CENTER_HEIGHT : PLAYER_SIZE.y / 2),
  z,
});

const crowding = (at: Vec3, mates: readonly Vec3[]): number =>
  mates.reduce((sum, mate) => sum + Math.max(0, 1 - flatDistance(at, mate) / CROWDED), 0);

/** Half a body and a bit, metres. */
const BODY = 0.8;
/** A shot at the target may fly this much further and still hit somebody, metres. */
const BEHIND_TARGET = 2;
/** Shots mostly land within this share of the steady error. */
const LIKELY = 0.9;

/** Whether a teammate stands where a shot from `from` at `to` could well go, given how steady the aim is. */
export function endangersMate(from: Vec3, to: Vec3, mates: readonly Vec3[], steadyErrorDeg: number): boolean {
  const range = flatDistance(from, to);
  if (range < 1e-3) return false;
  const aim = { x: (to.x - from.x) / range, z: (to.z - from.z) / range };
  const spread = Math.tan((steadyErrorDeg * LIKELY * Math.PI) / 180);
  return mates.some((mate) => {
    const x = mate.x - from.x;
    const z = mate.z - from.z;
    const along = x * aim.x + z * aim.z;
    return along > 0 && along < range + BEHIND_TARGET && Math.abs(x * aim.z - z * aim.x) < BODY + along * spread;
  });
}

/**
 * A few steps to somewhere better while shooting at `enemy`: mostly sideways,
 * towards the distance this bot likes, clear of teammates, and with the enemy
 * still in view. Null when hemmed in.
 */
export function sidestep(
  { nav, senses, rng }: Ground,
  from: Vec3,
  enemy: Vec3,
  { engageRange, tooCloseRange, steadyErrorDeg }: BotProfile,
  mates: readonly Vec3[],
  last: Vec3 | null
): Vec3 | null {
  const range = Math.max(1e-3, flatDistance(from, enemy));
  const towards = { x: (enemy.x - from.x) / range, z: (enemy.z - from.z) / range };
  const phase = rng.next() * Math.PI * 2;
  let best: Vec3 | null = null;
  let bestScore = -Infinity;
  for (let i = 0; i < 10; i++) {
    const angle = phase + (i / 10) * Math.PI * 2;
    const dir = { x: Math.cos(angle), z: Math.sin(angle) };
    const metres = rng.range(1.5, 3.5);
    const spot = standingAt(nav, { x: from.x + dir.x * metres, z: from.z + dir.z * metres });
    if (!nav.hasLineOfWalk(from, spot)) continue;
    const reach = flatDistance(spot, enemy);
    const sideways = Math.abs(dir.x * towards.z - dir.z * towards.x);
    const score =
      sideways * 0.9 -
      Math.abs(reach - engageRange) * 0.25 -
      (reach < tooCloseRange ? 1.5 : 0) -
      crowding(spot, mates) * 1.5 +
      (senses.between(spot, enemy) ? 1.2 : 0) -
      (endangersMate(spot, enemy, mates, steadyErrorDeg) ? 0.8 : 0) -
      (last ? (dir.x * last.x + dir.z * last.z) * 0.35 : 0) +
      rng.next() * 0.5;
    if (score > bestScore) {
      best = spot;
      bestScore = score;
    }
  }
  return best;
}

const walkingDistance = (nav: NavGrid, from: Vec3, to: Vec3): number =>
  nav.findPath(from, to)?.reduce(
    ({ metres, at }, next) => ({ metres: metres + flatDistance(at, next), at: next }),
    { metres: 0, at: from }
  ).metres ?? Infinity;

export interface Shelter {
  position: Vec3;
  /** Only hidden while crouched. */
  crouch: boolean;
}

/**
 * The nearest spot where none of `threats` can see us: a straight walk away, or
 * just round the corner of whatever we would hide behind.
 */
export function findCover({ nav, senses, rng }: Ground, from: Vec3, threats: readonly Vec3[], mates: readonly Vec3[]): Shelter | null {
  const hidden = (spot: Vec3): boolean => threats.every((threat) => !senses.between(spot, threat));
  if (hidden(from)) return { position: from, crouch: false };
  const phase = rng.next() * Math.PI * 2;
  for (const metres of COVER_RINGS) {
    let best: Shelter | null = null;
    let bestScore = -Infinity;
    for (let i = 0; i < 10; i++) {
      const angle = phase + (i / 10) * Math.PI * 2;
      const at = { x: from.x + Math.cos(angle) * metres, z: from.z + Math.sin(angle) * metres };
      const spot = standingAt(nav, at);
      if (!nav.isWalkable(spot)) continue;
      const crouch = !hidden(spot);
      if (crouch && !hidden(standingAt(nav, at, true))) continue;
      const nearest = Math.min(...threats.map((threat) => flatDistance(spot, threat)));
      const score = Math.min(nearest, 12) * 0.1 - crowding(spot, mates) - (crouch ? 0.3 : 0);
      if (score <= bestScore) continue;
      if (!nav.hasLineOfWalk(from, spot) && walkingDistance(nav, from, spot) > metres * 1.6 + 2) continue;
      best = { position: spot, crouch };
      bestScore = score;
    }
    if (best) return best;
  }
  return null;
}

/**
 * A way round: a spot to the side of `enemy`, on the side where the fewest
 * teammates already are. From there it is a short walk in.
 */
export function sideRoute({ nav, senses }: Ground, from: Vec3, enemy: Vec3, mates: readonly Vec3[]): Vec3 | null {
  const bearing = (p: Vec3): number => Math.atan2(p.x - enemy.x, p.z - enemy.z);
  const radius = Math.min(14, Math.max(7, flatDistance(from, enemy) * 0.7));
  const others = mates.filter((mate) => flatDistance(mate, enemy) < 25).map(bearing);
  let best: Vec3 | null = null;
  let bestScore = -Infinity;
  for (const turn of [-1.9, -1.4, -0.9, 0.9, 1.4, 1.9]) {
    const angle = bearing(from) + turn;
    const cell = nav.nearestWalkable({ x: enemy.x + Math.sin(angle) * radius, y: 0, z: enemy.z + Math.cos(angle) * radius });
    if (!cell) continue;
    const spot = standingAt(nav, nav.toWorld(cell));
    const apart = Math.min(1.5, ...others.map((other) => Math.abs(turnBetween(other, bearing(spot)))));
    const score = apart - Math.abs(turn) * 0.3 + (senses.between(spot, enemy) ? 0 : 0.4);
    if (score > bestScore) {
      best = spot;
      bestScore = score;
    }
  }
  return best;
}

/** The best weapon we carry with ammo for this range, loot included. */
export function pickWeapon(inventory: Inventory, range: number, favourite?: WeaponId): WeaponId | null {
  const loaded = (id: WeaponId): boolean => {
    const slot = inventory.slots[inventory.indexOf(id)];
    return slot !== undefined && slot.bulletsInMagazine + slot.totalBullets > 0;
  };
  let order: WeaponId[];
  if (range <= 6) order = ["flamethrower", "shotgun", "arc", "rifle", "pistol"];
  else if (range <= 16) order = ["arc", "rifle", "shotgun", "rocket", "pistol"];
  else if (range <= 40) order = ["rifle", "rocket", "precision", "pistol"];
  else order = ["precision", "rifle", "rocket", "pistol"];
  const suits = favourite && SUITS[favourite];
  if (favourite && suits && range >= suits[0] && range <= suits[1]) order.unshift(favourite);
  if (range < ROCKET_MIN_RANGE) order = order.filter((id) => id !== "rocket");
  return order.find(loaded) ?? inventory.slots.find((s) => s.id !== null && s.bulletsInMagazine + s.totalBullets > 0)?.id ?? null;
}
