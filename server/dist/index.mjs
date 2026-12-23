import express from 'express';
import * as http from 'http';
import { Server } from 'socket.io';
import cors from 'cors';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const GAME_EVENTS = {
  GAME: {
    /** Server -> client: authoritative full sync of the world (on join and on every round reset). */
    STATE: "game:state"
  },
  MATCH: {
    /** Server -> all: the match entered a new phase (warmup, countdown, active, round-end). */
    PHASE: "match:phase"
  },
  WORLD: {
    /** Server -> all, every tick: continuous state of everything that moves. */
    SNAPSHOT: "world:snapshot",
    INTERACT: "world:interact",
    BLAST: "world:blast",
    ARC: "world:arc"
  },
  USER: {
    /** Server -> others: a socket connected (before it joined the game). */
    CONNECTED: "user:connected",
    /** Client -> server: join the game. Server -> others: someone joined. */
    JOINED: "user:joined",
    /** Server -> joining client: the join was refused (room full). */
    JOIN_REJECTED: "user:join-rejected",
    /** Client -> server: take me out of the game but keep the connection. */
    LEAVE: "user:leave",
    /** Server -> others: a player left. */
    DISCONNECTED: "user:disconnected"
  },
  CHAT: {
    /** Client -> server: send a chat message. Server -> all: accepted message. */
    MESSAGE: "chat:message"
  },
  PLAYER: {
    /** Client -> server: my position. Replicated to others via WORLD.SNAPSHOT. */
    POSITION: "player:position",
    /** Client -> server: I want to respawn. Server -> all: a player respawned here. */
    RESPAWN: "player:respawn"
  },
  WEAPON: {
    /** Client -> server: fire intent. Server -> others: someone fired (cosmetic bullet). */
    SHOOT: "weapon:shoot",
    /** Client -> server: I switched weapon. Server -> others: same. */
    SWITCH: "weapon:switch"
  },
  COMBAT: {
    /** Server -> all: a server bullet hit a player. */
    HIT: "combat:hit",
    /** Server -> all: a player's HP reached zero. */
    KILL: "combat:kill"
  },
  CRATE: {
    /** Server -> all: a crate took damage. */
    DAMAGED: "crate:damaged",
    /** Server -> all: a crate's HP reached zero; remove it. */
    DESTROYED: "crate:destroyed"
  },
  GRENADE: {
    /** Client -> server: throw intent (with the grenade kind). Server -> others: someone threw (cosmetic). */
    THROW: "grenade:throw",
    /** Server -> all: a grenade detonated; frag damage travels as COMBAT.HIT, clouds via WORLD.SNAPSHOT. */
    EXPLODED: "grenade:exploded"
  },
  PICKUP: {
    /** Server -> all: a pickup appeared in the world. */
    SPAWNED: "pickup:spawned",
    /** Client -> server: I'm standing on this pickup and want it. */
    CLAIM: "pickup:claim",
    /** Server -> all: a player took a pickup. */
    TAKEN: "pickup:taken",
    /** Server -> all: a pickup timed out. */
    EXPIRED: "pickup:expired"
  },
  /** Money Run only. Bags are server-owned; see `shared/src/sim/moneyRun.ts`. */
  MONEY: {
    /** Server -> all: a bag appeared on a money spawn. */
    SPAWNED: "money:spawned",
    /** Client -> server: I'm within reach of this bag and want to carry it. */
    CLAIM: "money:claim",
    /** Server -> all: a player picked a bag up and now carries it. */
    TAKEN: "money:taken",
    /** Client -> server: put the bag I carry down here. */
    DROP: "money:drop",
    /** Server -> all: a carried bag is loose again (death, leave, or on request). */
    DROPPED: "money:dropped",
    /** Server -> all: a carrier reached their bank; the bag is gone and the team's total grew. */
    BANKED: "money:banked",
    /** Server -> all: a dropped bag lay around too long and vanished. */
    EXPIRED: "money:expired"
  }
};

const TICK_RATE = 20;

const MAX_NICKNAME_LENGTH = 24;
const UNSAFE_NICKNAME_CHARACTERS = /[\u0000-\u001F\u007F-\u009F\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u206F\uFEFF<>]/gu;
function sanitizeNickname(value) {
  if (typeof value !== "string") return "Player";
  const nickname = value.slice(0, MAX_NICKNAME_LENGTH * 4).normalize("NFKC").replace(UNSAFE_NICKNAME_CHARACTERS, "").replace(/\s+/gu, " ").trim();
  if (nickname.length === 0) return "Player";
  return Array.from(nickname).slice(0, MAX_NICKNAME_LENGTH).join("");
}

const vec3 = (x = 0, y = 0, z = 0) => ({ x, y, z });
const add = (a, b) => vec3(a.x + b.x, a.y + b.y, a.z + b.z);
const sub = (a, b) => vec3(a.x - b.x, a.y - b.y, a.z - b.z);
const scale = (a, s) => vec3(a.x * s, a.y * s, a.z * s);
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const length = (a) => Math.sqrt(dot(a, a));
const distance = (a, b) => length(sub(a, b));
const normalize = (a) => {
  const len = length(a);
  return len > 0 ? scale(a, 1 / len) : vec3(0, 0, -1);
};
const lerp = (a, b, t) => vec3(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t);
const rotateY = (v, angle) => {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return vec3(v.x * c + v.z * s, v.y, -v.x * s + v.z * c);
};

const aabbFromCenterSize = (center, size) => ({
  min: vec3(center.x - size.x / 2, center.y - size.y / 2, center.z - size.z / 2),
  max: vec3(center.x + size.x / 2, center.y + size.y / 2, center.z + size.z / 2)
});
const aabbFromBaseSize = (base, size) => ({
  min: vec3(base.x - size.x / 2, base.y, base.z - size.z / 2),
  max: vec3(base.x + size.x / 2, base.y + size.y, base.z + size.z / 2)
});
const aabbFromRotatedBox = (center, size, angle) => {
  const hx = size.x / 2;
  const hz = size.z / 2;
  const corners = [
    rotateY(vec3(hx, 0, hz), angle),
    rotateY(vec3(-hx, 0, hz), angle),
    rotateY(vec3(hx, 0, -hz), angle),
    rotateY(vec3(-hx, 0, -hz), angle)
  ];
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const c of corners) {
    minX = Math.min(minX, c.x);
    maxX = Math.max(maxX, c.x);
    minZ = Math.min(minZ, c.z);
    maxZ = Math.max(maxZ, c.z);
  }
  return {
    min: vec3(center.x + minX, center.y - size.y / 2, center.z + minZ),
    max: vec3(center.x + maxX, center.y + size.y / 2, center.z + maxZ)
  };
};
const aabbIntersects = (a, b) => a.min.x <= b.max.x && a.max.x >= b.min.x && a.min.y <= b.max.y && a.max.y >= b.min.y && a.min.z <= b.max.z && a.max.z >= b.min.z;
const aabbCenter = (box) => vec3(
  (box.min.x + box.max.x) / 2,
  (box.min.y + box.max.y) / 2,
  (box.min.z + box.max.z) / 2
);
function sweepSegmentAABB(from, to, box) {
  let tMin = 0;
  let tMax = 1;
  const axes = ["x", "y", "z"];
  for (const axis of axes) {
    const d = to[axis] - from[axis];
    const lo = box.min[axis];
    const hi = box.max[axis];
    const start = from[axis];
    if (Math.abs(d) < 1e-12) {
      if (start < lo || start > hi) return null;
      continue;
    }
    let t1 = (lo - start) / d;
    let t2 = (hi - start) / d;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return null;
  }
  return tMin;
}
const toRotatedBoxFrame = (box, yaw, p) => {
  const c = aabbCenter(box);
  return add(rotateY(sub(p, c), -yaw), c);
};
function sweepSegmentRotatedAABB(from, to, box, yaw) {
  if (yaw === 0) return sweepSegmentAABB(from, to, box);
  return sweepSegmentAABB(
    toRotatedBoxFrame(box, yaw, from),
    toRotatedBoxFrame(box, yaw, to),
    box
  );
}

var __defProp$8 = Object.defineProperty;
var __defNormalProp$8 = (obj, key, value) => key in obj ? __defProp$8(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
var __publicField$8 = (obj, key, value) => __defNormalProp$8(obj, key + "" , value);
class Rng {
  constructor(seed) {
    __publicField$8(this, "state");
    this.state = seed >>> 0;
  }
  /** Uniform float in [0, 1). */
  next() {
    this.state = this.state + 1831565813 >>> 0;
    let t = this.state;
    t = Math.imul(t ^ t >>> 15, t | 1);
    t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  }
  /** Uniform float in [min, max). */
  range(min, max) {
    return min + this.next() * (max - min);
  }
  /** Uniform integer in [0, n). */
  int(n) {
    return Math.floor(this.next() * n);
  }
}

const WEAPONS = {
  rocket: {
    id: "rocket",
    name: "Rocket Launcher",
    ammoType: "Rockets",
    ammoPickup: 2,
    color: 14191699,
    fireRate: 1.4,
    damage: 120,
    bulletSpeed: 18,
    range: 65,
    magazineSize: 1,
    reserveAmmo: 4,
    reloadTime: 2.8,
    pellets: 1,
    spreadAngle: 0
  },
  flamethrower: {
    id: "flamethrower",
    name: "Flamethrower",
    ammoType: "Fuel",
    ammoPickup: 40,
    color: 15971149,
    automatic: true,
    fireRate: 0.08,
    damage: 2,
    bulletSpeed: 18,
    range: 7,
    magazineSize: 80,
    reserveAmmo: 160,
    reloadTime: 2.6,
    pellets: 3,
    spreadAngle: 0.12
  },
  precision: {
    id: "precision",
    name: "Precision Rifle",
    ammoType: ".308 rounds",
    ammoPickup: 8,
    color: 11911626,
    fireRate: 1.35,
    damage: 85,
    bulletSpeed: 180,
    range: 140,
    magazineSize: 5,
    reserveAmmo: 20,
    reloadTime: 2.5,
    pellets: 1,
    spreadAngle: 0
  },
  arc: {
    id: "arc",
    name: "Arc Gun",
    ammoType: "Arc cells",
    ammoPickup: 12,
    color: 7854315,
    fireRate: 0.65,
    damage: 32,
    bulletSpeed: 75,
    range: 18,
    magazineSize: 8,
    reserveAmmo: 32,
    reloadTime: 2,
    pellets: 1,
    spreadAngle: 0
  },
  pistol: {
    id: "pistol",
    ammoType: "9mm rounds",
    ammoPickup: 30,
    color: 7184383,
    name: "Pistol",
    fireRate: 0.4,
    damage: 25,
    bulletSpeed: 75,
    range: 90,
    magazineSize: 12,
    reserveAmmo: 120,
    reloadTime: 1.2,
    pellets: 1,
    spreadAngle: 0
  },
  rifle: {
    id: "rifle",
    ammoType: "5.56mm rounds",
    ammoPickup: 40,
    color: 8629368,
    automatic: true,
    name: "Assault Rifle",
    fireRate: 0.1,
    damage: 25,
    bulletSpeed: 90,
    range: 90,
    magazineSize: 30,
    reserveAmmo: 150,
    reloadTime: 2,
    pellets: 1,
    spreadAngle: 0
  },
  shotgun: {
    id: "shotgun",
    ammoType: "12-gauge shells",
    ammoPickup: 12,
    color: 14127462,
    name: "Shotgun",
    fireRate: 0.8,
    damage: 25,
    bulletSpeed: 70,
    range: 90,
    magazineSize: 6,
    reserveAmmo: 30,
    reloadTime: 0.5,
    pellets: 3,
    spreadAngle: 0.1
  }
};
const WEAPON_IDS = ["pistol", "rifle", "shotgun", "rocket", "flamethrower", "precision", "arc"];
const ROCKET_BLAST_RADIUS = 5.5;
const rocketBlastDamage = (distance) => Math.max(0, Math.round(WEAPONS.rocket.damage * (1 - distance / ROCKET_BLAST_RADIUS)));
const isWeaponId = (value) => typeof value === "string" && WEAPON_IDS.includes(value);
function pelletYawOffsets(weapon) {
  const offsets = [];
  const mid = (weapon.pellets - 1) / 2;
  for (let i = 0; i < weapon.pellets; i++) {
    offsets.push((i - mid) * weapon.spreadAngle);
  }
  return offsets;
}

function spawnPellets(nextId, ownerId, weapon, origin, direction) {
  const dir = normalize(direction);
  return pelletYawOffsets(weapon).map((yaw) => ({
    id: nextId(),
    ownerId,
    weaponId: weapon.id,
    position: { ...origin },
    direction: yaw === 0 ? dir : rotateY(dir, yaw),
    speed: weapon.bulletSpeed,
    damage: weapon.damage,
    traveled: 0,
    maxRange: weapon.range
  }));
}
function sweepProjectile(from, to, colliders, skip) {
  let best = null;
  for (const collider of colliders) {
    if (skip?.(collider)) continue;
    const t = sweepSegmentRotatedAABB(
      from,
      to,
      collider.box,
      collider.yaw ?? 0
    );
    if (t === null) continue;
    if (!best || t < best.t) {
      best = { t, point: lerp(from, to, t), collider };
    }
  }
  return best;
}
function integrateProjectile(p, dt, colliders, skip) {
  const step = Math.min(p.speed * Math.max(0, dt), Math.max(0, p.maxRange - p.traveled));
  let to = add(p.position, scale(p.direction, step));
  let ground = false;
  if (to.y <= 0 && p.direction.y < 0) {
    const t = Math.max(0, p.position.y / (p.position.y - to.y));
    to = lerp(p.position, to, t);
    ground = true;
  }
  const hit = sweepProjectile(p.position, to, colliders, skip);
  if (hit) {
    p.traveled += Math.hypot(to.x - p.position.x, to.y - p.position.y, to.z - p.position.z) * hit.t;
    p.position = hit.point;
    return { hit, expired: true };
  }
  p.traveled += Math.hypot(to.x - p.position.x, to.y - p.position.y, to.z - p.position.z);
  p.position = to;
  return { hit: null, expired: ground || p.traveled >= p.maxRange - 1e-6 };
}

const PROP_TYPES = ["pawn-store", "bank", "stairs", "shipping-container", "sedan", "minivan", "minibus", "signpost", "tarp-crates", "roadblock", "concrete-wall", "graffiti-wall", "pallet", "trash-bag", "oil-barrel", "forklift", "fence", "fence-gate", "tire-stack", "fire-barrel", "explosive-barrel", "smoke-zone", "alarm-zone", "warning-light", "cover-panel"];
const PARTS = {
  "pawn-store": [{ center: { x: 0, y: 4, z: 0 }, size: { x: 10, y: 8, z: 7 } }],
  "bank": [{ center: { x: 0, y: 4.5, z: 0 }, size: { x: 12, y: 9, z: 8 } }],
  "stairs": Array.from({ length: 6 }, (_, i) => ({ center: { x: 0, y: (i + 1) * 0.1, z: 1.25 - i * 0.5 }, size: { x: 2.4, y: (i + 1) * 0.2, z: 0.5 } })),
  "shipping-container": [{ center: { x: 0, y: 1.3, z: 0 }, size: { x: 6, y: 2.6, z: 2.5 } }],
  "sedan": [{ center: { x: 0, y: 0.75, z: 0 }, size: { x: 1.9, y: 1.5, z: 4.4 } }],
  "minivan": [{ center: { x: 0, y: 1.05, z: 0 }, size: { x: 2, y: 2.1, z: 4.6 } }],
  "minibus": [{ center: { x: 0, y: 1.3, z: 0 }, size: { x: 2.3, y: 2.6, z: 6 } }],
  "signpost": [{ center: { x: 0, y: 1.5, z: 0 }, size: { x: 0.25, y: 3, z: 0.25 } }],
  "tarp-crates": [{ center: { x: 0, y: 0.8, z: 0 }, size: { x: 2.4, y: 1.6, z: 1.7 } }],
  "roadblock": [{ center: { x: 0, y: 0.55, z: 0 }, size: { x: 3, y: 1.1, z: 0.7 } }],
  "concrete-wall": [{ center: { x: 0, y: 1.2, z: 0 }, size: { x: 4, y: 2.4, z: 0.35 } }],
  "graffiti-wall": [{ center: { x: 0, y: 1.2, z: 0 }, size: { x: 4, y: 2.4, z: 0.35 } }],
  "pallet": [{ center: { x: 0, y: 0.1, z: 0 }, size: { x: 1.2, y: 0.2, z: 1 } }],
  "trash-bag": [{ center: { x: 0, y: 0.47, z: 0 }, size: { x: 0.78, y: 0.94, z: 0.64 } }],
  "oil-barrel": [{ center: { x: 0, y: 0.46, z: 0 }, size: { x: 0.66, y: 0.92, z: 0.66 } }],
  fence: [{ center: { x: 0, y: 1.34, z: 0 }, size: { x: 4.18, y: 2.68, z: 0.18 } }],
  "fence-gate": [{ center: { x: 0, y: 1.34, z: 0 }, size: { x: 4.18, y: 2.68, z: 0.24 } }],
  "tire-stack": [{ center: { x: 0, y: 0.6, z: 0 }, size: { x: 1.15, y: 1.2, z: 1.15 } }],
  "cover-panel": [{ center: { x: 0, y: 0.75, z: 0 }, size: { x: 2.4, y: 1.5, z: 0.55 } }],
  "fire-barrel": [{ center: { x: 0, y: 0.46, z: 0 }, size: { x: 0.66, y: 0.92, z: 0.66 } }],
  "explosive-barrel": [{ center: { x: 0, y: 0.46, z: 0 }, size: { x: 0.66, y: 0.92, z: 0.66 } }],
  "smoke-zone": [],
  "alarm-zone": [],
  "warning-light": [],
  forklift: [
    { center: { x: 0, y: 1.25, z: 0.04 }, size: { x: 1.76, y: 2.5, z: 2.55 } },
    { center: { x: 0, y: 0.15, z: -1.98 }, size: { x: 1.06, y: 0.3, z: 1.46 } }
  ]
};
const isMovementOnlyProp = (type) => type === "trash-bag" || type === "fence" || type === "fence-gate";
const isDynamicProp = (type) => ["fence-gate", "tire-stack", "explosive-barrel", "cover-panel", "smoke-zone", "alarm-zone"].includes(type);
function propBoxes(prop) {
  const c = Math.cos(prop.rotation), s = Math.sin(prop.rotation), k = prop.scale;
  return PARTS[prop.type].map(({ center, size }) => aabbFromRotatedBox({
    x: prop.position.x + k * (center.x * c + center.z * s),
    y: prop.position.y + k * center.y,
    z: prop.position.z + k * (-center.x * s + center.z * c)
  }, { x: size.x * k, y: size.y * k, z: size.z * k }, prop.rotation));
}

const PLAYER_SIZE = vec3(1, 2, 1);
const PLAYER_MAX_HP = 100;
const spawn = (x, y, z, team) => ({
  position: vec3(x, y, z),
  team
});
const SPAWN_POINTS = [
  spawn(-16, 1, -33, "blue"),
  spawn(-11, 1, -34, "blue"),
  spawn(0, 1, -34, "blue"),
  spawn(11, 1, -34, "blue"),
  spawn(16, 1, -33, "blue"),
  spawn(16, 1, 33, "red"),
  spawn(11, 1, 34, "red"),
  spawn(0, 1, 34, "red"),
  spawn(-11, 1, 34, "red"),
  spawn(-16, 1, 33, "red")
];
const facingCenterYaw = (position) => Math.atan2(position.x, position.z);
const spawnPointsFor = (team, points = SPAWN_POINTS) => points.filter((point) => point.team === team);
function pickSpawnPoint(occupied, points = SPAWN_POINTS) {
  if (points.length === 0) throw new Error("pickSpawnPoint needs at least one spawn point");
  const others = [...occupied];
  if (others.length === 0) return points[0].position;
  let best = points[0].position;
  let bestScore = -Infinity;
  for (const { position: p } of points) {
    let nearest = Infinity;
    for (const o of others) {
      const dx = p.x - o.x;
      const dz = p.z - o.z;
      nearest = Math.min(nearest, dx * dx + dz * dz);
    }
    if (nearest > bestScore) {
      bestScore = nearest;
      best = p;
    }
  }
  return best;
}

var __defProp$7 = Object.defineProperty;
var __defNormalProp$7 = (obj, key, value) => key in obj ? __defProp$7(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
var __publicField$7 = (obj, key, value) => __defNormalProp$7(obj, typeof key !== "symbol" ? key + "" : key, value);
const MAP_SEED = 20240913;
const GROUND_SIZE = 76;
const WALL_HEIGHT = 2.5;
const WALL_THICKNESS = 0.5;
const CAR_SIZE = vec3(2.4, 1.8, 5);
const STREET_LIGHT_SIZE = vec3(0.4, 6.3, 0.4);
const SHOP_SIZE = vec3(10, 4, 8);
const WAREHOUSE_SIZE = vec3(14, 5.5, 10);
const TENEMENT_SIZE = vec3(7, 7.5, 8);
const CRATE_MAX_HP = 100;
const TREE_TRUNK_SIZE = vec3(0.6, 1.5, 0.6);
const BUSH_SIZE = vec3(1.4, 1, 1.4);
const CONE_SIZE = vec3(0.5, 0.8, 0.5);
const PI = Math.PI;
function generateMap(seed = MAP_SEED) {
  const arena = new ArenaBuilder(new Rng(seed));
  layoutSpawnStreet(arena);
  layoutCoverLine(arena);
  layoutYard(arena);
  layoutMid(arena);
  layoutFlanks(arena);
  arena.prop("tire-stack", "tires-yard", 10.5, -16, 0);
  arena.prop("cover-panel", "cover-yard", -11, -13, 0.2);
  arena.prop("fire-barrel", "fire-flank", 23, -13, 0);
  arena.prop("explosive-barrel", "fuel-yard", 6.1, -13.4, 0);
  arena.prop("explosive-barrel", "fuel-mid", 6, -6, 0.3);
  arena.prop("smoke-zone", "smoke-flank", -16, -8, 0);
  arena.prop("alarm-zone", "alarm-yard", 17, -11, 0);
  arena.prop("warning-light", "beacon-yard", -17, -11, 0);
  return {
    seed,
    walls: generateWalls(),
    shop: { id: "shop", position: vec3(0, 0, 0), size: SHOP_SIZE },
    buildings: arena.buildings,
    cars: arena.cars,
    streetLights: arena.streetLights,
    crates: arena.crates,
    cones: arena.cones,
    trees: arena.trees,
    bushes: arena.bushes,
    props: arena.props,
    spawnPoints: SPAWN_POINTS.map((point) => ({
      position: { ...point.position },
      team: point.team
    }))
  };
}
const mirrored = (p) => vec3(-p.x || 0, p.y, -p.z || 0);
class ArenaBuilder {
  constructor(rng) {
    __publicField$7(this, "rng", rng);
    __publicField$7(this, "buildings", []);
    __publicField$7(this, "cars", []);
    __publicField$7(this, "streetLights", []);
    __publicField$7(this, "crates", []);
    __publicField$7(this, "cones", []);
    __publicField$7(this, "trees", []);
    __publicField$7(this, "bushes", []);
    __publicField$7(this, "props", []);
  }
  building(type, id, x, z, rotation = 0) {
    this.both(
      vec3(x, 0, z),
      (position, turn, side) => this.buildings.push({
        id: `${id}-${side}`,
        type,
        position,
        rotation: rotation + turn,
        scale: 1
      })
    );
  }
  /** Run `place` for the south-side position and again for its north-side mirror. */
  both(position, place) {
    place(position, 0, "s");
    place(mirrored(position), PI, "n");
  }
  car(x, z, rotation, tiltZ = 0) {
    this.both(
      vec3(x, 0, z),
      (position, turn) => this.cars.push({
        id: `car-${this.cars.length}`,
        position,
        rotation: rotation + turn,
        scale: 1,
        tiltZ
      })
    );
  }
  light(x, z) {
    this.both(
      vec3(x, 0, z),
      (position, turn) => this.streetLights.push({
        id: `light-${this.streetLights.length}`,
        position,
        rotation: turn,
        scale: 1
      })
    );
  }
  /** A crate of `size` resting on `level` crates of the same size. */
  crate(x, z, size, rotation, level = 0) {
    this.both(
      vec3(x, size * (level + 0.5), z),
      (position, turn) => this.crates.push({
        id: `crate-${this.crates.length}`,
        position,
        size,
        rotation: rotation + turn
      })
    );
  }
  /** Four crates in a square with one on top: hard cover you cannot see over. */
  bunker(x, z) {
    const d = 0.55;
    this.crate(x - d, z - d, 1, 0);
    this.crate(x + d, z - d, 1, PI / 9);
    this.crate(x - d, z + d, 1, -PI / 12);
    this.crate(x + d, z + d, 1, PI / 16);
    this.crate(x, z, 1, PI / 7, 1);
  }
  /**
   * Seven crates in three supported tiers: a lane landmark and the tallest
   * cover on the map. Each upper crate overlaps the two crates below it.
   */
  pyramid(x, z, size = 1) {
    const d = size * 0.55;
    this.crate(x - d, z - d, size, 0);
    this.crate(x + d, z - d, size, PI / 6);
    this.crate(x - d, z + d, size, -PI / 8);
    this.crate(x + d, z + d, size, PI / 3);
    this.crate(x - d, z, size, PI / 4, 1);
    this.crate(x + d, z, size, -PI / 4, 1);
    this.crate(x, z, size, PI / 10, 2);
  }
  /** `count` crates in a row along X with a staggered second row on top. */
  crateWall(x, z, count) {
    const spacing = 1.25;
    const start = x - (count - 1) * spacing / 2;
    for (let i = 0; i < count; i++) {
      this.crate(start + i * spacing, z, 1, i % 2 === 0 ? PI / 12 : -PI / 12);
    }
    for (let i = 0; i < count - 1; i++) {
      this.crate(start + (i + 0.5) * spacing, z, 1, i % 2 === 0 ? -PI / 14 : PI / 14, 1);
    }
  }
  /** Oversized crates stacked three high: the flank landmark. */
  tower(x, z) {
    const s = 1.2;
    const d = s / 2;
    this.crate(x - d, z - d, s, 0);
    this.crate(x + d, z - d, s, 0);
    this.crate(x - d, z + d, s, 0);
    this.crate(x + d, z + d, s, 0);
    this.crate(x - d, z, s, PI / 12, 1);
    this.crate(x + d, z, s, -PI / 12, 1);
    this.crate(x, z, s, PI / 5, 2);
  }
  cone(x, z) {
    const rotation = this.rng.next() * PI * 2;
    this.both(
      vec3(x, 0, z),
      (position, turn) => this.cones.push({
        id: `cone-${this.cones.length}`,
        position,
        scale: 1,
        rotation: rotation + turn
      })
    );
  }
  tree(x, z, scale2) {
    const rotation = this.rng.next() * PI * 2;
    this.both(
      vec3(x, 0, z),
      (position, turn) => this.trees.push({
        id: `tree-${this.trees.length}`,
        position,
        rotation: rotation + turn,
        scale: scale2
      })
    );
  }
  bush(x, z) {
    const rotation = this.rng.next() * PI * 2;
    this.both(
      vec3(x, 0, z),
      (position, turn) => this.bushes.push({
        id: `bush-${this.bushes.length}`,
        position,
        rotation: rotation + turn,
        scale: 1
      })
    );
  }
  prop(type, id, x, z, rotation = 0) {
    this.both(
      vec3(x, 0, z),
      (position, turn, side) => this.props.push({
        id: `${id}-${side}`,
        type,
        position,
        rotation: rotation + turn,
        scale: 1
      })
    );
  }
}
function layoutSpawnStreet(arena) {
  arena.light(-22, -35);
  arena.light(17, -30);
  arena.prop("trash-bag", "bag-street-0", -4, -37.2, 0.5);
  arena.prop("trash-bag", "bag-street-1", -3, -37.2, -1.1);
  arena.prop("trash-bag", "bag-street-2", 10.6, -37.2, 2.2);
  arena.tree(-31.5, -36.2, 0.9);
  arena.bush(-33.2, -35.6);
  arena.bush(-29.8, -36.5);
}
function layoutCoverLine(arena) {
  arena.car(0, -26, PI / 2);
  arena.bunker(-11, -27);
  arena.bunker(11, -27);
  arena.crateWall(-15.3, -27, 2);
  arena.crateWall(15.3, -27, 2);
}
function layoutYard(arena) {
  for (const side of ["west", "east"]) {
    const x = side === "west" ? -19 : 19;
    arena.prop("fence", `fence-${side}-0`, x, -20, PI / 2);
    arena.prop("fence", `fence-${side}-1`, x, -16, PI / 2);
    arena.prop("fence-gate", `gate-${side}`, x, -12, PI / 2);
  }
  arena.crateWall(-7, -17, 3);
  arena.crateWall(-13.5, -21, 2);
  arena.prop("forklift", "forklift-yard", 7, -20, PI / 2 + 0.3);
  arena.prop("oil-barrel", "barrel-yard-0", 4.2, -14.2, 0.2);
  arena.prop("oil-barrel", "barrel-yard-1", 5.15, -13.7, -0.4);
  arena.prop("oil-barrel", "barrel-yard-2", 14, -16, 0.7);
  arena.prop("oil-barrel", "barrel-yard-3", 14.95, -15.6, -0.1);
  arena.prop("trash-bag", "bag-yard", 12.4, -20.7, 0.9);
  arena.cone(5.2, -22.6);
  arena.cone(9.4, -21.9);
  arena.cone(8.8, -17.6);
  arena.bush(17.6, -18.1);
  arena.light(-14, -12);
}
function layoutMid(arena) {
  arena.pyramid(-11, -7);
  arena.crate(8, -8, 1.2, 0.3);
  arena.crate(9.2, -7.2, 1, -0.2);
  arena.prop("oil-barrel", "barrel-mid", 7, -6.9, 0.6);
  arena.crateWall(-2.5, -5.3, 2);
  arena.prop("oil-barrel", "barrel-dock-0", 1.4, -5, 0.3);
  arena.prop("oil-barrel", "barrel-dock-1", 2.35, -5.15, -0.7);
  arena.prop("trash-bag", "bag-dock-0", 3.4, -4.9, 0.5);
  arena.prop("trash-bag", "bag-dock-1", 4.4, -5.9, -1.3);
  arena.bush(-6, -5.3);
  arena.prop("forklift", "forklift-gate", -19, 0, PI / 2);
  arena.prop("oil-barrel", "barrel-gate-0", -19.3, -6.4, 0.1);
  arena.prop("oil-barrel", "barrel-gate-1", -18.5, -5.4, 0.8);
  arena.cone(-17.6, -9.3);
  arena.cone(-16.9, -10);
}
function layoutFlanks(arena) {
  arena.building("warehouse", "warehouse-flank", -25, -20);
  arena.building("tenement", "tenement-flank", 30, 8);
  arena.tree(-35.5, -30, 1.1);
  arena.tree(-35.5, -12, 0.9);
  arena.tree(-35.5, 6, 1);
  arena.bush(-34.3, -31.3);
  arena.bush(-36.6, -28.2);
  arena.bush(-34.6, -10.7);
  arena.bush(-36.3, 7.6);
  arena.tower(26, -9);
  arena.prop("oil-barrel", "barrel-tower-0", 28.6, -11.4, 0.4);
  arena.prop("oil-barrel", "barrel-tower-1", 29.5, -10.9, -0.2);
  arena.crateWall(22.5, -25.5, 2);
  arena.tree(35.5, -24, 1.2);
  arena.bush(34.1, -25.6);
  arena.bush(36.5, -22.2);
  arena.bush(34.8, -2.4);
  for (let i = 0; i < 4; i++) arena.cone(29 + i * 0.8, -31 + i * 0.8);
}
function generateWalls() {
  const half = GROUND_SIZE / 2;
  const t = WALL_THICKNESS;
  const h = WALL_HEIGHT;
  return [
    // North (+Z) and South (-Z)
    {
      id: "wall-north",
      box: aabbFromBaseSize(
        vec3(0, 0, half + t / 2),
        vec3(GROUND_SIZE + t, h, t)
      )
    },
    {
      id: "wall-south",
      box: aabbFromBaseSize(
        vec3(0, 0, -half - t / 2),
        vec3(GROUND_SIZE + t, h, t)
      )
    },
    // East (+X) and West (-X)
    {
      id: "wall-east",
      box: aabbFromBaseSize(
        vec3(half + t / 2, 0, 0),
        vec3(t, h, GROUND_SIZE + t * 2)
      )
    },
    {
      id: "wall-west",
      box: aabbFromBaseSize(
        vec3(-half - t / 2, 0, 0),
        vec3(t, h, GROUND_SIZE + t * 2)
      )
    }
  ];
}
const crateBox = (crate) => aabbFromCenterSize(crate.position, vec3(crate.size, crate.size, crate.size));
const carBox = (car) => aabbFromRotatedBox(
  vec3(car.position.x, car.position.y + CAR_SIZE.y / 2, car.position.z),
  scale(CAR_SIZE, car.scale),
  car.rotation
);
const streetLightBox = (base, multiplier = 1) => aabbFromBaseSize(base, scale(STREET_LIGHT_SIZE, multiplier));
const shopBox = (map) => aabbFromBaseSize(map.shop.position, map.shop.size);
const buildingSize = (type) => type === "warehouse" ? WAREHOUSE_SIZE : TENEMENT_SIZE;
const buildingBox = (building) => {
  const size = scale(buildingSize(building.type), building.scale);
  return aabbFromRotatedBox(
    vec3(
      building.position.x,
      building.position.y + size.y / 2,
      building.position.z
    ),
    size,
    building.rotation
  );
};
const treeTrunkBox = (tree) => aabbFromBaseSize(tree.position, scale(TREE_TRUNK_SIZE, tree.scale));
const bushBox = (bush) => aabbFromBaseSize(bush.position, scale(BUSH_SIZE, bush.scale));
const coneBox = (cone) => aabbFromBaseSize(cone.position, scale(CONE_SIZE, cone.scale));
function solidColliders(map) {
  const colliders = [];
  map.walls.forEach(
    (wall) => colliders.push({
      box: wall.box,
      tag: { kind: "static", id: wall.id }
    })
  );
  colliders.push({
    box: shopBox(map),
    tag: { kind: "static", id: map.shop.id }
  });
  for (const building of map.buildings) {
    colliders.push({
      box: buildingBox(building),
      tag: { kind: "static", id: building.id }
    });
  }
  for (const car of map.cars) {
    colliders.push({ box: carBox(car), tag: { kind: "static", id: car.id } });
  }
  map.streetLights.forEach(
    (light) => colliders.push({
      box: streetLightBox(light.position, light.scale),
      tag: { kind: "static", id: light.id }
    })
  );
  map.trees.forEach(
    (tree) => colliders.push({
      box: treeTrunkBox(tree),
      tag: { kind: "static", id: tree.id }
    })
  );
  for (const prop of map.props) {
    if (isMovementOnlyProp(prop.type) || isDynamicProp(prop.type)) continue;
    propBoxes(prop).forEach((box, index) => colliders.push({
      box,
      tag: { kind: "static", id: `${prop.id}:${index}` }
    }));
  }
  return colliders;
}
function movementOnlyColliders(map) {
  return [
    ...map.props.filter((prop) => isMovementOnlyProp(prop.type) && !isDynamicProp(prop.type)).flatMap((prop) => propBoxes(prop).map((box, index) => ({ id: `${prop.id}:${index}`, box }))),
    ...map.bushes.map((bush) => ({ id: bush.id, box: bushBox(bush) })),
    ...map.cones.map((cone) => ({ id: cone.id, box: coneBox(cone) }))
  ];
}

var __defProp$6 = Object.defineProperty;
var __defNormalProp$6 = (obj, key, value) => key in obj ? __defProp$6(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
var __publicField$6 = (obj, key, value) => __defNormalProp$6(obj, typeof key !== "symbol" ? key + "" : key, value);
const interactionHp = (type) => type === "explosive-barrel" ? 45 : type === "tire-stack" ? 120 : type === "cover-panel" ? 80 : 1;
function initialInteractions(props) {
  return props.filter((p) => isDynamicProp(p.type)).map((p) => ({ id: p.id, hp: interactionHp(p.type), open: 0, targetOpen: false, active: 0, cooldown: 0 }));
}
function interactionBoxes(prop, state) {
  if (state.hp <= 0)
    return [];
  const guides = prop.type === "fence-gate" ? [-2.02, 2.02].map((x) => {
    const c = Math.cos(prop.rotation), sin = Math.sin(prop.rotation), k = prop.scale;
    return aabbFromCenterSize({ x: prop.position.x + x * c * k, y: prop.position.y + 2.75 * k, z: prop.position.z - x * sin * k }, { x: 0.26 * k, y: 5.5 * k, z: 0.3 * k });
  }) : [];
  return [...guides, ...propBoxes({ ...prop, position: { ...prop.position, y: prop.position.y + (prop.type === "fence-gate" ? state.open * 3 * prop.scale : 0) } })];
}
const interactionDistance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
class InteractiveWorld {
  constructor(props) {
    __publicField$6(this, "specs");
    __publicField$6(this, "states", /* @__PURE__ */ new Map());
    this.specs = new Map(props.filter((p) => isDynamicProp(p.type)).map((p) => [p.id, p]));
    this.reset();
  }
  reset() {
    this.states.clear();
    for (const s of initialInteractions([...this.specs.values()])) this.states.set(s.id, s);
  }
  snapshot() {
    return [...this.states.values()].map((s) => ({ ...s }));
  }
  interact(id, player, players) {
    const p = this.specs.get(id), s = this.states.get(id);
    if (!p || !s || !player.position || player.status !== "alive" || s.hp <= 0 || s.cooldown > 0 || interactionDistance(p.position, player.position) > 3 * p.scale || Math.abs(player.position.y - p.position.y) > 3)
      return false;
    if (p.type === "fence-gate") {
      if (s.targetOpen && this.occupied(p, players))
        return false;
      s.targetOpen = !s.targetOpen;
      s.cooldown = 1;
      return true;
    }
    if (p.type === "smoke-zone") {
      s.active = 7;
      s.cooldown = 22;
      return true;
    }
    return false;
  }
  occupied(p, players) {
    return players.some((player) => player.status === "alive" && player.position && propBoxes(p).some((b) => aabbIntersects(b, aabbFromCenterSize(player.position, { x: 1.4, y: 2, z: 1.4 }))));
  }
  tick(dt, players, enabled = true) {
    for (const [id, s] of this.states) {
      const p = this.specs.get(id);
      s.active = Math.max(0, s.active - dt);
      s.cooldown = Math.max(0, s.cooldown - dt);
      if (p.type === "fence-gate") {
        if (!s.targetOpen && s.open > 0 && this.occupied(p, players))
          s.targetOpen = true;
        s.open = Math.max(0, Math.min(1, s.open + (s.targetOpen ? 1 : -1) * dt));
      }
      if (enabled && p.type === "alarm-zone" && s.cooldown === 0 && players.some((v) => v.status === "alive" && v.position && interactionDistance(p.position, v.position) < 3 * p.scale && Math.abs(v.position.y - p.position.y) < 3)) {
        s.active = 4;
        s.cooldown = 10;
      }
    }
  }
  /** Returns true only for the first destruction of an explosive barrel. */
  damage(id, damage) {
    const s = this.states.get(id), p = this.specs.get(id);
    if (!s || !p || !["tire-stack", "cover-panel", "explosive-barrel"].includes(p.type) || s.hp <= 0 || !Number.isFinite(damage) || damage <= 0)
      return false;
    s.hp = Math.max(0, s.hp - damage);
    if (s.hp === 0 && p.type === "explosive-barrel") {
      s.active = 8;
      return true;
    }
    return false;
  }
}

const GRENADE = {
  /** Velocity kept tangential to the surface after a bounce. */
  friction: 0.75,
  /** Seconds from throw to detonation. */
  fuse: 2.5,
  /** Collision radius. */
  radius: 0.15,
  /** Damage falls off linearly to zero at this distance. */
  blastRadius: 5,
  /** Damage at the centre of the blast. */
  maxDamage: 90,
  /** Throw speed along the aim direction, u/s. */
  throwSpeed: 14,
  /** Extra upward speed added to every throw for an arc. */
  throwLift: 4,
  /** Minimum seconds between throws per player. */
  throwCooldown: 1.5,
  /** Below this speed a bounce leaves the grenade resting. */
  restSpeed: 0.5
};
const GRENADE_KINDS = ["frag", "smoke", "flash", "gas", "molotov"];
const isGrenadeKind = (value) => typeof value === "string" && GRENADE_KINDS.includes(value);
const shattersOnImpact = (kind) => kind === "molotov";
const GRENADE_LOADOUT = {
  frag: { start: 2, pickup: 2 },
  smoke: { start: 1, pickup: 2 },
  flash: { start: 1, pickup: 2 },
  gas: { start: 0, pickup: 2 },
  molotov: { start: 0, pickup: 2 }
};
const GRENADE_EFFECTS = {
  smoke: {
    /** Cloud radius, u. */
    radius: 3.5,
    /** Seconds the cloud lingers. */
    duration: 9
  },
  gas: {
    radius: 3,
    duration: 8,
    /** Damage per second to anyone standing inside. */
    dps: 12
  },
  flash: {
    /** Blinding falls off linearly to zero at this distance. */
    radius: 9},
  molotov: {
    /** Radius of the burning pool, u. */
    radius: 2.5,
    /** Seconds the fire burns. */
    duration: 6,
    /** Damage per second to anyone standing in the fire: fast, so it clears cover. */
    dps: 25
  }
};
const CLOUD_EFFECTS = {
  smoke: { ...GRENADE_EFFECTS.smoke, dps: 0, source: "smoke" },
  gas: { ...GRENADE_EFFECTS.gas, source: "gas" },
  fire: { ...GRENADE_EFFECTS.molotov, source: "molotov" }
};
const CLOUD_HEIGHT = 2.5;
function spawnCloud(id, grenade, kind) {
  return {
    id,
    kind,
    ownerId: grenade.ownerId,
    position: { x: grenade.position.x, y: 0, z: grenade.position.z },
    remaining: CLOUD_EFFECTS[kind].duration
  };
}
function cloudContains(cloud, point) {
  const { radius } = CLOUD_EFFECTS[cloud.kind];
  const dy = point.y - cloud.position.y;
  if (dy < -0.5 || dy > CLOUD_HEIGHT) return false;
  return Math.hypot(point.x - cloud.position.x, point.z - cloud.position.z) < radius;
}
function flashIntensity(center, target) {
  const d = distance(center, target);
  const { radius } = GRENADE_EFFECTS.flash;
  if (d >= radius) return 0;
  return Math.round((1 - d / radius) * 100) / 100;
}
function spawnGrenade(id, ownerId, kind, origin, direction) {
  const dir = normalize(direction);
  return {
    id,
    kind,
    ownerId,
    position: { ...origin },
    velocity: add(scale(dir, GRENADE.throwSpeed), vec3(0, GRENADE.throwLift, 0)),
    fuse: GRENADE.fuse
  };
}
function integrateGrenade(g, dt, colliders) {
  g.fuse -= dt;
  g.velocity = add(g.velocity, vec3(0, -20 * dt, 0));
  const from = g.position;
  const to = add(from, scale(g.velocity, dt));
  let bestT = Infinity;
  let bounce = null;
  if (to.y < GRENADE.radius && from.y >= GRENADE.radius) {
    const t = (from.y - GRENADE.radius) / (from.y - to.y);
    bestT = t;
    bounce = { point: lerp(from, to, t), normal: vec3(0, 1, 0), collider: null };
  } else if (to.y < GRENADE.radius) {
    bestT = 0;
    bounce = {
      point: vec3(from.x, GRENADE.radius, from.z),
      normal: vec3(0, 1, 0),
      collider: null
    };
  }
  for (const collider of colliders) {
    const box = inflate(collider.box, GRENADE.radius);
    const t = sweepSegmentAABB(from, to, box);
    if (t === null || t >= bestT) continue;
    const point = lerp(from, to, t);
    bestT = t;
    bounce = { point, normal: faceNormal(box, point, g.velocity), collider };
  }
  if (!bounce) {
    g.position = to;
    return null;
  }
  const n = bounce.normal;
  const vn = g.velocity.x * n.x + g.velocity.y * n.y + g.velocity.z * n.z;
  const normalPart = scale(n, vn);
  const tangent = add(g.velocity, scale(normalPart, -1));
  g.velocity = add(
    scale(normalPart, -0.45),
    scale(tangent, GRENADE.friction)
  );
  if (length(g.velocity) < GRENADE.restSpeed) {
    g.velocity = vec3(0, 0, 0);
  }
  g.position = add(bounce.point, scale(n, 1e-3));
  return bounce;
}
function blastDamage(center, target) {
  const d = distance(center, target);
  if (d >= GRENADE.blastRadius) return 0;
  return Math.round(GRENADE.maxDamage * (1 - d / GRENADE.blastRadius));
}
function inflate(box, r) {
  return {
    min: vec3(box.min.x - r, box.min.y - r, box.min.z - r),
    max: vec3(box.max.x + r, box.max.y + r, box.max.z + r)
  };
}
function faceNormal(box, point, velocity) {
  const axes = ["x", "y", "z"];
  let best = vec3(0, 1, 0);
  let bestDist = Infinity;
  for (const axis of axes) {
    const dMin = Math.abs(point[axis] - box.min[axis]);
    const dMax = Math.abs(point[axis] - box.max[axis]);
    const candidates = [
      [dMin, -1],
      [dMax, 1]
    ];
    for (const [dist, sign] of candidates) {
      if (sign * velocity[axis] > 0) continue;
      if (dist < bestDist) {
        bestDist = dist;
        best = vec3(0, 0, 0);
        best[axis] = sign;
      }
    }
  }
  return best;
}

const PICKUP_REACH = 2;
const PICKUP_LIFETIME = 30;
const PICKUP_MAX_COUNT = 10;
const PICKUP_SPAWN_INTERVAL = [5, 15];
const PICKUP_HEIGHT = 0.5;
const PICKUP_FOOTPRINT = vec3(1, 1, 1);
const PICKUP_PLAYER_CLEARANCE = 10;
const CRATE_DROP_CHANCE = 0.5;
function isWithinPickupReach(playerPos, pickupPos) {
  const dx = playerPos.x - pickupPos.x;
  const dz = playerPos.z - pickupPos.z;
  return dx * dx + dz * dz <= PICKUP_REACH * PICKUP_REACH;
}
function rollPickupContents(rng, id, position) {
  const roll = rng.next();
  if (roll < 0.15) return { id, kind: "armor", position, amount: 25 };
  if (roll < 0.5) {
    return {
      id,
      kind: "health",
      position,
      amount: Math.floor(rng.range(10, 50))
    };
  }
  const weaponId = WEAPON_IDS[rng.int(WEAPON_IDS.length)];
  return {
    id,
    kind: "ammo",
    position,
    weaponId,
    amount: WEAPONS[weaponId].ammoPickup
  };
}
const CRATE_DROP_ODDS = { weapon: 0.3, throwable: 0.5, health: 0.75 };
function rollCrateDrop(rng, id, position) {
  const roll = rng.next();
  if (roll < CRATE_DROP_ODDS.weapon) {
    const weaponId2 = WEAPON_IDS[rng.int(WEAPON_IDS.length)];
    return { id, kind: "weapon", position, weaponId: weaponId2, amount: WEAPONS[weaponId2].ammoPickup };
  }
  if (roll < CRATE_DROP_ODDS.throwable) {
    const grenadeKind = GRENADE_KINDS[rng.int(GRENADE_KINDS.length)];
    return { id, kind: "throwable", position, grenadeKind, amount: GRENADE_LOADOUT[grenadeKind].pickup };
  }
  if (roll >= 0.9) return { id, kind: "armor", position, amount: 25 };
  if (roll < CRATE_DROP_ODDS.health) {
    return { id, kind: "health", position, amount: 25 };
  }
  const weaponId = WEAPON_IDS[rng.int(WEAPON_IDS.length)];
  return {
    id,
    kind: "ammo",
    position,
    weaponId,
    amount: WEAPONS[weaponId].ammoPickup
  };
}
function findPickupSpawnPosition(rng, blockers, playerPositions, attempts = 30, allowed = () => true) {
  const half = GROUND_SIZE / 2 - 2;
  for (let i = 0; i < attempts; i++) {
    const candidate = vec3(rng.range(-half, half), PICKUP_HEIGHT, rng.range(-half, half));
    const tooClose = playerPositions.some((p) => {
      const dx = p.x - candidate.x;
      const dz = p.z - candidate.z;
      return dx * dx + dz * dz < PICKUP_PLAYER_CLEARANCE * PICKUP_PLAYER_CLEARANCE;
    });
    if (tooClose) continue;
    const footprint = aabbFromCenterSize(candidate, PICKUP_FOOTPRINT);
    if (blockers.some((b) => aabbIntersects(footprint, b))) continue;
    if (!allowed(candidate)) continue;
    return candidate;
  }
  return null;
}

const TEAMS = ["blue", "red"];
const MAX_TEAM_SIZE = 5;
MAX_TEAM_SIZE * TEAMS.length;
const isTeam = (value) => value === "blue" || value === "red";
const emptyTeamScores = () => ({ blue: 0, red: 0 });
function pickTeam(counts) {
  const blueOpen = counts.blue < MAX_TEAM_SIZE;
  const redOpen = counts.red < MAX_TEAM_SIZE;
  if (!blueOpen && !redOpen) return null;
  if (!redOpen) return "blue";
  if (!blueOpen) return "red";
  return counts.red < counts.blue ? "red" : "blue";
}

var __defProp$5 = Object.defineProperty;
var __defNormalProp$5 = (obj, key, value) => key in obj ? __defProp$5(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
var __publicField$5 = (obj, key, value) => __defNormalProp$5(obj, typeof key !== "symbol" ? key + "" : key, value);
const MONEY_SPAWN_INTERVAL = 60;
const MONEY_BAG_LIFETIME = 45;
const MONEY_LATE_ROUND_MS = 2 * 6e4;
const MONEY_BAG_REACH = PICKUP_REACH;
const MONEY_BAG_HEIGHT = 0.5;
const BANK_ZONE_RADIUS = 3;
const BANK_SCORE = 250;
const MONEY_BAG_VALUES = [
  { value: 250, weight: 0.5 },
  { value: 500, weight: 0.35 },
  { value: 1e3, weight: 0.15 }
];
function rollBagValue(rng, lateRound) {
  const total = MONEY_BAG_VALUES.reduce((sum, entry) => sum + entry.weight, 0);
  let roll = rng.next() * total;
  let value = MONEY_BAG_VALUES[MONEY_BAG_VALUES.length - 1].value;
  for (const entry of MONEY_BAG_VALUES) {
    roll -= entry.weight;
    if (roll < 0) {
      value = entry.value;
      break;
    }
  }
  return lateRound ? value * 2 : value;
}
const distanceXZ = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const inBankZone = (position, zone) => distanceXZ(position, zone.position) <= zone.radius;
const isWithinBagReach = (playerPosition, bagPosition) => distanceXZ(playerPosition, bagPosition) <= MONEY_BAG_REACH;
const isLateRound = (now, roundEndsAt) => roundEndsAt !== null && roundEndsAt - now <= MONEY_LATE_ROUND_MS;
const centroid = (points) => {
  const sum = points.reduce((acc, p) => vec3(acc.x + p.x, acc.y + p.y, acc.z + p.z), vec3(0, 0, 0));
  const n = Math.max(1, points.length);
  return vec3(sum.x / n, sum.y / n, sum.z / n);
};
const SPAWN_CANDIDATES = [
  { along: 0.5, across: 0 },
  { along: 0.5, across: 8 },
  { along: 0.5, across: -8 },
  { along: 0.35, across: 4 },
  { along: 0.65, across: -4 },
  { along: 0.35, across: -4 },
  { along: 0.65, across: 4 }
];
const SPAWN_BANK_CLEARANCE = 12;
const SPAWN_SPACING = 5;
function deriveMoneyRunLayout(map, nav) {
  const bankZones = {};
  for (const team of TEAMS) {
    const points = spawnPointsFor(team, map.spawnPoints).map((p) => p.position);
    const centre = centroid(points);
    const cell = nav.nearestWalkable(centre);
    const position = cell ? nav.toWorld(cell, MONEY_BAG_HEIGHT) : vec3(centre.x, MONEY_BAG_HEIGHT, centre.z);
    bankZones[team] = { team, position, radius: BANK_ZONE_RADIUS };
  }
  const blue = bankZones.blue.position;
  const red = bankZones.red.position;
  const dx = red.x - blue.x;
  const dz = red.z - blue.z;
  const length = Math.hypot(dx, dz) || 1;
  const side = vec3(-dz / length, 0, dx / length);
  const spawns = [];
  for (const { along, across } of SPAWN_CANDIDATES) {
    const guess = vec3(
      blue.x + dx * along + side.x * across,
      MONEY_BAG_HEIGHT,
      blue.z + dz * along + side.z * across
    );
    const cell = nav.nearestWalkable(guess);
    if (!cell) continue;
    const position = nav.toWorld(cell, MONEY_BAG_HEIGHT);
    if (distanceXZ(position, blue) < SPAWN_BANK_CLEARANCE) continue;
    if (distanceXZ(position, red) < SPAWN_BANK_CLEARANCE) continue;
    if (spawns.some((s) => distanceXZ(s.position, position) < SPAWN_SPACING)) continue;
    if (!nav.findPath(blue, position) || !nav.findPath(red, position)) continue;
    spawns.push({ id: `money-spawn-${spawns.length}`, position });
  }
  if (spawns.length === 0) {
    const mid = vec3(blue.x + dx / 2, MONEY_BAG_HEIGHT, blue.z + dz / 2);
    const cell = nav.nearestWalkable(mid);
    spawns.push({ id: "money-spawn-0", position: cell ? nav.toWorld(cell, MONEY_BAG_HEIGHT) : mid });
  }
  return { spawns, bankZones };
}
class MoneyRun {
  constructor(layout, rng) {
    __publicField$5(this, "layout", layout);
    __publicField$5(this, "rng", rng);
    __publicField$5(this, "bags", /* @__PURE__ */ new Map());
    /** Money banked per team this round: the mode's objective score. */
    __publicField$5(this, "banked", emptyTeamScores());
    __publicField$5(this, "nextBagId", 1);
    /** Seconds until the next spawn attempt. */
    __publicField$5(this, "spawnIn", MONEY_SPAWN_INTERVAL);
    /** Spawns each holding a bag nobody has touched yet, by spawn id. */
    __publicField$5(this, "untouched", /* @__PURE__ */ new Map());
  }
  /** A new round: no bags, nothing banked, the cadence starts over. */
  reset() {
    this.bags.clear();
    this.untouched.clear();
    this.banked.blue = 0;
    this.banked.red = 0;
    this.spawnIn = MONEY_SPAWN_INTERVAL;
  }
  /** The bag `playerId` carries, if any. */
  carriedBy(playerId) {
    for (const bag of this.bags.values()) {
      if (bag.state.kind === "carried" && bag.state.carrierId === playerId) return bag;
    }
    return void 0;
  }
  snapshot() {
    return [...this.bags.values()].map(cloneBag);
  }
  /** Advance by `dt` seconds: spawn on cadence, bank carriers in their zone, expire dropped bags. */
  tick(dt, ctx) {
    const events = [];
    if (ctx.active) {
      this.spawnIn -= dt;
      if (this.spawnIn <= 0) {
        this.spawnIn += MONEY_SPAWN_INTERVAL;
        const spawned = this.spawn(ctx.now, ctx.roundEndsAt);
        if (spawned) events.push(spawned);
      }
      for (const player of ctx.players) {
        if (!player.alive || !player.position) continue;
        const bag = this.carriedBy(player.id);
        if (!bag) continue;
        if (inBankZone(player.position, this.layout.bankZones[player.team])) {
          events.push(this.bank(bag, player));
        }
      }
    }
    for (const bag of this.bags.values()) {
      if (bag.state.kind === "loose" && bag.state.expiresAt !== null && ctx.now >= bag.state.expiresAt) {
        this.bags.delete(bag.id);
        events.push({ type: "expired", bagId: bag.id });
      }
    }
    return events;
  }
  /**
   * `player` wants bag `bagId`. Granted when the bag is loose and within
   * reach, the player is alive and carrying nothing. Either team may take
   * any loose bag.
   */
  claim(player, bagId) {
    const bag = this.bags.get(bagId);
    if (!bag || bag.state.kind !== "loose") return null;
    if (!player.alive || !player.position) return null;
    if (this.carriedBy(player.id)) return null;
    if (!isWithinBagReach(player.position, bag.state.position)) return null;
    this.forgetUntouched(bag.id);
    bag.state = { kind: "carried", carrierId: player.id };
    return { type: "taken", bagId: bag.id, playerId: player.id, value: bag.value };
  }
  /**
   * The bag `playerId` carries (if any) falls to the ground at `position`
   * and starts its lifetime. Death, leaving and the drop intent all land here.
   */
  drop(playerId, position, now, reason) {
    const bag = this.carriedBy(playerId);
    if (!bag) return null;
    const resting = vec3(position.x, MONEY_BAG_HEIGHT, position.z);
    bag.state = { kind: "loose", position: resting, expiresAt: now + MONEY_BAG_LIFETIME * 1e3 };
    return { type: "dropped", bagId: bag.id, playerId, position: { ...resting }, reason };
  }
  /**
   * Put a bag on a free spawn: one with no untouched bag on it. Skips the
   * beat (returns null) when every spawn is still holding its last bag.
   */
  spawn(now, roundEndsAt) {
    const free = this.layout.spawns.filter((s) => !this.untouched.has(s.id));
    if (free.length === 0) return null;
    const spawn = free[this.rng.int(free.length)];
    const bag = {
      id: `bag-${this.nextBagId++}`,
      value: rollBagValue(this.rng, isLateRound(now, roundEndsAt)),
      state: { kind: "loose", position: { ...spawn.position }, expiresAt: null }
    };
    this.bags.set(bag.id, bag);
    this.untouched.set(spawn.id, bag.id);
    return { type: "spawned", bag: cloneBag(bag) };
  }
  bank(bag, player) {
    this.bags.delete(bag.id);
    this.banked[player.team] += bag.value;
    return {
      type: "banked",
      bagId: bag.id,
      playerId: player.id,
      team: player.team,
      value: bag.value,
      banked: { ...this.banked }
    };
  }
  forgetUntouched(bagId) {
    for (const [spawnId, id] of this.untouched) {
      if (id === bagId) this.untouched.delete(spawnId);
    }
  }
}
const cloneBag = (bag) => ({
  id: bag.id,
  value: bag.value,
  state: bag.state.kind === "loose" ? { kind: "loose", position: { ...bag.state.position }, expiresAt: bag.state.expiresAt } : { kind: "carried", carrierId: bag.state.carrierId }
});

const LEVEL_SCHEMA_VERSION = 2;
const LEVEL_OBJECT_TYPES = [
  "wall",
  "shop",
  "warehouse",
  "tenement",
  "car",
  "street-light",
  "crate",
  "traffic-cone",
  "tree",
  "bush",
  ...PROP_TYPES
];
const LEVEL_OBJECT_TYPE_SET = new Set(LEVEL_OBJECT_TYPES);
const copyVec3 = (value) => ({
  x: value.x,
  y: value.y,
  z: value.z
});
function asVec3(objectTransform) {
  return copyVec3(objectTransform.position);
}
function uniformScale(objectTransform, path) {
  const { x, y, z } = objectTransform.scale;
  if (Math.abs(x - y) > 1e-4 || Math.abs(x - z) > 1e-4) {
    throw new Error(`${path}.scale must be uniform`);
  }
  return x;
}
function mapFromLevel(level) {
  const walls = [];
  let shop;
  const buildings = [];
  const cars = [];
  const streetLights = [];
  const crates = [];
  const cones = [];
  const trees = [];
  const bushes = [];
  const props = [];
  for (const object of level.objects) {
    const objectTransform = object.transform;
    const position = asVec3(objectTransform);
    switch (object.type) {
      case "tire-stack":
      case "fire-barrel":
      case "explosive-barrel":
      case "smoke-zone":
      case "alarm-zone":
      case "warning-light":
      case "cover-panel":
      case "fence":
      case "fence-gate":
      case "trash-bag":
      case "oil-barrel":
      case "pawn-store":
      case "bank":
      case "stairs":
      case "shipping-container":
      case "sedan":
      case "minivan":
      case "minibus":
      case "signpost":
      case "tarp-crates":
      case "roadblock":
      case "concrete-wall":
      case "graffiti-wall":
      case "pallet":
      case "forklift":
        props.push({
          id: object.id,
          type: object.type,
          position,
          rotation: objectTransform.rotation.y,
          scale: uniformScale(objectTransform, `objects.${object.id}.transform`)
        });
        break;
      case "wall":
        walls.push({
          id: object.id,
          box: aabbFromCenterSize(position, copyVec3(objectTransform.scale))
        });
        break;
      case "shop":
        if (shop) throw new Error("A level can contain only one shop");
        shop = {
          id: object.id,
          position,
          size: {
            x: SHOP_SIZE.x * objectTransform.scale.x,
            y: SHOP_SIZE.y * objectTransform.scale.y,
            z: SHOP_SIZE.z * objectTransform.scale.z
          }
        };
        break;
      case "warehouse":
      case "tenement":
        buildings.push({
          id: object.id,
          type: object.type,
          position,
          rotation: objectTransform.rotation.y,
          scale: uniformScale(
            objectTransform,
            `objects.${object.id}.transform`
          )
        });
        break;
      case "car":
        cars.push({
          id: object.id,
          position,
          rotation: objectTransform.rotation.y,
          scale: uniformScale(objectTransform, `objects.${object.id}.transform`),
          tiltZ: objectTransform.rotation.z
        });
        break;
      case "street-light":
        streetLights.push({
          rotation: objectTransform.rotation.y,
          id: object.id,
          position,
          scale: uniformScale(objectTransform, `objects.${object.id}.transform`)
        });
        break;
      case "crate":
        crates.push({
          id: object.id,
          position,
          size: uniformScale(objectTransform, `objects.${object.id}.transform`),
          rotation: objectTransform.rotation.y
        });
        break;
      case "traffic-cone":
        cones.push({
          id: object.id,
          position,
          scale: uniformScale(objectTransform, `objects.${object.id}.transform`),
          rotation: objectTransform.rotation.y
        });
        break;
      case "tree":
        trees.push({
          id: object.id,
          position,
          rotation: objectTransform.rotation.y,
          scale: uniformScale(objectTransform, `objects.${object.id}.transform`)
        });
        break;
      case "bush":
        bushes.push({
          id: object.id,
          position,
          rotation: objectTransform.rotation.y,
          scale: uniformScale(objectTransform, `objects.${object.id}.transform`)
        });
        break;
      default: {
        const unhandled = object.type;
        throw new Error(`Unhandled level object type: ${String(unhandled)}`);
      }
    }
  }
  if (!shop) throw new Error("A level must contain one shop");
  const map = {
    seed: level.seed,
    walls,
    shop,
    buildings,
    cars,
    streetLights,
    crates,
    cones,
    trees,
    bushes,
    props,
    spawnPoints: level.spawnPoints.map((spawn) => ({
      position: copyVec3(spawn.position),
      team: spawn.team
    }))
  };
  if (level.moneyRun) map.moneyRun = moneyRunFromLevel(level.moneyRun);
  return map;
}
function moneyRunFromLevel(authored) {
  const bankZones = {};
  for (const zone of authored.bankZones) {
    bankZones[zone.team] = {
      team: zone.team,
      position: copyVec3(zone.position),
      radius: zone.radius ?? BANK_ZONE_RADIUS
    };
  }
  return {
    spawns: authored.spawns.map((spawn) => ({ id: spawn.id, position: copyVec3(spawn.position) })),
    bankZones
  };
}
function isRecord(value) {
  return typeof value === "object" && value !== null;
}
function isFiniteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}
function validateVec3(value, path, diagnostics) {
  if (!isRecord(value) || !isFiniteNumber(value.x) || !isFiniteNumber(value.y) || !isFiniteNumber(value.z)) {
    diagnostics.push({
      path,
      message: "Expected a vector with finite x, y, and z values",
      severity: "error"
    });
    return false;
  }
  return true;
}
function validateLevel(value) {
  const diagnostics = [];
  if (!isRecord(value)) {
    return [{ path: "", message: "Expected a level object", severity: "error" }];
  }
  if (value.schemaVersion !== LEVEL_SCHEMA_VERSION) {
    diagnostics.push({
      path: "schemaVersion",
      message: `Expected schema version ${LEVEL_SCHEMA_VERSION}`,
      severity: "error"
    });
  }
  if (typeof value.id !== "string" || value.id.trim() === "") {
    diagnostics.push({
      path: "id",
      message: "Level ID must be a non-empty string",
      severity: "error"
    });
  }
  if (typeof value.name !== "string" || value.name.trim() === "") {
    diagnostics.push({
      path: "name",
      message: "Level name must be a non-empty string",
      severity: "error"
    });
  }
  if (!isFiniteNumber(value.seed)) {
    diagnostics.push({
      path: "seed",
      message: "Seed must be a finite number",
      severity: "error"
    });
  }
  if (!isFiniteNumber(value.groundSize) || value.groundSize <= 0) {
    diagnostics.push({
      path: "groundSize",
      message: "Ground size must be a positive number",
      severity: "error"
    });
  }
  const objects = Array.isArray(value.objects) ? value.objects : [];
  if (!Array.isArray(value.objects)) {
    diagnostics.push({
      path: "objects",
      message: "Objects must be an array",
      severity: "error"
    });
  }
  const ids = /* @__PURE__ */ new Set();
  let shopCount = 0;
  let wallCount = 0;
  objects.forEach((object, index) => {
    const path = `objects[${index}]`;
    if (!isRecord(object)) {
      diagnostics.push({ path, message: "Expected an object record", severity: "error" });
      return;
    }
    const id = object.id;
    if (typeof id !== "string" || id.trim() === "") {
      diagnostics.push({ path: `${path}.id`, message: "Object ID must be non-empty", severity: "error" });
    } else if (ids.has(id)) {
      diagnostics.push({ path: `${path}.id`, message: `Duplicate object ID "${id}"`, severity: "error" });
    } else {
      ids.add(id);
    }
    const type = object.type;
    if (typeof type !== "string" || !LEVEL_OBJECT_TYPE_SET.has(type)) {
      diagnostics.push({ path: `${path}.type`, message: "Unsupported object type", severity: "error" });
      return;
    }
    if (type === "shop") shopCount += 1;
    if (type === "wall") wallCount += 1;
    const objectTransform = object.transform;
    if (!isRecord(objectTransform) || !validateVec3(objectTransform.position, `${path}.transform.position`, diagnostics) || !validateVec3(objectTransform.rotation, `${path}.transform.rotation`, diagnostics) || !validateVec3(objectTransform.scale, `${path}.transform.scale`, diagnostics)) {
      return;
    }
    if ((type === "trash-bag" || type === "oil-barrel" || type === "forklift" || type === "fence" || type === "fence-gate" || type === "tire-stack" || type === "fire-barrel" || type === "explosive-barrel" || type === "smoke-zone" || type === "alarm-zone" || type === "warning-light" || type === "cover-panel") && (Math.abs(objectTransform.rotation.x) > 1e-4 || Math.abs(objectTransform.rotation.z) > 1e-4)) {
      diagnostics.push({
        path: `${path}.transform.rotation`,
        message: `${type} supports rotation around the Y axis only`,
        severity: "error"
      });
    }
    if ((type === "warehouse" || type === "tenement") && (Math.abs(objectTransform.rotation.x) > 1e-4 || Math.abs(objectTransform.rotation.z) > 1e-4)) {
      diagnostics.push({
        path: `${path}.transform.rotation`,
        message: `${type} supports rotation around the Y axis only`,
        severity: "error"
      });
    }
    const position = objectTransform.position;
    const scale = objectTransform.scale;
    if (scale.x <= 0 || scale.y <= 0 || scale.z <= 0) {
      diagnostics.push({
        path: `${path}.transform.scale`,
        message: "Scale values must be positive",
        severity: "error"
      });
    }
    if (isFiniteNumber(value.groundSize) && (Math.abs(position.x) > value.groundSize || Math.abs(position.z) > value.groundSize)) {
      diagnostics.push({
        path: `${path}.transform.position`,
        message: "Object is outside the playable world bounds",
        severity: "error"
      });
    }
    if (type === "car" || type === "warehouse" || type === "tenement" || type === "street-light" || type === "crate" || type === "traffic-cone" || type === "tree" || type === "bush" || type === "trash-bag" || type === "oil-barrel" || type === "forklift" || type === "fence" || type === "fence-gate" || type === "tire-stack" || type === "fire-barrel" || type === "explosive-barrel" || type === "smoke-zone" || type === "alarm-zone" || type === "warning-light" || type === "cover-panel") {
      if (Math.abs(scale.x - scale.y) > 1e-4 || Math.abs(scale.x - scale.z) > 1e-4) {
        diagnostics.push({
          path: `${path}.transform.scale`,
          message: `${type} scale must be uniform`,
          severity: "error"
        });
      }
    }
  });
  if (wallCount < 4) {
    diagnostics.push({
      path: "objects",
      message: "A playable level needs at least four boundary walls",
      severity: "error"
    });
  }
  if (shopCount !== 1) {
    diagnostics.push({
      path: "objects",
      message: "A playable level needs exactly one shop",
      severity: "error"
    });
  }
  const spawns = Array.isArray(value.spawnPoints) ? value.spawnPoints : [];
  if (!Array.isArray(value.spawnPoints)) {
    diagnostics.push({
      path: "spawnPoints",
      message: "Spawn points must be an array",
      severity: "error"
    });
  }
  if (spawns.length === 0) {
    diagnostics.push({
      path: "spawnPoints",
      message: "A playable level needs at least one spawn point",
      severity: "error"
    });
  }
  const spawnIds = /* @__PURE__ */ new Set();
  const spawnsPerTeam = { blue: 0, red: 0 };
  spawns.forEach((spawn, index) => {
    const path = `spawnPoints[${index}]`;
    if (!isRecord(spawn)) {
      diagnostics.push({ path, message: "Expected a spawn point record", severity: "error" });
      return;
    }
    if (typeof spawn.id !== "string" || spawn.id.trim() === "") {
      diagnostics.push({ path: `${path}.id`, message: "Spawn ID must be non-empty", severity: "error" });
    } else if (spawnIds.has(spawn.id)) {
      diagnostics.push({ path: `${path}.id`, message: `Duplicate spawn ID "${spawn.id}"`, severity: "error" });
    } else {
      spawnIds.add(spawn.id);
    }
    if (!isTeam(spawn.team)) {
      diagnostics.push({
        path: `${path}.team`,
        message: `Spawn team must be one of ${TEAMS.map((team) => `"${team}"`).join(", ")}`,
        severity: "error"
      });
    } else {
      spawnsPerTeam[spawn.team] += 1;
    }
    if (!validateVec3(spawn.position, `${path}.position`, diagnostics)) return;
    if (isFiniteNumber(value.groundSize) && (Math.abs(spawn.position.x) > value.groundSize / 2 || Math.abs(spawn.position.z) > value.groundSize / 2)) {
      diagnostics.push({
        path: `${path}.position`,
        message: "Spawn point is outside the playable ground",
        severity: "error"
      });
    }
  });
  if (spawns.length > 0) {
    for (const team of TEAMS) {
      const count = spawnsPerTeam[team];
      if (count === 0) {
        diagnostics.push({
          path: "spawnPoints",
          message: `A playable level needs at least one ${team} spawn point`,
          severity: "error"
        });
      } else if (count !== MAX_TEAM_SIZE) {
        diagnostics.push({
          path: "spawnPoints",
          message: `Expected ${MAX_TEAM_SIZE} ${team} spawn points (one per player), found ${count}`,
          severity: "warning"
        });
      }
    }
  }
  if (value.moneyRun !== void 0) validateMoneyRun(value.moneyRun, value.groundSize, diagnostics);
  if (diagnostics.some((diagnostic) => diagnostic.severity === "error")) return diagnostics;
  try {
    const level = value;
    const map = mapFromLevel(level);
    const colliders = [...solidColliders(map), ...movementOnlyColliders(map), ...initialInteractions(map.props).flatMap((s) => interactionBoxes(map.props.find((p) => p.id === s.id), s).map((box) => ({ box })))];
    for (const spawn of level.spawnPoints) {
      const playerBox = aabbFromCenterSize(spawn.position, PLAYER_SIZE);
      if (colliders.some((collider) => aabbIntersects(playerBox, collider.box))) {
        diagnostics.push({
          path: `spawnPoints.${spawn.id}`,
          message: "Spawn point overlaps gameplay collision",
          severity: "error"
        });
      }
    }
  } catch (error) {
    diagnostics.push({
      path: "",
      message: error instanceof Error ? error.message : "Level could not be compiled",
      severity: "error"
    });
  }
  return diagnostics;
}
function validateMoneyRun(value, groundSize, diagnostics) {
  if (!isRecord(value)) {
    diagnostics.push({ path: "moneyRun", message: "Expected a Money Run record", severity: "error" });
    return;
  }
  const onGround = (position) => !isFiniteNumber(groundSize) || Math.abs(position.x) <= groundSize / 2 && Math.abs(position.z) <= groundSize / 2;
  const spawns = Array.isArray(value.spawns) ? value.spawns : [];
  if (!Array.isArray(value.spawns) || spawns.length === 0) {
    diagnostics.push({
      path: "moneyRun.spawns",
      message: "Money Run needs at least one money spawn",
      severity: "error"
    });
  }
  const spawnIds = /* @__PURE__ */ new Set();
  spawns.forEach((spawn, index) => {
    const path = `moneyRun.spawns[${index}]`;
    if (!isRecord(spawn)) {
      diagnostics.push({ path, message: "Expected a money spawn record", severity: "error" });
      return;
    }
    if (typeof spawn.id !== "string" || spawn.id.trim() === "") {
      diagnostics.push({ path: `${path}.id`, message: "Money spawn ID must be non-empty", severity: "error" });
    } else if (spawnIds.has(spawn.id)) {
      diagnostics.push({ path: `${path}.id`, message: `Duplicate money spawn ID "${spawn.id}"`, severity: "error" });
    } else {
      spawnIds.add(spawn.id);
    }
    if (validateVec3(spawn.position, `${path}.position`, diagnostics) && !onGround(spawn.position)) {
      diagnostics.push({ path: `${path}.position`, message: "Money spawn is outside the playable ground", severity: "error" });
    }
  });
  const zones = Array.isArray(value.bankZones) ? value.bankZones : [];
  if (!Array.isArray(value.bankZones)) {
    diagnostics.push({ path: "moneyRun.bankZones", message: "Bank zones must be an array", severity: "error" });
  }
  const zonesPerTeam = { blue: 0, red: 0 };
  zones.forEach((zone, index) => {
    const path = `moneyRun.bankZones[${index}]`;
    if (!isRecord(zone)) {
      diagnostics.push({ path, message: "Expected a bank zone record", severity: "error" });
      return;
    }
    if (!isTeam(zone.team)) {
      diagnostics.push({
        path: `${path}.team`,
        message: `Bank zone team must be one of ${TEAMS.map((team) => `"${team}"`).join(", ")}`,
        severity: "error"
      });
    } else {
      zonesPerTeam[zone.team] += 1;
    }
    if (zone.radius !== void 0 && (!isFiniteNumber(zone.radius) || zone.radius <= 0)) {
      diagnostics.push({ path: `${path}.radius`, message: "Bank zone radius must be positive", severity: "error" });
    }
    if (validateVec3(zone.position, `${path}.position`, diagnostics) && !onGround(zone.position)) {
      diagnostics.push({ path: `${path}.position`, message: "Bank zone is outside the playable ground", severity: "error" });
    }
  });
  for (const team of TEAMS) {
    if (zonesPerTeam[team] !== 1) {
      diagnostics.push({
        path: "moneyRun.bankZones",
        message: `Money Run needs exactly one ${team} bank zone, found ${zonesPerTeam[team]}`,
        severity: "error"
      });
    }
  }
}
function parseLevelDocument(input) {
  const diagnostics = validateLevel(input);
  const errors = diagnostics.filter((diagnostic) => diagnostic.severity === "error");
  if (errors.length > 0) {
    throw new Error(errors.map((diagnostic) => `${diagnostic.path}: ${diagnostic.message}`).join("\n"));
  }
  return input;
}

const DEATHMATCH_RULES = {
  mode: "deathmatch",
  scoreLimit: 30,
  roundMs: 8 * 6e4,
  roundEndMs: 8e3,
  countdownMs: 5e3
};
const MONEY_RUN_RULES = {
  mode: "money-run",
  scoreLimit: null,
  roundMs: 8 * 6e4,
  roundEndMs: 8e3,
  countdownMs: 5e3
};
const DEFAULT_MATCH_RULES = DEATHMATCH_RULES;
function matchRulesFor(mode) {
  switch (mode) {
    case "deathmatch":
      return DEATHMATCH_RULES;
    case "money-run":
      return MONEY_RUN_RULES;
    default: {
      const unhandled = mode;
      throw new Error(`Unhandled match mode: ${String(unhandled)}`);
    }
  }
}
const initialMatchState = () => ({
  phase: "warmup",
  phaseEndsAt: null,
  result: null
});
const canPlayRound = (counts) => counts.blue > 0 && counts.red > 0;
function roundWinner(objectiveScores, teamScores = objectiveScores) {
  const lead = leader(objectiveScores) ?? leader(teamScores);
  return lead ?? "draw";
}
const leader = (scores) => {
  if (scores.blue === scores.red) return null;
  return scores.blue > scores.red ? "blue" : "red";
};
const movementAllowed = (phase) => phase === "warmup" || phase === "active";
const combatAllowed = (phase) => phase === "warmup" || phase === "active";
function stepMatch(state, input, rules = DEFAULT_MATCH_RULES) {
  const { now, teamCounts, teamScores, objectiveScores } = input;
  const playable = canPlayRound(teamCounts);
  const expired = state.phaseEndsAt !== null && now >= state.phaseEndsAt;
  const go = (to, phaseEndsAt, reset, result = null) => ({
    state: { phase: to, phaseEndsAt, result },
    transition: { from: state.phase, to, reset }
  });
  const stay = { state, transition: null };
  switch (state.phase) {
    case "warmup":
      return playable ? go("countdown", now + rules.countdownMs, true) : stay;
    case "countdown":
      if (!playable) return go("warmup", null, false);
      return expired ? go("active", now + rules.roundMs, false) : stay;
    case "active": {
      const limitReached = rules.scoreLimit !== null && Math.max(objectiveScores.blue, objectiveScores.red) >= rules.scoreLimit;
      if (!limitReached && !expired) return stay;
      return go("round-end", now + rules.roundEndMs, false, {
        winner: roundWinner(objectiveScores, teamScores),
        teamScores: { ...teamScores },
        objectiveScores: { ...objectiveScores }
      });
    }
    case "round-end":
      if (!expired) return stay;
      return playable ? go("countdown", now + rules.countdownMs, true) : go("warmup", null, true);
    default: {
      const unhandled = state.phase;
      throw new Error(`Unhandled match phase: ${String(unhandled)}`);
    }
  }
}

const CROUCH_HITBOX_HEIGHT = 1.25;
const CROUCH_CENTER_HEIGHT = 0.5;
const playerHitbox = (position, yaw, crouched = false) => ({
  box: crouched ? aabbFromCenterSize(
    {
      x: position.x,
      y: position.y - CROUCH_CENTER_HEIGHT + CROUCH_HITBOX_HEIGHT / 2,
      z: position.z
    },
    { x: PLAYER_SIZE.x, y: CROUCH_HITBOX_HEIGHT, z: PLAYER_SIZE.z }
  ) : aabbFromCenterSize(position, PLAYER_SIZE),
  yaw
});
const playerCollider = (position, yaw, tag, crouched = false) => ({ ...playerHitbox(position, yaw, crouched), tag });

var __defProp$4 = Object.defineProperty;
var __defNormalProp$4 = (obj, key, value) => key in obj ? __defProp$4(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
var __publicField$4 = (obj, key, value) => __defNormalProp$4(obj, typeof key !== "symbol" ? key + "" : key, value);
const NAV_CELL_SIZE = 0.5;
const BODY_MIN_Y = 0.05;
const BODY_MAX_Y = PLAYER_SIZE.y - 0.05;
const NEAREST_SEARCH_CELLS = 8;
class NavGrid {
  constructor(minX, minZ, maxX, maxZ, cellSize = NAV_CELL_SIZE) {
    __publicField$4(this, "width");
    __publicField$4(this, "depth");
    __publicField$4(this, "cellSize");
    __publicField$4(this, "originX");
    __publicField$4(this, "originZ");
    /** 1 where static geometry blocks. */
    __publicField$4(this, "staticBlocked");
    /** How many dynamic boxes cover each cell. */
    __publicField$4(this, "dynamicCount");
    /** Which cells each dynamic id currently marks, to unmark on change. */
    __publicField$4(this, "dynamicCells", /* @__PURE__ */ new Map());
    this.cellSize = cellSize;
    this.originX = minX;
    this.originZ = minZ;
    this.width = Math.max(1, Math.ceil((maxX - minX) / cellSize));
    this.depth = Math.max(1, Math.ceil((maxZ - minZ) / cellSize));
    this.staticBlocked = new Uint8Array(this.width * this.depth);
    this.dynamicCount = new Uint16Array(this.width * this.depth);
  }
  /**
   * The grid for a map: static geometry and movement-only obstacles baked
   * in, every crate and interactive prop marked as dynamic entries keyed by
   * their ids so the owner can re-mark them as the room reports changes.
   */
  static forMap(map) {
    const half = GROUND_SIZE / 2;
    let minX = -half;
    let minZ = -half;
    let maxX = half;
    let maxZ = half;
    if (map.walls.length > 0) {
      minX = Math.min(...map.walls.map((w) => w.box.min.x));
      minZ = Math.min(...map.walls.map((w) => w.box.min.z));
      maxX = Math.max(...map.walls.map((w) => w.box.max.x));
      maxZ = Math.max(...map.walls.map((w) => w.box.max.z));
    }
    const grid = new NavGrid(minX, minZ, maxX, maxZ);
    for (const collider of solidColliders(map)) grid.markStatic(collider.box);
    for (const obstacle of movementOnlyColliders(map)) grid.markStatic(obstacle.box);
    for (const crate of map.crates) grid.setDynamic(crate.id, [crateBox(crate)]);
    const props = new Map(map.props.map((p) => [p.id, p]));
    for (const state of initialInteractions(map.props)) {
      const prop = props.get(state.id);
      if (prop) grid.setDynamic(state.id, interactionBoxes(prop, state));
    }
    return grid;
  }
  // ---- Marking -----------------------------------------------------------
  markStatic(box) {
    this.forEachCoveredCell(box, (index) => {
      this.staticBlocked[index] = 1;
    });
  }
  /**
   * Replace the boxes marked under `id`. An empty list unmarks it (a
   * destroyed crate, a lifted gate).
   */
  setDynamic(id, boxes) {
    this.clearDynamic(id);
    const cells = [];
    for (const box of boxes) {
      this.forEachCoveredCell(box, (index) => {
        this.dynamicCount[index] += 1;
        cells.push(index);
      });
    }
    if (cells.length > 0) this.dynamicCells.set(id, cells);
  }
  clearDynamic(id) {
    const cells = this.dynamicCells.get(id);
    if (!cells) return;
    for (const index of cells) this.dynamicCount[index] -= 1;
    this.dynamicCells.delete(id);
  }
  forEachCoveredCell(box, visit) {
    if (box.max.y <= BODY_MIN_Y || box.min.y >= BODY_MAX_Y) return;
    const inflate = PLAYER_SIZE.x / 2 + 1e-3;
    const minX = box.min.x - inflate;
    const maxX = box.max.x + inflate;
    const minZ = box.min.z - inflate;
    const maxZ = box.max.z + inflate;
    const cx0 = Math.max(0, Math.floor((minX - this.originX) / this.cellSize));
    const cx1 = Math.min(this.width - 1, Math.floor((maxX - this.originX) / this.cellSize));
    const cz0 = Math.max(0, Math.floor((minZ - this.originZ) / this.cellSize));
    const cz1 = Math.min(this.depth - 1, Math.floor((maxZ - this.originZ) / this.cellSize));
    for (let cz = cz0; cz <= cz1; cz++) {
      const cellMinZ = this.originZ + cz * this.cellSize;
      if (cellMinZ >= maxZ || cellMinZ + this.cellSize <= minZ) continue;
      for (let cx = cx0; cx <= cx1; cx++) {
        const cellMinX = this.originX + cx * this.cellSize;
        if (cellMinX >= maxX || cellMinX + this.cellSize <= minX) continue;
        visit(cz * this.width + cx);
      }
    }
  }
  // ---- Queries -----------------------------------------------------------
  inBounds(cx, cz) {
    return cx >= 0 && cz >= 0 && cx < this.width && cz < this.depth;
  }
  isBlocked(cx, cz) {
    if (!this.inBounds(cx, cz)) return true;
    const index = cz * this.width + cx;
    return this.staticBlocked[index] === 1 || this.dynamicCount[index] > 0;
  }
  toCell(position) {
    return {
      cx: Math.floor((position.x - this.originX) / this.cellSize),
      cz: Math.floor((position.z - this.originZ) / this.cellSize)
    };
  }
  /** Centre of a cell at foot level (y = 0). */
  toWorld(cell, y = 0) {
    return vec3(
      this.originX + (cell.cx + 0.5) * this.cellSize,
      y,
      this.originZ + (cell.cz + 0.5) * this.cellSize
    );
  }
  isWalkable(position) {
    const { cx, cz } = this.toCell(position);
    return !this.isBlocked(cx, cz);
  }
  /** The closest unblocked cell to `position`, searching outward in rings. Null if none nearby. */
  nearestWalkable(position) {
    const start = this.toCell(position);
    if (!this.isBlocked(start.cx, start.cz)) return start;
    for (let r = 1; r <= NEAREST_SEARCH_CELLS; r++) {
      let best = null;
      let bestDistance = Infinity;
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
          const cx = start.cx + dx;
          const cz = start.cz + dz;
          if (this.isBlocked(cx, cz)) continue;
          const centre = this.toWorld({ cx, cz });
          const distance = Math.hypot(centre.x - position.x, centre.z - position.z);
          if (distance < bestDistance) {
            bestDistance = distance;
            best = { cx, cz };
          }
        }
      }
      if (best) return best;
    }
    return null;
  }
  /**
   * Whether a player can walk straight from `a` to `b`: every cell the
   * segment passes through is free.
   */
  hasLineOfWalk(a, b) {
    const distance = Math.hypot(b.x - a.x, b.z - a.z);
    const steps = Math.max(1, Math.ceil(distance / (this.cellSize / 2)));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const { cx, cz } = this.toCell(vec3(a.x + (b.x - a.x) * t, 0, a.z + (b.z - a.z) * t));
      if (this.isBlocked(cx, cz)) return false;
    }
    return true;
  }
  /** A uniformly random walkable point, or null if the grid is fully blocked. */
  randomWalkable(rng) {
    for (let attempt = 0; attempt < 200; attempt++) {
      const cx = rng.int(this.width);
      const cz = rng.int(this.depth);
      if (!this.isBlocked(cx, cz)) return this.toWorld({ cx, cz });
    }
    return null;
  }
  /** A random walkable point within `radius` metres of `centre`, or null after a few misses. */
  randomWalkableNear(centre, radius, rng) {
    for (let attempt = 0; attempt < 24; attempt++) {
      const angle = rng.next() * Math.PI * 2;
      const r = Math.sqrt(rng.next()) * radius;
      const point = vec3(centre.x + Math.cos(angle) * r, 0, centre.z + Math.sin(angle) * r);
      const cell = this.toCell(point);
      if (!this.isBlocked(cell.cx, cell.cz)) return this.toWorld(cell);
    }
    return null;
  }
  // ---- Pathfinding -------------------------------------------------------
  /**
   * A* from `from` to `to` over cell centres, 8-connected (no cutting a
   * blocked corner), then string-pulled so the result is the short list of
   * waypoints a bot steers through. The first waypoint is the first turn,
   * not `from`; the last is `to` snapped to its nearest walkable cell. Null
   * when no route exists.
   */
  findPath(from, to) {
    const start = this.nearestWalkable(from);
    const goal = this.nearestWalkable(to);
    if (!start || !goal) return null;
    if (start.cx === goal.cx && start.cz === goal.cz) return [this.toWorld(goal, from.y)];
    const size = this.width * this.depth;
    const startIndex = start.cz * this.width + start.cx;
    const goalIndex = goal.cz * this.width + goal.cx;
    const gScore = new Float32Array(size).fill(Infinity);
    const cameFrom = new Int32Array(size).fill(-1);
    const closed = new Uint8Array(size);
    const open = new MinHeap();
    gScore[startIndex] = 0;
    open.push(startIndex, this.heuristic(start, goal));
    while (open.size > 0) {
      const current = open.pop();
      if (current === goalIndex) break;
      if (closed[current]) continue;
      closed[current] = 1;
      const cx = current % this.width;
      const cz = (current - cx) / this.width;
      for (const [dx, dz, cost] of NEIGHBOURS) {
        const nx = cx + dx;
        const nz = cz + dz;
        if (this.isBlocked(nx, nz)) continue;
        if (dx !== 0 && dz !== 0 && (this.isBlocked(cx + dx, cz) || this.isBlocked(cx, cz + dz))) continue;
        const next = nz * this.width + nx;
        if (closed[next]) continue;
        const tentative = gScore[current] + cost;
        if (tentative >= gScore[next]) continue;
        gScore[next] = tentative;
        cameFrom[next] = current;
        open.push(next, tentative + this.heuristic({ cx: nx, cz: nz }, goal));
      }
    }
    if (cameFrom[goalIndex] < 0) return null;
    const cells = [];
    for (let index = goalIndex; index >= 0; index = cameFrom[index]) {
      cells.push({ cx: index % this.width, cz: Math.floor(index / this.width) });
      if (index === startIndex) break;
    }
    cells.reverse();
    return this.stringPull(cells, from.y);
  }
  heuristic(a, b) {
    const dx = Math.abs(a.cx - b.cx);
    const dz = Math.abs(a.cz - b.cz);
    return Math.max(dx, dz) + (Math.SQRT2 - 1) * Math.min(dx, dz);
  }
  /** Greedily skip every waypoint reachable in a straight walk from the previous one. */
  stringPull(cells, y) {
    const points = cells.map((cell) => this.toWorld(cell, y));
    const pulled = [];
    let anchor = 0;
    while (anchor < points.length - 1) {
      let farthest = anchor + 1;
      for (let candidate = points.length - 1; candidate > anchor + 1; candidate--) {
        if (this.hasLineOfWalk(points[anchor], points[candidate])) {
          farthest = candidate;
          break;
        }
      }
      pulled.push(points[farthest]);
      anchor = farthest;
    }
    return pulled;
  }
}
const NEIGHBOURS = [
  [1, 0, 1],
  [-1, 0, 1],
  [0, 1, 1],
  [0, -1, 1],
  [1, 1, Math.SQRT2],
  [1, -1, Math.SQRT2],
  [-1, 1, Math.SQRT2],
  [-1, -1, Math.SQRT2]
];
class MinHeap {
  constructor() {
    __publicField$4(this, "items", []);
    __publicField$4(this, "priorities", []);
  }
  get size() {
    return this.items.length;
  }
  push(item, priority) {
    this.items.push(item);
    this.priorities.push(priority);
    let i = this.items.length - 1;
    while (i > 0) {
      const parent = i - 1 >> 1;
      if (this.priorities[parent] <= this.priorities[i]) break;
      this.swap(i, parent);
      i = parent;
    }
  }
  pop() {
    const top = this.items[0];
    const lastItem = this.items.pop();
    const lastPriority = this.priorities.pop();
    if (this.items.length > 0) {
      this.items[0] = lastItem;
      this.priorities[0] = lastPriority;
      let i = 0;
      for (; ; ) {
        const left = 2 * i + 1;
        const right = left + 1;
        let smallest = i;
        if (left < this.items.length && this.priorities[left] < this.priorities[smallest]) smallest = left;
        if (right < this.items.length && this.priorities[right] < this.priorities[smallest]) smallest = right;
        if (smallest === i) break;
        this.swap(i, smallest);
        i = smallest;
      }
    }
    return top;
  }
  swap(a, b) {
    [this.items[a], this.items[b]] = [this.items[b], this.items[a]];
    [this.priorities[a], this.priorities[b]] = [this.priorities[b], this.priorities[a]];
  }
}

var __defProp$3 = Object.defineProperty;
var __defNormalProp$3 = (obj, key, value) => key in obj ? __defProp$3(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
var __publicField$3 = (obj, key, value) => __defNormalProp$3(obj, typeof key !== "symbol" ? key + "" : key, value);
class WorkingCombatState {
  constructor(world) {
    __publicField$3(this, "world", world);
    __publicField$3(this, "players");
    __publicField$3(this, "crates");
    __publicField$3(this, "interactions");
    __publicField$3(this, "operations", []);
    this.players = new Map(
      world.players.map((player) => [
        player.id,
        { ...player, position: player.position ? { ...player.position } : void 0 }
      ])
    );
    this.crates = new Map(
      world.crates.map((crate) => [crate.id, { ...crate, hp: crate.hp }])
    );
    this.interactions = new Map(
      world.interactions.map((interaction) => [
        interaction.id,
        {
          ...interaction,
          state: { ...interaction.state }
        }
      ])
    );
  }
  damagePlayer(shooterId, targetId, damage, source, position) {
    const target = this.players.get(targetId);
    if (!target || target.status !== "alive" || !target.position || damage <= 0) return;
    const absorbed = Math.min(target.armor ?? 0, damage);
    target.armor = Math.max(0, (target.armor ?? 0) - absorbed);
    target.hp = Math.max(0, target.hp - (damage - absorbed));
    this.operations.push({
      kind: "player-damaged",
      armor: target.armor,
      shooterId,
      targetId,
      damage,
      hp: target.hp,
      source,
      position: { ...position }
    });
    if (target.hp > 0) return;
    target.status = "dead";
    const killer = this.players.get(shooterId);
    const isPlayerKiller = killer !== void 0 && shooterId !== targetId;
    const killerTeam = isPlayerKiller ? killer.team : null;
    this.operations.push({
      kind: "player-killed",
      killerId: shooterId,
      victimId: targetId,
      source,
      killerTeam,
      teamKill: killerTeam !== null && killerTeam === target.team
    });
  }
  damageCrate(crateId, damage) {
    const crate = this.crates.get(crateId);
    if (!crate || crate.hp <= 0 || damage <= 0) return;
    crate.hp = Math.max(0, crate.hp - damage);
    this.operations.push({
      kind: "crate-damaged",
      crateId,
      damage,
      hp: crate.hp
    });
    if (crate.hp > 0) return;
    this.crates.delete(crateId);
    this.operations.push({
      kind: "crate-destroyed",
      crateId,
      position: { ...crate.spec.position }
    });
    this.operations.push({
      kind: "pickup-drop-request",
      position: { x: crate.spec.position.x, y: 0.5, z: crate.spec.position.z }
    });
  }
  damageInteraction(interactionId, damage, ownerId) {
    const queue = [];
    const damageOne = (targetId, amount) => {
      const interaction = this.interactions.get(targetId);
      if (!interaction || interaction.state.hp <= 0 || !["tire-stack", "cover-panel", "explosive-barrel"].includes(interaction.spec.type) || !Number.isFinite(amount) || amount <= 0) {
        return false;
      }
      const wasSolid = interaction.state.hp > 0;
      interaction.state.hp = Math.max(0, interaction.state.hp - amount);
      if (interaction.state.hp === 0 && interaction.spec.type === "explosive-barrel") {
        interaction.state.active = 8;
      }
      this.operations.push({
        kind: "interactive-damaged",
        interactionId: targetId,
        damage: amount,
        destroyed: wasSolid && interaction.state.hp === 0
      });
      return wasSolid && interaction.state.hp === 0 && interaction.spec.type === "explosive-barrel";
    };
    if (damageOne(interactionId, damage)) queue.push(interactionId);
    for (let index = 0; index < queue.length; index += 1) {
      const interaction = this.interactions.get(queue[index]);
      if (!interaction) continue;
      const center = {
        ...interaction.spec.position,
        y: interaction.spec.position.y + 0.5
      };
      this.operations.push({
        kind: "world-blast",
        id: interaction.id,
        position: center
      });
      const falloff = (position) => Math.max(
        0,
        Math.round(
          80 - 80 * Math.hypot(
            position.x - center.x,
            position.y - center.y,
            position.z - center.z
          ) / 4
        )
      );
      for (const player of this.players.values()) {
        if (!player.position) continue;
        this.damagePlayer(ownerId, player.id, falloff(player.position), "barrel", center);
      }
      for (const crate of this.crates.values()) {
        this.damageCrate(crate.id, falloff(crateCenter(crate.spec)));
      }
      for (const other of this.interactions.values()) {
        if (damageOne(other.id, falloff(interactionCenter(other.spec)))) {
          queue.push(other.id);
        }
      }
    }
  }
  plan() {
    return { operations: this.operations };
  }
}
function resolveProjectileHit(world, request) {
  const state = new WorkingCombatState(world);
  switch (request.target.kind) {
    case "player":
      state.damagePlayer(
        request.ownerId,
        request.target.id,
        request.damage,
        request.weaponId,
        request.position
      );
      break;
    case "crate":
      state.damageCrate(request.target.id, request.damage);
      break;
    case "interactive":
      state.damageInteraction(request.target.id, request.damage, request.ownerId);
      break;
    default: {
      const unhandled = request.target;
      throw new Error(`Unhandled projectile target: ${String(unhandled)}`);
    }
  }
  return state.plan();
}
function resolveRocketBlast(world, request) {
  const state = new WorkingCombatState(world);
  state.operations.push({
    kind: "world-blast",
    id: `rocket-${request.projectileId}`,
    position: { ...request.position }
  });
  const damageAt = (position) => rocketBlastDamage(
    Math.hypot(
      position.x - request.position.x,
      position.y - request.position.y,
      position.z - request.position.z
    )
  );
  for (const player of state.players.values()) {
    if (!player.position) continue;
    const damage = damageAt(player.position);
    if (damage > 0 && !sweepProjectile(request.position, player.position, world.blockers)) {
      state.damagePlayer(
        request.ownerId,
        player.id,
        damage,
        "rocket",
        request.position
      );
    }
  }
  for (const crate of state.crates.values()) {
    state.damageCrate(crate.id, damageAt(crateCenter(crate.spec)));
  }
  for (const interaction of state.interactions.values()) {
    state.damageInteraction(
      interaction.id,
      damageAt(interactionCenter(interaction.spec)),
      request.ownerId
    );
  }
  return state.plan();
}
function resolveArcHit(world, request) {
  const state = new WorkingCombatState(world);
  const first = state.players.get(request.firstTargetId);
  if (!first?.position || first.status !== "alive") return state.plan();
  const points = [{ ...request.projectilePosition }, { ...first.position }];
  const visited = /* @__PURE__ */ new Set([request.firstTargetId, request.ownerId]);
  let from = first.position;
  for (const damage of [20, 12]) {
    const candidates = [...state.players.values()].filter(
      (player) => player.status === "alive" && player.position && !visited.has(player.id)
    ).map((player) => ({
      player,
      distance: Math.hypot(
        player.position.x - from.x,
        player.position.y - from.y,
        player.position.z - from.z
      )
    })).filter((candidate) => candidate.distance <= 4).sort((a, b) => a.distance - b.distance);
    const target = candidates.find(
      ({ player }) => player.position !== void 0 && !sweepProjectile(from, player.position, world.blockers)
    )?.player;
    if (!target?.position) break;
    visited.add(target.id);
    state.damagePlayer(
      request.ownerId,
      target.id,
      damage,
      request.weaponId,
      target.position
    );
    from = target.position;
    points.push({ ...from });
  }
  state.operations.push({ kind: "world-arc", points });
  state.damagePlayer(
    request.ownerId,
    request.firstTargetId,
    request.damage,
    request.weaponId,
    first.position
  );
  return state.plan();
}
function resolveGrenadeExplosion(world, request) {
  const state = new WorkingCombatState(world);
  const hits = [];
  const flashed = [];
  if (request.kind === "frag") {
    for (const player of state.players.values()) {
      if (!player.position || player.status !== "alive") continue;
      const damage = blastDamage(request.position, player.position);
      if (damage > 0) hits.push({ targetId: player.id, damage });
    }
    for (const crate of state.crates.values()) {
      const damage = blastDamage(request.position, crateCenter(crate.spec));
      if (damage > 0) hits.push({ targetId: crate.id, damage });
    }
  } else if (request.kind === "flash") {
    for (const player of state.players.values()) {
      if (!player.position || player.status !== "alive") continue;
      const intensity = flashIntensity(request.position, player.position);
      if (intensity > 0 && !sweepProjectile(request.position, player.position, world.blockers)) {
        flashed.push({ targetId: player.id, intensity });
      }
    }
  }
  if (request.kind === "smoke" || request.kind === "gas" || request.kind === "molotov") {
    state.operations.push({
      kind: "cloud-created",
      cloudId: `cloud-${request.grenadeId}`,
      cloudKind: request.kind === "molotov" ? "fire" : request.kind,
      ownerId: request.ownerId,
      position: { ...request.position }
    });
  }
  state.operations.push({
    kind: "grenade-exploded",
    grenadeId: request.grenadeId,
    grenadeKind: request.kind,
    ownerId: request.ownerId,
    position: { ...request.position },
    hits,
    flashed
  });
  if (request.kind === "frag") {
    for (const interaction of state.interactions.values()) {
      state.damageInteraction(
        interaction.id,
        blastDamage(request.position, interactionCenter(interaction.spec)),
        request.ownerId
      );
    }
    for (const hit of hits) {
      if (state.players.has(hit.targetId)) {
        state.damagePlayer(
          request.ownerId,
          hit.targetId,
          hit.damage,
          "grenade",
          request.position
        );
      } else {
        state.damageCrate(hit.targetId, hit.damage);
      }
    }
  }
  return state.plan();
}
function planChangesGeometry(plan) {
  return plan.operations.some(
    (operation) => operation.kind === "crate-destroyed" || operation.kind === "interactive-damaged" && operation.destroyed
  );
}
function crateCenter(spec) {
  return aabbCenter(crateBox(spec));
}
function interactionCenter(spec) {
  return { ...spec.position, y: spec.position.y + 0.5 };
}

var __defProp$2 = Object.defineProperty;
var __defNormalProp$2 = (obj, key, value) => key in obj ? __defProp$2(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
var __publicField$2 = (obj, key, value) => __defNormalProp$2(obj, typeof key !== "symbol" ? key + "" : key, value);
const moneyPlayer = (player) => ({
  id: player.id,
  team: player.team,
  alive: player.status === "alive",
  position: player.position
});
const KILL_SCORE = 100;
const CAR_CONTACT_DPS = 20;
const FIRE_JITTER_MS = 50;
const CHAT_MESSAGE_MAX_LENGTH = 128;
const CHAT_RATE_LIMIT_MS = 500;
const CLOCK_OFFSET_SMOOTHING = 0.1;
const POSITION_STAMP_SLACK_MS = 1e3 / TICK_RATE;
const DEFAULT_ROOM_ID = "room";
const DEFAULT_ROOM_NAME = "Deathmatch";
class GameRoom {
  constructor(transport, options = {}) {
    __publicField$2(this, "transport", transport);
    __publicField$2(this, "id");
    __publicField$2(this, "name");
    __publicField$2(this, "pickupNavigation");
    /** Last known state of every player who has joined, keyed by player id. */
    __publicField$2(this, "players", /* @__PURE__ */ new Map());
    /** This round's per-player rows; zeroed on every round reset. */
    __publicField$2(this, "leaderBoard", {});
    /**
     * Kills per team this round. Kept apart from the per-player rows so a
     * leaver's kills stay on the board until the reset.
     */
    __publicField$2(this, "teamScores", emptyTeamScores());
    /** Where the round loop stands. Advanced once per tick by `stepMatch`. */
    __publicField$2(this, "match", initialMatchState());
    __publicField$2(this, "map");
    __publicField$2(this, "interactions");
    /** Bullets in flight. */
    __publicField$2(this, "projectiles", []);
    /** Grenades in flight or resting, keyed by grenade id. */
    __publicField$2(this, "grenades", /* @__PURE__ */ new Map());
    /** Smoke and gas clouds left by grenades, keyed by cloud id. */
    __publicField$2(this, "clouds", /* @__PURE__ */ new Map());
    /** Surviving crates keyed by crate id. */
    __publicField$2(this, "crates", /* @__PURE__ */ new Map());
    /** Pickups lying in the world keyed by pickup id. */
    __publicField$2(this, "pickups", /* @__PURE__ */ new Map());
    /** The bags and banks; only a Money Run room has one. */
    __publicField$2(this, "money");
    __publicField$2(this, "clock");
    __publicField$2(this, "rng");
    __publicField$2(this, "matchRules");
    /** Shared solid geometry; crates and players are added per query. */
    __publicField$2(this, "staticColliders");
    __publicField$2(this, "tickCount", 0);
    __publicField$2(this, "nextProjectileId", 1);
    __publicField$2(this, "nextBotId", 1);
    __publicField$2(this, "nextPickupId", 1);
    __publicField$2(this, "nextGrenadeId", 1);
    __publicField$2(this, "nextChatMessageId", 1);
    /** Seconds until the next random pickup spawn. */
    __publicField$2(this, "pickupSpawnIn");
    this.id = options.id ?? DEFAULT_ROOM_ID;
    this.name = options.name ?? DEFAULT_ROOM_NAME;
    this.clock = options.clock ?? Date.now;
    this.rng = new Rng(options.seed ?? Date.now() & 4294967295);
    this.map = options.map ?? generateMap();
    this.matchRules = options.matchRules ?? matchRulesFor(options.mode ?? "deathmatch");
    this.staticColliders = solidColliders(this.map);
    this.interactions = new InteractiveWorld(this.map.props);
    this.money = this.matchRules.mode === "money-run" ? this.createMoneyRun() : null;
    this.resetCrates();
    this.pickupSpawnIn = this.rollPickupSpawnDelay();
  }
  /** The level's authored Money Run places, or ones derived from its spawns and nav grid. */
  createMoneyRun() {
    this.pickupNavigation ?? (this.pickupNavigation = NavGrid.forMap(this.map));
    const layout = this.map.moneyRun ?? deriveMoneyRunLayout(this.map, this.pickupNavigation);
    return new MoneyRun(layout, this.rng);
  }
  /** What `GET /leaderboard` serves. */
  leaderboardResponse() {
    return {
      players: this.leaderBoard,
      teams: { ...this.teamScores },
      match: this.snapshotMatch()
    };
  }
  /** One entry of `GET /rooms`: enough for a client to pick this room. */
  summary() {
    return {
      id: this.id,
      name: this.name,
      mode: this.matchRules.mode,
      players: this.teamCounts(),
      teamSize: MAX_TEAM_SIZE,
      phase: this.match.phase
    };
  }
  /** How many joined players each team has right now. */
  teamCounts() {
    const counts = { blue: 0, red: 0 };
    for (const player of this.players.values()) counts[player.team] += 1;
    return counts;
  }
  /**
   * Snapshot the state bots may observe for the next think.
   *
   * Bots are clients in authority terms, but they do not wait for a
   * serialized snapshot over a transport. This is their read-only seam:
   * every value is copied, and bot actions still return through applyIntent.
   */
  botObservation() {
    return {
      players: new Map(
        [...this.players.values()].map((player) => [player.id, this.snapshotPlayer(player)])
      ),
      pickups: new Map(
        [...this.pickups.values()].map(({ spec }) => [
          spec.id,
          { spec: { ...spec, position: { ...spec.position } } }
        ])
      ),
      crates: new Map(
        [...this.crates.values()].map(({ spec }) => [
          spec.id,
          { spec: { ...spec, position: { ...spec.position } } }
        ])
      ),
      clouds: new Map(
        [...this.clouds.values()].map((cloud) => [
          cloud.id,
          { ...cloud, position: { ...cloud.position } }
        ])
      ),
      interactions: {
        specs: new Map(
          [...this.interactions.specs].map(([id, spec]) => [
            id,
            { ...spec, position: { ...spec.position } }
          ])
        ),
        states: new Map(
          [...this.interactions.states].map(([id, state]) => [id, { ...state }])
        )
      },
      spawnPoints: this.map.spawnPoints.map((point) => ({
        ...point,
        position: { ...point.position }
      })),
      match: { phase: this.match.phase },
      money: this.money ? { layout: this.money.layout, bags: this.money.snapshot() } : null
    };
  }
  /** A transport-level connection was established; the player has not joined yet. */
  connect(playerId) {
    this.transport.broadcast(
      GAME_EVENTS.USER.CONNECTED,
      { id: playerId, userId: playerId, message: "Welcome to the server" },
      playerId
    );
  }
  /**
   * The player is out: they quit to the lobby (`user:leave`) or the
   * connection dropped. Remove them if they had joined.
   */
  leave(playerId) {
    const leaving = this.players.get(playerId);
    if (leaving?.position) this.dropMoney(playerId, leaving.position, "leave");
    const wasPlaying = this.players.delete(playerId);
    delete this.leaderBoard[playerId];
    if (!wasPlaying) return;
    this.transport.broadcast(
      GAME_EVENTS.USER.DISCONNECTED,
      { id: playerId, userId: playerId, message: "A player left" },
      playerId
    );
  }
  /** Route a client -> server event to its handler. */
  applyIntent(playerId, event, payload) {
    switch (event) {
      case GAME_EVENTS.WORLD.INTERACT: {
        const player = this.players.get(playerId);
        const id = payload?.id;
        if (player && typeof id === "string" && combatAllowed(this.match.phase)) this.interactions.interact(id, player, [...this.players.values()]);
        break;
      }
      case GAME_EVENTS.USER.JOINED:
        this.handleJoin(playerId, payload);
        break;
      case GAME_EVENTS.USER.LEAVE:
        this.leave(playerId);
        break;
      case GAME_EVENTS.CHAT.MESSAGE:
        this.handleChatMessage(playerId, payload);
        break;
      case GAME_EVENTS.PLAYER.POSITION:
        this.handlePosition(playerId, payload);
        break;
      case GAME_EVENTS.PLAYER.RESPAWN:
        this.handleRespawn(playerId, payload);
        break;
      case GAME_EVENTS.WEAPON.SHOOT:
        this.handleShoot(playerId, payload);
        break;
      case GAME_EVENTS.WEAPON.SWITCH:
        this.handleWeaponSwitch(playerId, payload);
        break;
      case GAME_EVENTS.PICKUP.CLAIM:
        this.handlePickupClaim(playerId, payload);
        break;
      case GAME_EVENTS.GRENADE.THROW:
        this.handleGrenadeThrow(playerId, payload);
        break;
      case GAME_EVENTS.MONEY.CLAIM:
        this.handleMoneyClaim(playerId, payload);
        break;
      case GAME_EVENTS.MONEY.DROP:
        this.handleMoneyDrop(playerId);
        break;
      default: {
        const unhandled = event;
        throw new Error(`Unhandled intent: ${String(unhandled)}`);
      }
    }
  }
  /**
   * Advance the simulation by `dt` seconds and broadcast the resulting
   * world snapshot. `now` is the server clock in ms.
   */
  tick(dt, now = this.clock()) {
    this.tickCount += 1;
    this.interactions.tick(dt, [...this.players.values()], combatAllowed(this.match.phase));
    this.stepProjectiles(dt);
    this.stepGrenades(dt);
    this.stepClouds(dt);
    this.stepCarContact(dt);
    this.stepPickups(dt, now);
    this.stepMoney(dt, now);
    this.stepMatch(now);
    this.transport.broadcast(GAME_EVENTS.WORLD.SNAPSHOT, {
      tick: this.tickCount,
      serverTime: now,
      players: this.snapshotPlayers(),
      grenades: this.snapshotGrenades(),
      clouds: this.snapshotClouds(),
      interactions: this.interactions.snapshot(),
      match: this.snapshotMatch(),
      ...this.money ? { money: this.money.snapshot() } : {}
    });
  }
  // ---- money run ---------------------------------------------------------
  /** Spawn, bank and expire bags for this tick, and tell everyone what happened. */
  stepMoney(dt, now) {
    if (!this.money) return;
    const active = this.match.phase === "active";
    const events = this.money.tick(dt, {
      now,
      active,
      roundEndsAt: active ? this.match.phaseEndsAt : null,
      players: [...this.players.values()].map(moneyPlayer)
    });
    for (const event of events) this.publishMoney(event);
  }
  handleMoneyClaim(playerId, payload) {
    if (!this.money || !combatAllowed(this.match.phase)) return;
    const player = this.players.get(playerId);
    if (!player || typeof payload?.bagId !== "string") return;
    const event = this.money.claim(moneyPlayer(player), payload.bagId);
    if (event) this.publishMoney(event);
  }
  handleMoneyDrop(playerId) {
    const player = this.players.get(playerId);
    if (!player || player.status !== "alive" || !player.position) return;
    this.dropMoney(playerId, player.position, "drop");
  }
  /** Whatever `playerId` carries falls where they are. No-op outside Money Run or empty-handed. */
  dropMoney(playerId, position, reason) {
    if (!this.money) return;
    const event = this.money.drop(playerId, position, this.clock(), reason);
    if (event) this.publishMoney(event);
  }
  /** Turn a money world event into its broadcast, and score the banker. */
  publishMoney(event) {
    switch (event.type) {
      case "spawned":
        this.transport.broadcast(GAME_EVENTS.MONEY.SPAWNED, { bag: event.bag });
        break;
      case "taken":
        this.transport.broadcast(GAME_EVENTS.MONEY.TAKEN, {
          bagId: event.bagId,
          playerId: event.playerId,
          value: event.value
        });
        break;
      case "dropped":
        this.transport.broadcast(GAME_EVENTS.MONEY.DROPPED, {
          bagId: event.bagId,
          playerId: event.playerId,
          position: event.position,
          reason: event.reason
        });
        break;
      case "banked": {
        const row = this.leaderBoard[event.playerId];
        if (row) {
          row.banked += event.value;
          row.score += BANK_SCORE;
        }
        this.transport.broadcast(GAME_EVENTS.MONEY.BANKED, {
          bagId: event.bagId,
          playerId: event.playerId,
          team: event.team,
          value: event.value,
          banked: event.banked
        });
        break;
      }
      case "expired":
        this.transport.broadcast(GAME_EVENTS.MONEY.EXPIRED, { bagId: event.bagId });
        break;
      default: {
        const unhandled = event;
        throw new Error(`Unhandled money event: ${String(unhandled)}`);
      }
    }
  }
  moneyState() {
    if (!this.money) return void 0;
    return { layout: this.money.layout, bags: this.money.snapshot() };
  }
  // ---- match pacing ------------------------------------------------------
  /** Advance the round loop and carry out whatever transition it reports. */
  stepMatch(now) {
    const { state, transition } = stepMatch(
      this.match,
      {
        now,
        teamCounts: this.teamCounts(),
        teamScores: this.teamScores,
        objectiveScores: this.objectiveScores()
      },
      this.matchRules
    );
    this.match = state;
    if (!transition) return;
    if (transition.reset) this.resetWorld();
    this.transport.broadcast(GAME_EVENTS.MATCH.PHASE, this.matchPhaseEvent(transition));
  }
  matchPhaseEvent(transition) {
    const base = this.snapshotMatch();
    const result = this.match.result;
    if (transition.to !== "round-end" || !result) return base;
    return {
      ...base,
      result: { ...result, leaderboard: Object.values(this.leaderBoard) }
    };
  }
  /**
   * A new round starts: scores, players, crates, pickups, grenades and
   * bullets all go back to their initial state, then every player gets an
   * authoritative full sync to rebuild their world from.
   */
  resetWorld() {
    this.interactions.reset();
    this.teamScores.blue = 0;
    this.teamScores.red = 0;
    for (const row of Object.values(this.leaderBoard)) {
      row.kills = 0;
      row.deaths = 0;
      row.score = 0;
      row.banked = 0;
    }
    this.projectiles.length = 0;
    this.grenades.clear();
    this.clouds.clear();
    this.pickups.clear();
    this.pickupSpawnIn = this.rollPickupSpawnDelay();
    this.money?.reset();
    this.resetCrates();
    for (const player of this.players.values()) {
      this.placeAtSpawn(player);
      player.lastShotAt = -Infinity;
      player.lastThrowAt = -Infinity;
      player.pendingHazardDamage = 0;
      player.pendingCloudDamage = 0;
    }
    for (const playerId of this.players.keys()) {
      this.transport.send(playerId, GAME_EVENTS.GAME.STATE, this.gameStateFor(playerId));
    }
  }
  resetCrates() {
    this.crates.clear();
    for (const spec of this.map.crates) {
      this.crates.set(spec.id, { spec, hp: CRATE_MAX_HP });
    }
  }
  /** Stand `player` up, alive with full HP, on their team's spawn street. */
  placeAtSpawn(player) {
    const position = this.pickSpawnFor(player.team, player.id);
    player.status = "alive";
    player.pose = void 0;
    player.hp = PLAYER_MAX_HP;
    player.armor = 0;
    player.position = { ...position };
    player.rotation = facingCenterYaw(position);
    player.positionAt = this.clock();
    return position;
  }
  gameStateFor(playerId) {
    return {
      selfId: playerId,
      interactions: this.interactions.snapshot(),
      players: this.snapshotPlayers(),
      crates: this.snapshotCrates(),
      pickups: [...this.pickups.values()].map((p) => p.spec),
      match: { ...this.snapshotMatch(), result: this.match.result },
      ...this.money ? { money: this.moneyState() } : {}
    };
  }
  snapshotMatch() {
    return {
      mode: this.matchRules.mode,
      phase: this.match.phase,
      phaseEndsAt: this.match.phaseEndsAt,
      teamScores: { ...this.teamScores },
      objectiveScores: { ...this.objectiveScores() }
    };
  }
  /** What this room's rounds are decided on (see `MatchInput.objectiveScores`). */
  objectiveScores() {
    switch (this.matchRules.mode) {
      case "deathmatch":
        return this.teamScores;
      case "money-run":
        return this.money.banked;
      default: {
        const unhandled = this.matchRules.mode;
        throw new Error(`Unhandled match mode: ${String(unhandled)}`);
      }
    }
  }
  // ---- intents -----------------------------------------------------------
  handleJoin(playerId, payload) {
    this.admit(playerId, sanitizeNickname(payload.name), false, payload.timestamp);
  }
  /**
   * Seat a room-driven bot. Bots never arrive through an intent: the room
   * (or whoever owns it, such as the single player match) adds them, so the
   * `bot` flag is trustworthy. Returns the bot's player id, or null when both
   * teams are full.
   */
  addBot(name) {
    const playerId = `bot-${this.nextBotId++}`;
    return this.admit(playerId, sanitizeNickname(name), true, this.clock()) ? playerId : null;
  }
  /** Remove a bot seated with `addBot`. */
  removeBot(playerId) {
    this.leave(playerId);
  }
  /** Put `playerId` on a team and a spawn, sync them, and announce them. */
  admit(playerId, name, bot, timestamp) {
    this.players.delete(playerId);
    delete this.leaderBoard[playerId];
    const team = pickTeam(this.teamCounts());
    if (team === null) {
      this.transport.send(playerId, GAME_EVENTS.USER.JOIN_REJECTED, {
        reason: "room-full"
      });
      return false;
    }
    const position = this.pickSpawnFor(team, playerId);
    const rotation = facingCenterYaw(position);
    this.players.set(playerId, {
      id: playerId,
      userId: playerId,
      name,
      team,
      bot,
      status: "alive",
      hp: PLAYER_MAX_HP,
      armor: 0,
      position,
      rotation,
      positionAt: this.clock(),
      lastShotAt: -Infinity,
      lastThrowAt: -Infinity,
      lastChatAt: -Infinity,
      pendingHazardDamage: 0,
      pendingCloudDamage: 0,
      clockOffset: null
    });
    this.leaderBoard[playerId] = {
      id: playerId,
      userId: playerId,
      name,
      team,
      bot,
      kills: 0,
      deaths: 0,
      score: 0,
      banked: 0
    };
    this.transport.send(playerId, GAME_EVENTS.GAME.STATE, this.gameStateFor(playerId));
    this.transport.broadcast(
      GAME_EVENTS.USER.JOINED,
      {
        id: playerId,
        userId: playerId,
        timestamp,
        name,
        team,
        position: { ...position },
        rotation
      },
      playerId
    );
    return true;
  }
  /** A spawn in `team`'s zone, as far as possible from everyone else. */
  pickSpawnFor(team, playerId) {
    const others = [];
    for (const other of this.players.values()) {
      if (other.id !== playerId && other.position) others.push(other.position);
    }
    const points = spawnPointsFor(team, this.map.spawnPoints);
    return { ...pickSpawnPoint(others, points) };
  }
  handleChatMessage(playerId, payload) {
    const player = this.players.get(playerId);
    if (!player || player.status !== "alive") return;
    const text = payload.text.trim();
    if (!text || /[\u0000-\u001f\u007f]/u.test(text)) return;
    const now = this.clock();
    if (now - player.lastChatAt < CHAT_RATE_LIMIT_MS) return;
    player.lastChatAt = now;
    this.transport.broadcast(GAME_EVENTS.CHAT.MESSAGE, {
      messageId: `${playerId}-${this.nextChatMessageId++}`,
      senderId: playerId,
      senderName: player.name,
      text: Array.from(text).slice(0, CHAT_MESSAGE_MAX_LENGTH).join(""),
      serverTime: now
    });
  }
  handlePosition(playerId, payload) {
    const player = this.players.get(playerId);
    if (!player || player.status === "dead") return;
    if (this.match.phase === "countdown") return;
    const held = movementAllowed(this.match.phase) ? null : player.position;
    player.position = held ? { x: held.x, y: payload.position.y, z: held.z } : payload.position;
    player.rotation = payload.rotation;
    player.positionAt = this.stampPosition(player, payload.timestamp);
    const pose = payload.pose;
    player.pose = pose ? {
      crouched: pose.crouched === true,
      grounded: pose.grounded === true,
      reload: Number.isFinite(pose.reload) ? Math.min(1, Math.max(0, pose.reload)) : 0,
      roll: Number.isFinite(pose.roll) ? Math.min(1, Math.max(0, pose.roll ?? 0)) : 0
    } : void 0;
  }
  /**
   * Server-clock time at which a position report was sampled on the client.
   *
   * Stamping with the arrival time would bake send-timer and network jitter
   * into the spacing between keyframes, which receivers render as uneven
   * speed. Instead the client's own timestamp is mapped onto the server clock
   * through a smoothed per-player offset, so the spacing reflects when the
   * client actually sampled. The result is kept strictly increasing and
   * within one tick of arrival so a client clock jump cannot push a keyframe
   * far into the future.
   */
  stampPosition(player, clientTimestamp) {
    const arrival = this.clock();
    if (!Number.isFinite(clientTimestamp)) return Math.max(arrival, player.positionAt + 1);
    const sample = arrival - clientTimestamp;
    player.clockOffset = player.clockOffset === null ? sample : player.clockOffset + (sample - player.clockOffset) * CLOCK_OFFSET_SMOOTHING;
    const mapped = clientTimestamp + player.clockOffset;
    const upper = arrival + POSITION_STAMP_SLACK_MS;
    return Math.max(player.positionAt + 1, Math.min(mapped, upper));
  }
  handleRespawn(playerId, _payload) {
    const player = this.players.get(playerId);
    if (!player || player.status !== "dead") return;
    const position = this.placeAtSpawn(player);
    this.transport.broadcast(GAME_EVENTS.PLAYER.RESPAWN, {
      playerId,
      position,
      hp: player.hp,
      armor: player.armor ?? 0,
      rotation: player.rotation
    });
  }
  handleShoot(playerId, payload) {
    const player = this.players.get(playerId);
    if (!player || player.status !== "alive") return;
    if (!combatAllowed(this.match.phase)) return;
    if (!isWeaponId(payload.weaponType)) return;
    const origin = payload.data?.position;
    const direction = payload.data?.direction;
    if (!origin || !direction || ![origin.x, origin.y, origin.z, direction.x, direction.y, direction.z].every(Number.isFinite) || Math.hypot(direction.x, direction.y, direction.z) < 1e-6) return;
    const weapon = WEAPONS[payload.weaponType];
    const now = this.clock();
    const due = player.lastShotAt + weapon.fireRate * 1e3;
    if (now < due - FIRE_JITTER_MS) return;
    player.lastShotAt = Math.max(due, now);
    this.projectiles.push(
      ...spawnPellets(
        () => this.nextProjectileId++,
        playerId,
        weapon,
        origin,
        direction
      )
    );
    this.transport.broadcast(
      GAME_EVENTS.WEAPON.SHOOT,
      { id: playerId, userId: playerId, ...payload },
      playerId
    );
  }
  handleWeaponSwitch(playerId, payload) {
    if (!this.players.has(playerId) || !isWeaponId(payload.weaponType)) return;
    this.transport.broadcast(
      GAME_EVENTS.WEAPON.SWITCH,
      { id: playerId, userId: playerId, ...payload },
      playerId
    );
  }
  handlePickupClaim(playerId, payload) {
    const player = this.players.get(playerId);
    if (!player || player.status !== "alive" || !player.position) return;
    if (!combatAllowed(this.match.phase)) return;
    const pickup = this.pickups.get(payload.pickupId);
    if (!pickup) return;
    if (!isWithinPickupReach(player.position, pickup.spec.position)) return;
    this.pickups.delete(pickup.spec.id);
    switch (pickup.spec.kind) {
      case "armor":
        player.armor = Math.min(50, (player.armor ?? 0) + pickup.spec.amount);
        break;
      case "health":
        player.hp = Math.min(PLAYER_MAX_HP, player.hp + pickup.spec.amount);
        break;
      case "weapon":
      case "ammo":
      case "throwable":
        break;
      default: {
        const unhandled = pickup.spec;
        throw new Error(`Unhandled pickup kind: ${String(unhandled)}`);
      }
    }
    this.transport.broadcast(GAME_EVENTS.PICKUP.TAKEN, {
      pickup: pickup.spec,
      playerId,
      hp: player.hp,
      armor: player.armor ?? 0
    });
  }
  handleGrenadeThrow(playerId, payload) {
    const player = this.players.get(playerId);
    if (!player || player.status !== "alive") return;
    if (!combatAllowed(this.match.phase)) return;
    if (!payload.position || !payload.direction || !isGrenadeKind(payload.kind)) return;
    const now = this.clock();
    if (now - player.lastThrowAt < GRENADE.throwCooldown * 1e3) return;
    player.lastThrowAt = now;
    const id = `grenade-${this.nextGrenadeId++}`;
    this.grenades.set(
      id,
      spawnGrenade(id, playerId, payload.kind, payload.position, payload.direction)
    );
    this.transport.broadcast(
      GAME_EVENTS.GRENADE.THROW,
      { id: playerId, userId: playerId, ...payload },
      playerId
    );
  }
  // ---- simulation --------------------------------------------------------
  stepGrenades(dt) {
    if (this.grenades.size === 0) return;
    const colliders = [...this.staticColliders, ...this.crateColliders(), ...this.interactionColliders()];
    for (const grenade of this.grenades.values()) {
      const bounce = integrateGrenade(grenade, dt, colliders);
      const shattered = bounce !== null && shattersOnImpact(grenade.kind);
      if (grenade.fuse <= 0 || shattered) this.explodeGrenade(grenade);
    }
  }
  /**
   * The fuse ran out (or the bottle broke): resolve what this kind of grenade
   * does and tell everyone.
   */
  explodeGrenade(grenade) {
    this.grenades.delete(grenade.id);
    this.applyCombatPlan(
      resolveGrenadeExplosion(this.combatWorldView(), {
        grenadeId: grenade.id,
        kind: grenade.kind,
        ownerId: grenade.ownerId,
        position: grenade.position
      })
    );
  }
  /**
   * Clouds thin out and vanish; while a gas cloud or a fire lasts, anyone
   * standing in it takes its damage per second. Like car contact, damage
   * accumulates per player and lands in whole points so the event stream stays
   * sparse. Overlapping hazards do not stack: the worst one applies.
   */
  stepClouds(dt) {
    if (this.clouds.size === 0) return;
    for (const cloud of this.clouds.values()) {
      cloud.remaining -= dt;
      if (cloud.remaining <= 0) this.clouds.delete(cloud.id);
    }
    for (const player of this.players.values()) {
      if (player.status !== "alive" || !player.position) continue;
      const position = player.position;
      let hazard = null;
      for (const cloud of this.clouds.values()) {
        if (CLOUD_EFFECTS[cloud.kind].dps <= 0 || !cloudContains(cloud, position)) continue;
        if (!hazard || CLOUD_EFFECTS[cloud.kind].dps > CLOUD_EFFECTS[hazard.kind].dps) hazard = cloud;
      }
      if (!hazard) {
        player.pendingCloudDamage = 0;
        continue;
      }
      player.pendingCloudDamage += CLOUD_EFFECTS[hazard.kind].dps * dt;
      const whole = Math.floor(player.pendingCloudDamage);
      if (whole <= 0) continue;
      player.pendingCloudDamage -= whole;
      this.applyDamage(hazard.ownerId, player.id, whole, cloudDamageSource(hazard.kind), position);
    }
  }
  stepProjectiles(dt) {
    if (this.projectiles.length === 0) return;
    let colliders;
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const projectile = this.projectiles[i];
      colliders ?? (colliders = [
        ...this.staticColliders,
        ...this.crateColliders(),
        ...this.playerColliders(),
        ...this.interactionColliders()
      ]);
      const { hit, expired } = integrateProjectile(
        projectile,
        dt,
        colliders,
        (c) => c.tag.kind === "player" && c.tag.id === projectile.ownerId
      );
      let geometryChanged = false;
      if (projectile.weaponId === "rocket" && expired) {
        const center = {
          x: projectile.position.x - projectile.direction.x * 0.04,
          y: Math.max(0.04, projectile.position.y - projectile.direction.y * 0.04),
          z: projectile.position.z - projectile.direction.z * 0.04
        };
        geometryChanged = this.applyCombatPlan(
          resolveRocketBlast(this.combatWorldView(), {
            projectileId: projectile.id,
            ownerId: projectile.ownerId,
            position: center
          })
        );
      } else if (hit) {
        const target = hit.collider.tag;
        if (projectile.weaponId === "arc" && target.kind === "player") {
          geometryChanged = this.applyCombatPlan(
            resolveArcHit(this.combatWorldView(), {
              ownerId: projectile.ownerId,
              weaponId: projectile.weaponId,
              projectilePosition: projectile.position,
              firstTargetId: target.id,
              damage: projectile.damage
            })
          );
        } else if (target.kind !== "static") {
          geometryChanged = this.applyCombatPlan(
            resolveProjectileHit(this.combatWorldView(), {
              ownerId: projectile.ownerId,
              weaponId: projectile.weaponId,
              position: hit.point,
              target,
              damage: projectile.damage
            })
          );
        }
      }
      if (geometryChanged) colliders = void 0;
      if (expired) this.projectiles.splice(i, 1);
    }
  }
  /** Apply damage to a crate; destroy it and maybe drop a pickup at zero HP. */
  damageCrate(crateId, damage) {
    if (!combatAllowed(this.match.phase)) return false;
    return this.applyCombatPlan(
      resolveProjectileHit(this.combatWorldView(), {
        ownerId: "",
        weaponId: "grenade",
        position: { x: 0, y: 0, z: 0 },
        target: { kind: "crate", id: crateId },
        damage
      })
    );
  }
  /** Expire old pickups and spawn new ones on the random cadence. */
  stepPickups(dt, now) {
    for (const pickup of this.pickups.values()) {
      if (now < pickup.expiresAt) continue;
      this.pickups.delete(pickup.spec.id);
      this.transport.broadcast(GAME_EVENTS.PICKUP.EXPIRED, {
        pickupId: pickup.spec.id
      });
    }
    if (!combatAllowed(this.match.phase)) return;
    this.pickupSpawnIn -= dt;
    if (this.pickupSpawnIn > 0) return;
    this.pickupSpawnIn = this.rollPickupSpawnDelay();
    if (this.pickups.size >= PICKUP_MAX_COUNT) return;
    const blockers = [
      ...this.staticColliders.map((c) => c.box),
      ...this.interactionColliders().map((c) => c.box),
      ...this.crateColliders().map((c) => c.box)
    ];
    const playerPositions = [];
    for (const player of this.players.values()) {
      if (player.position) playerPositions.push(player.position);
    }
    this.pickupNavigation ?? (this.pickupNavigation = NavGrid.forMap(this.map));
    const origin = this.map.spawnPoints[0]?.position;
    const position = findPickupSpawnPosition(
      this.rng,
      blockers,
      playerPositions,
      30,
      (candidate) => !!origin && this.pickupNavigation.isWalkable(candidate) && !!this.pickupNavigation.findPath(origin, candidate)
    );
    if (!position) return;
    this.spawnPickup(rollPickupContents(this.rng, this.allocatePickupId(), position));
  }
  spawnPickup(spec) {
    this.pickups.set(spec.id, {
      spec,
      expiresAt: this.clock() + PICKUP_LIFETIME * 1e3
    });
    this.transport.broadcast(GAME_EVENTS.PICKUP.SPAWNED, spec);
  }
  allocatePickupId() {
    return `pickup-${this.nextPickupId++}`;
  }
  rollPickupSpawnDelay() {
    const [min, max] = PICKUP_SPAWN_INTERVAL;
    return this.rng.range(min, max);
  }
  /**
   * Players standing inside a car take continuous contact damage. Damage is
   * accumulated per player and applied in whole points so the event stream
   * stays sparse.
   */
  stepCarContact(dt) {
    for (const player of this.players.values()) {
      if (player.status !== "alive" || !player.position) continue;
      const box = aabbFromCenterSize(player.position, PLAYER_SIZE);
      const car = this.map.cars.find((c) => aabbIntersects(box, carBox(c)));
      if (!car) {
        player.pendingHazardDamage = 0;
        continue;
      }
      player.pendingHazardDamage += CAR_CONTACT_DPS * dt;
      const whole = Math.floor(player.pendingHazardDamage);
      if (whole <= 0) continue;
      player.pendingHazardDamage -= whole;
      this.applyDamage(car.id, player.id, whole, "car", player.position);
    }
  }
  applyDamage(shooterId, targetId, damage, source, position) {
    if (!combatAllowed(this.match.phase)) return false;
    return this.applyCombatPlan(
      resolveProjectileHit(this.combatWorldView(), {
        ownerId: shooterId,
        weaponId: source,
        position,
        target: { kind: "player", id: targetId },
        damage
      })
    );
  }
  combatWorldView() {
    return {
      players: [...this.players.values()].map((player) => ({
        id: player.id,
        team: player.team,
        status: player.status,
        hp: player.hp,
        armor: player.armor ?? 0,
        position: player.position ? { ...player.position } : void 0
      })),
      crates: [...this.crates.values()].map((crate) => ({
        id: crate.spec.id,
        spec: crate.spec,
        hp: crate.hp
      })),
      interactions: this.interactions.snapshot().flatMap((state) => {
        const spec = this.interactions.specs.get(state.id);
        return spec ? [{ id: state.id, spec, state }] : [];
      }),
      blockers: [
        ...this.staticColliders,
        ...this.crateColliders(),
        ...this.interactionColliders()
      ]
    };
  }
  applyCombatPlan(plan) {
    let geometryChanged = false;
    for (const operation of plan.operations) {
      switch (operation.kind) {
        case "player-damaged": {
          const target = this.players.get(operation.targetId);
          if (!target || target.status !== "alive") break;
          target.hp = operation.hp;
          target.armor = operation.armor;
          this.transport.broadcast(GAME_EVENTS.COMBAT.HIT, {
            shooterId: operation.shooterId,
            targetId: operation.targetId,
            damage: operation.damage,
            hp: operation.hp,
            armor: operation.armor,
            source: operation.source,
            position: operation.position
          });
          break;
        }
        case "player-killed": {
          const target = this.players.get(operation.victimId);
          if (!target) break;
          target.status = "dead";
          if (target.position) this.dropMoney(target.id, target.position, "death");
          const killer = this.leaderBoard[operation.killerId];
          if (killer && operation.killerTeam) {
            const delta = operation.teamKill ? -1 : 1;
            killer.kills += delta;
            killer.score += delta * KILL_SCORE;
            this.teamScores[operation.killerTeam] += delta;
          }
          const victim = this.leaderBoard[operation.victimId];
          if (victim) victim.deaths += 1;
          this.transport.broadcast(GAME_EVENTS.COMBAT.KILL, {
            killerId: operation.killerId,
            victimId: operation.victimId,
            source: operation.source,
            teamKill: operation.teamKill,
            teamScores: { ...this.teamScores }
          });
          break;
        }
        case "crate-damaged": {
          const crate = this.crates.get(operation.crateId);
          if (!crate) break;
          crate.hp = operation.hp;
          this.transport.broadcast(GAME_EVENTS.CRATE.DAMAGED, {
            crateId: operation.crateId,
            damage: operation.damage,
            hp: operation.hp,
            maxHp: CRATE_MAX_HP
          });
          break;
        }
        case "crate-destroyed": {
          const crate = this.crates.get(operation.crateId);
          if (!crate) break;
          this.crates.delete(operation.crateId);
          geometryChanged = true;
          this.transport.broadcast(GAME_EVENTS.CRATE.DESTROYED, {
            crateId: operation.crateId,
            position: operation.position
          });
          break;
        }
        case "interactive-damaged": {
          const state = this.interactions.states.get(operation.interactionId);
          const wasSolid = state !== void 0 && state.hp > 0;
          this.interactions.damage(operation.interactionId, operation.damage);
          geometryChanged = geometryChanged || wasSolid && state !== void 0 && state.hp <= 0;
          break;
        }
        case "world-blast":
          this.transport.broadcast(GAME_EVENTS.WORLD.BLAST, {
            id: operation.id,
            position: operation.position
          });
          break;
        case "world-arc":
          this.transport.broadcast(GAME_EVENTS.WORLD.ARC, {
            points: operation.points
          });
          break;
        case "grenade-exploded":
          this.transport.broadcast(GAME_EVENTS.GRENADE.EXPLODED, {
            grenadeId: operation.grenadeId,
            kind: operation.grenadeKind,
            ownerId: operation.ownerId,
            position: operation.position,
            hits: operation.hits,
            flashed: operation.flashed
          });
          break;
        case "cloud-created":
          this.clouds.set(
            operation.cloudId,
            spawnCloud(
              operation.cloudId,
              { ownerId: operation.ownerId, position: operation.position },
              operation.cloudKind
            )
          );
          break;
        case "pickup-drop-request":
          if (this.rng.next() < CRATE_DROP_CHANCE) {
            this.spawnPickup(
              rollCrateDrop(
                this.rng,
                this.allocatePickupId(),
                operation.position
              )
            );
          }
          break;
        default: {
          const unhandled = operation;
          throw new Error(`Unhandled combat operation: ${String(unhandled)}`);
        }
      }
    }
    return geometryChanged || planChangesGeometry(plan);
  }
  interactionColliders() {
    return this.interactions.snapshot().flatMap((s) => {
      const p = this.interactions.specs.get(s.id);
      return p.type === "fence-gate" ? [] : interactionBoxes(p, s).map((box) => ({ box, tag: { kind: "interactive", id: s.id } }));
    });
  }
  /** The barrel is marked destroyed before cascading, so a chain detonates each only once. */
  damageInteraction(id, damage, ownerId) {
    if (!combatAllowed(this.match.phase)) return false;
    return this.applyCombatPlan(
      resolveProjectileHit(this.combatWorldView(), {
        ownerId,
        weaponId: "barrel",
        position: { x: 0, y: 0, z: 0 },
        target: { kind: "interactive", id },
        damage
      })
    );
  }
  crateColliders() {
    return [...this.crates.values()].map(({ spec }) => ({
      box: crateBox(spec),
      tag: { kind: "crate", id: spec.id }
    }));
  }
  snapshotGrenades() {
    return [...this.grenades.values()].map(({ id, kind, ownerId, position }) => ({
      id,
      kind,
      ownerId,
      position
    }));
  }
  snapshotClouds() {
    return [...this.clouds.values()].map(({ id, kind, position, remaining }) => ({
      id,
      kind,
      position,
      remaining
    }));
  }
  snapshotCrates() {
    return [...this.crates.values()].map(({ spec, hp }) => ({
      id: spec.id,
      hp
    }));
  }
  playerColliders() {
    const colliders = [];
    for (const player of this.players.values()) {
      if (player.status !== "alive" || !player.position) continue;
      colliders.push(
        playerCollider(player.position, player.rotation, {
          kind: "player",
          id: player.id
        }, player.pose?.crouched === true)
      );
    }
    return colliders;
  }
  snapshotPlayers() {
    return [...this.players.values()].map((player) => this.snapshotPlayer(player));
  }
  snapshotPlayer({
    id,
    userId,
    name,
    team,
    bot,
    status,
    hp,
    armor,
    position,
    rotation,
    positionAt,
    pose
  }) {
    return {
      pose: pose ? { ...pose } : void 0,
      id,
      userId,
      name,
      team,
      bot,
      status,
      hp,
      armor: armor ?? 0,
      position: position ? { ...position } : void 0,
      rotation,
      positionAt
    };
  }
}
function cloudDamageSource(kind) {
  switch (kind) {
    case "gas":
      return "gas";
    case "fire":
      return "fire";
    case "smoke":
      throw new Error("smoke does no damage");
    default: {
      const unhandled = kind;
      throw new Error(`Unhandled cloud kind: ${String(unhandled)}`);
    }
  }
}

var __defProp$1 = Object.defineProperty;
var __defNormalProp$1 = (obj, key, value) => key in obj ? __defProp$1(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
var __publicField$1 = (obj, key, value) => __defNormalProp$1(obj, key + "" , value);
class RoomRegistry {
  constructor(rooms = []) {
    __publicField$1(this, "rooms", /* @__PURE__ */ new Map());
    for (const room of rooms) this.add(room);
  }
  add(room) {
    if (this.rooms.has(room.id)) {
      throw new Error(`Duplicate room id: ${room.id}`);
    }
    this.rooms.set(room.id, room);
    return this;
  }
  get(id) {
    return this.rooms.get(id);
  }
  all() {
    return [...this.rooms.values()];
  }
  list() {
    return { rooms: this.all().map((room) => room.summary()) };
  }
}

function startTickLoop(room, hz, options = {}) {
  const stepMs = 1e3 / hz;
  const dt = 1 / hz;
  const maxCatchUpSteps = 5;
  const now = options.now ?? Date.now;
  let last = 0;
  let accumulator = 0;
  let handle = null;
  const step = () => {
    const current = now();
    accumulator += current - last;
    last = current;
    let stepNow = current - accumulator;
    let steps = 0;
    while (accumulator >= stepMs && steps < maxCatchUpSteps) {
      stepNow += stepMs;
      room.tick(dt, stepNow);
      accumulator -= stepMs;
      steps += 1;
    }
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
    }
  };
}

const levelsDirectory = fileURLToPath(
  new URL("../../shared/levels/", import.meta.url)
);
function loadServerLevel(levelId = process.env.LEVEL_ID ?? "default") {
  const path = resolve(levelsDirectory, `${levelId}.json`);
  const source = readFileSync(path, "utf8");
  const level = parseLevelDocument(JSON.parse(source));
  return mapFromLevel(level);
}

var __defProp = Object.defineProperty;
var __defNormalProp = (obj, key, value) => key in obj ? __defProp(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
var __publicField = (obj, key, value) => __defNormalProp(obj, typeof key !== "symbol" ? key + "" : key, value);
class SocketIOTransport {
  constructor(io, roomId) {
    __publicField(this, "io", io);
    __publicField(this, "roomId", roomId);
  }
  send(playerId, event, payload) {
    const args = [payload];
    this.io.to(playerId).emit(event, ...args);
  }
  broadcast(event, payload, exceptPlayerId) {
    const args = [payload];
    const room = this.io.to(this.roomId);
    const target = exceptPlayerId ? room.except(exceptPlayerId) : room;
    target.emit(event, ...args);
  }
}
const ROUTED_INTENTS = [
  GAME_EVENTS.WORLD.INTERACT,
  GAME_EVENTS.CHAT.MESSAGE,
  GAME_EVENTS.PLAYER.POSITION,
  GAME_EVENTS.PLAYER.RESPAWN,
  GAME_EVENTS.WEAPON.SHOOT,
  GAME_EVENTS.WEAPON.SWITCH,
  GAME_EVENTS.PICKUP.CLAIM,
  GAME_EVENTS.GRENADE.THROW
];
function attachSocketIO(io, registry) {
  io.on("connection", (socket) => {
    console.log("A user connected:", socket.id);
    let current = null;
    const leaveCurrent = () => {
      if (!current) return;
      current.leave(socket.id);
      socket.leave(current.id);
      current = null;
    };
    const join = (payload) => {
      const room = registry.get(payload?.roomId);
      if (!room) {
        socket.emit(GAME_EVENTS.USER.JOIN_REJECTED, { reason: "no-such-room" });
        return;
      }
      if (current && current !== room) leaveCurrent();
      if (current !== room) {
        socket.join(room.id);
        room.connect(socket.id);
      }
      room.applyIntent(socket.id, GAME_EVENTS.USER.JOINED, payload);
      if (room.players.has(socket.id)) {
        current = room;
      } else {
        socket.leave(room.id);
        current = null;
      }
    };
    socket.on(GAME_EVENTS.USER.JOINED, join);
    socket.on(GAME_EVENTS.USER.LEAVE, (p) => {
      current?.applyIntent(socket.id, GAME_EVENTS.USER.LEAVE, p);
      leaveCurrent();
    });
    for (const event of ROUTED_INTENTS) routeIntent(socket, event, () => current);
    socket.on("disconnect", () => {
      console.log("User disconnected:", socket.id);
      leaveCurrent();
    });
  });
}
function routeIntent(socket, event, room) {
  const listener = (payload) => room()?.applyIntent(socket.id, event, payload);
  socket.on(
    event,
    listener
  );
}

const app = express();
const server = http.createServer(app);
const allowedOrigins = [
  "https://bang-bang.dapps.be",
  "https://bang-bang-teal.vercel.app/",
  "http://localhost:5173"
];
app.use(
  cors({
    origin: allowedOrigins,
    methods: ["GET", "POST"],
    credentials: true
  })
);
const io = new Server(server, {
  cors: {
    origin: allowedOrigins,
    methods: ["GET", "POST"],
    credentials: true
  }
});
const PORT = process.env.PORT || 3e3;
const ROOMS = [
  { id: "deathmatch", name: "Deathmatch", mode: "deathmatch" },
  { id: "money-run", name: "Money Run", mode: "money-run" }
];
const map = loadServerLevel();
const registry = new RoomRegistry(
  ROOMS.map(({ id, name, mode }) => new GameRoom(new SocketIOTransport(io, id), { id, name, mode, map }))
);
attachSocketIO(io, registry);
for (const room of registry.all()) startTickLoop(room, TICK_RATE);
server.listen(PORT, () => {
  console.log(`\u2705 Server listening on port ${PORT}`);
});
app.get("/", (_req, res) => {
  res.send("<h1>Hello world</h1>");
});
app.get("/rooms", (_req, res) => {
  res.json(registry.list());
});
app.get("/leaderboard/:roomId", (req, res) => {
  const room = registry.get(req.params.roomId);
  if (!room) {
    res.status(404).json({ error: "no-such-room" });
    return;
  }
  res.json(room.leaderboardResponse());
});
app.get("/leaderboard", (_req, res) => {
  res.json(registry.all()[0].leaderboardResponse());
});
