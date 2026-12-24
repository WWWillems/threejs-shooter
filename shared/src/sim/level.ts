import type { Vec3 } from "../types";
import {
  type AABB,
  aabbFromCenterSize,
  aabbIntersects,
} from "./aabb";
import {
  type BushSpec,
  type BuildingSpec,
  type BuildingType,
  type CarSpec,
  type ConeSpec,
  type CrateSpec,
  type MapLayout,
  type StreetLightSpec,
  type TreeSpec,
  type WallSpec,
  GROUND_SIZE,
  MAP_SEED,
  carBox,
  crateBox,
  generateMap,
  shopBox,
  solidColliders,
  treeTrunkBox,
  movementOnlyColliders,
  pavementOf,
  BUSH_SIZE,
  CONE_SIZE,
  SHOP_SIZE,
  CAR_SIZE,
  STREET_LIGHT_SIZE,
  TREE_TRUNK_SIZE,
} from "./mapLayout";
import { initialInteractions, interactionBoxes } from "./interactions";
import { BANK_ZONE_RADIUS, type BankZone, type MoneyRunLayout } from "./moneyRun";
import { layPavement, type DroppedKerbSpec, type PavementSpec } from "./pavement";
import { PROP_TYPES, type PropSpec } from "./props";
import { PLAYER_SIZE, SPAWN_POINTS } from "./spawnPoints";
import { MAX_TEAM_SIZE, TEAMS, isTeam, type Team } from "./teams";

/** v2: spawn points carry the team they belong to. */
export const LEVEL_SCHEMA_VERSION = 2 as const;

export const LEVEL_OBJECT_TYPES = [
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
  "pavement",
  "dropped-kerb",
  ...PROP_TYPES,
] as const;

export type LevelObjectType = (typeof LEVEL_OBJECT_TYPES)[number];

export interface LevelTransform {
  position: Vec3;
  rotation: Vec3;
  scale: Vec3;
}

export interface LevelObject {
  id: string;
  type: LevelObjectType;
  transform: LevelTransform;
  /** Alarms only: the team it works for when a round starts. Without one somebody has to switch it on. */
  team?: Team;
  /** Alarms only: ids of the gates it drops when it goes off. */
  gates?: string[];
}

export interface LevelSpawnPoint {
  id: string;
  position: Vec3;
  team: Team;
}

/** Where Money Run bags appear in this level. */
export interface LevelMoneySpawn {
  id: string;
  position: Vec3;
}

/** Where a team banks in this level. `radius` defaults to `BANK_ZONE_RADIUS`. */
export interface LevelBankZone {
  team: Team;
  position: Vec3;
  radius?: number;
}

/**
 * Money Run's places, authored. Optional: a level without it gets them
 * derived from its spawn points and walkable ground at room start.
 */
export interface LevelMoneyRun {
  spawns: LevelMoneySpawn[];
  bankZones: LevelBankZone[];
}

export interface LevelDocument {
  schemaVersion: typeof LEVEL_SCHEMA_VERSION;
  id: string;
  name: string;
  seed: number;
  groundSize: number;
  objects: LevelObject[];
  spawnPoints: LevelSpawnPoint[];
  moneyRun?: LevelMoneyRun;
}

export interface LevelDiagnostic {
  path: string;
  message: string;
  severity: "error" | "warning";
}

const LEVEL_OBJECT_TYPE_SET = new Set<string>(LEVEL_OBJECT_TYPES);

const zeroRotation = (): Vec3 => ({ x: 0, y: 0, z: 0 });
const unitScale = (): Vec3 => ({ x: 1, y: 1, z: 1 });
const copyVec3 = (value: Vec3): Vec3 => ({
  x: value.x,
  y: value.y,
  z: value.z,
});

const transform = (
  position: Vec3,
  rotation: Vec3 = zeroRotation(),
  scale: Vec3 = unitScale()
): LevelTransform => ({
  position: copyVec3(position),
  rotation: copyVec3(rotation),
  scale: copyVec3(scale),
});

const levelObject = (
  id: string,
  type: LevelObjectType,
  objectTransform: LevelTransform
): LevelObject => ({
  id,
  type,
  transform: objectTransform,
});

function centerOf(box: AABB): Vec3 {
  return {
    x: (box.min.x + box.max.x) / 2,
    y: (box.min.y + box.max.y) / 2,
    z: (box.min.z + box.max.z) / 2,
  };
}

function sizeOf(box: AABB): Vec3 {
  return {
    x: box.max.x - box.min.x,
    y: box.max.y - box.min.y,
    z: box.max.z - box.min.z,
  };
}

function objectFromBuilding(building: BuildingSpec): LevelObject {
  return levelObject(
    building.id,
    building.type,
    transform(
      building.position,
      { x: 0, y: building.rotation, z: 0 },
      { x: building.scale, y: building.scale, z: building.scale }
    )
  );
}

function objectFromCar(car: CarSpec): LevelObject {
  return levelObject(
    car.id,
    "car",
    transform(
      car.position,
      { x: 0, y: car.rotation, z: car.tiltZ },
      { x: car.scale, y: car.scale, z: car.scale }
    )
  );
}

function objectFromCrate(crate: CrateSpec): LevelObject {
  return levelObject(
    crate.id,
    "crate",
    transform(
      crate.position,
      { x: 0, y: crate.rotation, z: 0 },
      { x: crate.size, y: crate.size, z: crate.size }
    )
  );
}

function objectFromStreetLight(light: StreetLightSpec): LevelObject {
  return levelObject(
    light.id,
    "street-light",
    transform(
      light.position,
      { x: 0, y: light.rotation, z: 0 },
      { x: light.scale, y: light.scale, z: light.scale }
    )
  );
}

function objectFromTree(tree: TreeSpec): LevelObject {
  return levelObject(
    tree.id,
    "tree",
    transform(
      tree.position,
      { x: 0, y: tree.rotation, z: 0 },
      { x: tree.scale, y: tree.scale, z: tree.scale }
    )
  );
}

export function levelFromMap(
  map: MapLayout,
  id = "default",
  name = "Default level"
): LevelDocument {
  const ground = pavementOf(map);
  const onGround = (position: Vec3): Vec3 => ({ ...position, y: position.y - ground.heightAt(position.x, position.z) });
  const objects: LevelObject[] = [
    ...map.props.map((prop) => ({
      ...levelObject(prop.id, prop.type, transform(
        prop.position, { x: 0, y: prop.rotation, z: 0 },
        { x: prop.scale, y: prop.scale, z: prop.scale }
      )),
      ...(prop.team ? { team: prop.team } : {}),
      ...(prop.gates ? { gates: [...prop.gates] } : {}),
    })),
    ...map.walls.map((wall) =>
      levelObject(wall.id, "wall", transform(centerOf(wall.box), zeroRotation(), sizeOf(wall.box)))
    ),
    levelObject(map.shop.id, "shop", transform(map.shop.position)),
    ...map.buildings.map(objectFromBuilding),
    ...map.cars.map(objectFromCar),
    ...map.streetLights.map(objectFromStreetLight),
    ...map.crates.map(objectFromCrate),
    ...map.cones.map((cone) =>
      levelObject(
        cone.id,
        "traffic-cone",
        transform(
          cone.position,
          { x: 0, y: cone.rotation, z: 0 },
          { x: cone.scale, y: cone.scale, z: cone.scale }
        )
      )
    ),
    ...map.trees.map(objectFromTree),
    ...map.bushes.map((bush) =>
      levelObject(
        bush.id,
        "bush",
        transform(
          bush.position,
          { x: 0, y: bush.rotation, z: 0 },
          { x: bush.scale, y: bush.scale, z: bush.scale }
        )
      )
    ),
    ...(map.pavements ?? []).map(({ id, minX, maxX, minZ, maxZ }) =>
      levelObject(id, "pavement", transform(
        { x: (minX + maxX) / 2, y: 0, z: (minZ + maxZ) / 2 }, zeroRotation(), { x: maxX - minX, y: 1, z: maxZ - minZ }
      ))
    ),
    ...(map.droppedKerbs ?? []).map(({ id, x, z, width }) =>
      levelObject(id, "dropped-kerb", transform({ x, y: 0, z }, zeroRotation(), { x: width, y: 1, z: 1 }))
    ),
  ];

  return {
    schemaVersion: LEVEL_SCHEMA_VERSION,
    id,
    name,
    seed: map.seed,
    groundSize: GROUND_SIZE,
    // A level measures heights from the ground, a map from the street.
    objects: objects.map((object) => object.type === "wall" || object.type === "pavement" || object.type === "dropped-kerb" ? object
      : { ...object, transform: { ...object.transform, position: onGround(object.transform.position) } }),
    spawnPoints: map.spawnPoints.map((spawn, index) => ({
      id: `spawn-${index}`,
      position: onGround(spawn.position),
      team: spawn.team,
    })),
    ...(map.moneyRun
      ? {
          moneyRun: {
            spawns: map.moneyRun.spawns.map((s) => ({ id: s.id, position: onGround(s.position) })),
            bankZones: TEAMS.map((team) => ({
              team,
              position: onGround(map.moneyRun!.bankZones[team].position),
              radius: map.moneyRun!.bankZones[team].radius,
            })),
          },
        }
      : {}),
  };
}

export function defaultLevel(): LevelDocument {
  return levelFromMap(generateMap());
}

function asVec3(objectTransform: LevelTransform): Vec3 {
  return copyVec3(objectTransform.position);
}

function uniformScale(objectTransform: LevelTransform, path: string): number {
  const { x, y, z } = objectTransform.scale;
  if (Math.abs(x - y) > 0.0001 || Math.abs(x - z) > 0.0001) {
    throw new Error(`${path}.scale must be uniform`);
  }
  return x;
}

/** Heights in a level are measured from the ground at that spot, so laying pavement under something lifts it. */
export function mapFromLevel(level: LevelDocument): MapLayout {
  const { pavements, droppedKerbs } = pavementsIn(level.objects);
  const ground = layPavement(pavements, droppedKerbs);
  const standing = (position: Vec3): Vec3 => ({ ...position, y: position.y + ground.heightAt(position.x, position.z) });
  const walls: WallSpec[] = [];
  let shop: MapLayout["shop"] | undefined;
  const buildings: BuildingSpec[] = [];
  const cars: CarSpec[] = [];
  const streetLights: StreetLightSpec[] = [];
  const crates: CrateSpec[] = [];
  const cones: (ConeSpec & { id: string })[] = [];
  const trees: TreeSpec[] = [];
  const bushes: BushSpec[] = [];
  const props: PropSpec[] = [];

  for (const object of level.objects) {
    const objectTransform = object.transform;
    const position = object.type === "wall" ? asVec3(objectTransform) : standing(objectTransform.position);
    switch (object.type) {
      case "tire-stack":
      case "fire-barrel":
      case "explosive-barrel":
      case "smoke-zone":
      case "alarm-zone":
      case "warning-light":
      case "cover-panel":
      case "stash":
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
        props.push({ id: object.id, type: object.type, position,
          rotation: objectTransform.rotation.y,
          scale: uniformScale(objectTransform, `objects.${object.id}.transform`),
          ...(object.team ? { team: object.team } : {}),
          ...(object.gates ? { gates: [...object.gates] } : {}) });
        break;
      case "wall":
        walls.push({
          id: object.id,
          box: aabbFromCenterSize(position, copyVec3(objectTransform.scale)),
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
            z: SHOP_SIZE.z * objectTransform.scale.z,
          },
        };
        break;
      case "warehouse":
      case "tenement":
        buildings.push({
          id: object.id,
          type: object.type as BuildingType,
          position,
          rotation: objectTransform.rotation.y,
          scale: uniformScale(
            objectTransform,
            `objects.${object.id}.transform`
          ),
        });
        break;
      case "car":
        cars.push({
          id: object.id,
          position,
          rotation: objectTransform.rotation.y,
          scale: uniformScale(objectTransform, `objects.${object.id}.transform`),
          tiltZ: objectTransform.rotation.z,
        });
        break;
      case "street-light":
        streetLights.push({
          rotation: objectTransform.rotation.y,
          id: object.id,
          position,
          scale: uniformScale(objectTransform, `objects.${object.id}.transform`),
        });
        break;
      case "crate":
        crates.push({
          id: object.id,
          position,
          size: uniformScale(objectTransform, `objects.${object.id}.transform`),
          rotation: objectTransform.rotation.y,
        });
        break;
      case "traffic-cone":
        cones.push({
          id: object.id,
          position,
          scale: uniformScale(objectTransform, `objects.${object.id}.transform`),
          rotation: objectTransform.rotation.y,
        });
        break;
      case "tree":
        trees.push({
          id: object.id,
          position,
          rotation: objectTransform.rotation.y,
          scale: uniformScale(objectTransform, `objects.${object.id}.transform`),
        });
        break;
      case "bush":
        bushes.push({
          id: object.id,
          position,
          rotation: objectTransform.rotation.y,
          scale: uniformScale(objectTransform, `objects.${object.id}.transform`),
        });
        break;
      case "pavement":
      case "dropped-kerb":
        break;
      default: {
        const unhandled: never = object.type;
        throw new Error(`Unhandled level object type: ${String(unhandled)}`);
      }
    }
  }

  if (!shop) throw new Error("A level must contain one shop");

  const map: MapLayout = {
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
    ...(pavements.length > 0 ? { pavements, droppedKerbs } : {}),
    spawnPoints: level.spawnPoints.map((spawn) => ({
      position: standing(spawn.position),
      team: spawn.team,
    })),
  };
  if (level.moneyRun) map.moneyRun = moneyRunFromLevel(level.moneyRun, standing);
  return map;
}

/** Pavements never turn: a rotation would leave gaps between pieces that should join. */
export function pavementsIn(objects: readonly LevelObject[]): { pavements: PavementSpec[]; droppedKerbs: DroppedKerbSpec[] } {
  const pavements: PavementSpec[] = [], droppedKerbs: DroppedKerbSpec[] = [];
  for (const { id, type, transform: { position: { x, z }, scale } } of objects) {
    if (type === "pavement") {
      pavements.push({ id, minX: x - scale.x / 2, maxX: x + scale.x / 2, minZ: z - scale.z / 2, maxZ: z + scale.z / 2 });
    } else if (type === "dropped-kerb") droppedKerbs.push({ id, x, z, width: scale.x });
  }
  return { pavements, droppedKerbs };
}

function moneyRunFromLevel(authored: LevelMoneyRun, standing: (position: Vec3) => Vec3): MoneyRunLayout {
  const bankZones = {} as Record<Team, BankZone>;
  for (const zone of authored.bankZones) {
    bankZones[zone.team] = {
      team: zone.team,
      position: standing(zone.position),
      radius: zone.radius ?? BANK_ZONE_RADIUS,
    };
  }
  return {
    spawns: authored.spawns.map((spawn) => ({ id: spawn.id, position: standing(spawn.position) })),
    bankZones,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function validateVec3(
  value: unknown,
  path: string,
  diagnostics: LevelDiagnostic[]
): value is Vec3 {
  if (
    !isRecord(value) ||
    !isFiniteNumber(value.x) ||
    !isFiniteNumber(value.y) ||
    !isFiniteNumber(value.z)
  ) {
    diagnostics.push({
      path,
      message: "Expected a vector with finite x, y, and z values",
      severity: "error",
    });
    return false;
  }
  return true;
}

export function validateLevel(
  value: unknown
): LevelDiagnostic[] {
  const diagnostics: LevelDiagnostic[] = [];
  if (!isRecord(value)) {
    return [{ path: "", message: "Expected a level object", severity: "error" }];
  }

  if (value.schemaVersion !== LEVEL_SCHEMA_VERSION) {
    diagnostics.push({
      path: "schemaVersion",
      message: `Expected schema version ${LEVEL_SCHEMA_VERSION}`,
      severity: "error",
    });
  }
  if (typeof value.id !== "string" || value.id.trim() === "") {
    diagnostics.push({
      path: "id",
      message: "Level ID must be a non-empty string",
      severity: "error",
    });
  }
  if (typeof value.name !== "string" || value.name.trim() === "") {
    diagnostics.push({
      path: "name",
      message: "Level name must be a non-empty string",
      severity: "error",
    });
  }
  if (!isFiniteNumber(value.seed)) {
    diagnostics.push({
      path: "seed",
      message: "Seed must be a finite number",
      severity: "error",
    });
  }
  if (!isFiniteNumber(value.groundSize) || value.groundSize <= 0) {
    diagnostics.push({
      path: "groundSize",
      message: "Ground size must be a positive number",
      severity: "error",
    });
  }

  const objects = Array.isArray(value.objects) ? value.objects : [];
  if (!Array.isArray(value.objects)) {
    diagnostics.push({
      path: "objects",
      message: "Objects must be an array",
      severity: "error",
    });
  }

  const ids = new Set<string>();
  const gateIds = new Set<unknown>(objects.flatMap((object) => isRecord(object) && object.type === "fence-gate" ? [object.id] : []));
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
    if (
      !isRecord(objectTransform) ||
      !validateVec3(objectTransform.position, `${path}.transform.position`, diagnostics) ||
      !validateVec3(objectTransform.rotation, `${path}.transform.rotation`, diagnostics) ||
      !validateVec3(objectTransform.scale, `${path}.transform.scale`, diagnostics)
    ) {
      return;
    }

    if (
      (type === "trash-bag" ||
        type === "oil-barrel" ||
        type === "forklift" ||
        type === "fence" ||
        type === "fence-gate" ||
        type === "tire-stack" ||
        type === "fire-barrel" ||
        type === "explosive-barrel" ||
        type === "smoke-zone" ||
        type === "alarm-zone" ||
        type === "warning-light" ||
        type === "cover-panel" ||
        type === "stash") &&
      (Math.abs(objectTransform.rotation.x) > .0001 || Math.abs(objectTransform.rotation.z) > .0001)) {
      diagnostics.push({ path: `${path}.transform.rotation`,
        message: `${type} supports rotation around the Y axis only`, severity: "error" });
    }
    if (type !== "alarm-zone" && (object.team !== undefined || object.gates !== undefined)) {
      diagnostics.push({ path, message: "Only an alarm works for a team and has gates", severity: "error" });
    }
    if (object.team !== undefined && !isTeam(object.team)) {
      diagnostics.push({ path: `${path}.team`, message: `Team must be one of ${TEAMS.map((team) => `"${team}"`).join(", ")}`, severity: "error" });
    }
    if (object.gates !== undefined && !(Array.isArray(object.gates) && object.gates.every((id) => gateIds.has(id)))) {
      diagnostics.push({ path: `${path}.gates`, message: "Expected a list of ids of gates in this level", severity: "error" });
    }
    const turned = objectTransform.rotation;
    if (type === "pavement" && [turned.x, turned.y, turned.z].some((angle) => Math.abs(angle) > .0001)) {
      diagnostics.push({ path: `${path}.transform.rotation`,
        message: "Pavements cannot be rotated; change their size instead", severity: "error" });
    }
    if (
      (type === "warehouse" || type === "tenement") &&
      (Math.abs(objectTransform.rotation.x) > .0001 ||
        Math.abs(objectTransform.rotation.z) > .0001)
    ) {
      diagnostics.push({
        path: `${path}.transform.rotation`,
        message: `${type} supports rotation around the Y axis only`,
        severity: "error",
      });
    }
    const position = objectTransform.position;
    const scale = objectTransform.scale;
    if (scale.x <= 0 || scale.y <= 0 || scale.z <= 0) {
      diagnostics.push({
        path: `${path}.transform.scale`,
        message: "Scale values must be positive",
        severity: "error",
      });
    }
    if (
      isFiniteNumber(value.groundSize) &&
      (Math.abs(position.x) > value.groundSize || Math.abs(position.z) > value.groundSize)
    ) {
      diagnostics.push({
        path: `${path}.transform.position`,
        message: "Object is outside the playable world bounds",
        severity: "error",
      });
    }
    if (
      type === "car" ||
      type === "warehouse" ||
      type === "tenement" ||
      type === "street-light" ||
      type === "crate" ||
      type === "traffic-cone" ||
      type === "tree" ||
      type === "bush" ||
      type === "trash-bag" ||
      type === "oil-barrel" ||
      type === "forklift" ||
      type === "fence" ||
      type === "fence-gate" ||
      type === "tire-stack" ||
      type === "fire-barrel" ||
      type === "explosive-barrel" ||
      type === "smoke-zone" ||
      type === "alarm-zone" ||
      type === "warning-light" ||
      type === "cover-panel" ||
      type === "stash"
    ) {
      if (Math.abs(scale.x - scale.y) > 0.0001 || Math.abs(scale.x - scale.z) > 0.0001) {
        diagnostics.push({
          path: `${path}.transform.scale`,
          message: `${type} scale must be uniform`,
          severity: "error",
        });
      }
    }
  });

  if (wallCount < 4) {
    diagnostics.push({
      path: "objects",
      message: "A playable level needs at least four boundary walls",
      severity: "error",
    });
  }
  if (shopCount !== 1) {
    diagnostics.push({
      path: "objects",
      message: "A playable level needs exactly one shop",
      severity: "error",
    });
  }

  const spawns = Array.isArray(value.spawnPoints) ? value.spawnPoints : [];
  if (!Array.isArray(value.spawnPoints)) {
    diagnostics.push({
      path: "spawnPoints",
      message: "Spawn points must be an array",
      severity: "error",
    });
  }
  if (spawns.length === 0) {
    diagnostics.push({
      path: "spawnPoints",
      message: "A playable level needs at least one spawn point",
      severity: "error",
    });
  }
  const spawnIds = new Set<string>();
  const spawnsPerTeam: Record<Team, number> = { blue: 0, red: 0 };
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
        severity: "error",
      });
    } else {
      spawnsPerTeam[spawn.team] += 1;
    }
    if (!validateVec3(spawn.position, `${path}.position`, diagnostics)) return;
    if (
      isFiniteNumber(value.groundSize) &&
      (Math.abs(spawn.position.x) > value.groundSize / 2 ||
        Math.abs(spawn.position.z) > value.groundSize / 2)
    ) {
      diagnostics.push({
        path: `${path}.position`,
        message: "Spawn point is outside the playable ground",
        severity: "error",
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
          severity: "error",
        });
      } else if (count !== MAX_TEAM_SIZE) {
        diagnostics.push({
          path: "spawnPoints",
          message: `Expected ${MAX_TEAM_SIZE} ${team} spawn points (one per player), found ${count}`,
          severity: "warning",
        });
      }
    }
  }

  if (value.moneyRun !== undefined) validateMoneyRun(value.moneyRun, value.groundSize, diagnostics);

  if (diagnostics.some((diagnostic) => diagnostic.severity === "error")) return diagnostics;

  try {
    const level = value as unknown as LevelDocument;
    const map = mapFromLevel(level);
    const colliders = [...solidColliders(map), ...movementOnlyColliders(map), ...initialInteractions(map.props).flatMap(s=>interactionBoxes(map.props.find(p=>p.id===s.id)!,s).map(box=>({box})))];
    for (const spawn of level.spawnPoints) {
      const playerBox = aabbFromCenterSize(spawn.position, PLAYER_SIZE);
      if (colliders.some((collider) => aabbIntersects(playerBox, collider.box))) {
        diagnostics.push({
          path: `spawnPoints.${spawn.id}`,
          message: "Spawn point overlaps gameplay collision",
          severity: "error",
        });
      }
    }
    for (const id of pavementOf(map).unplaced) {
      diagnostics.push({
        path: `objects.${id}`,
        message: "Dropped kerb is not next to a kerb with enough room for it",
        severity: "warning",
      });
    }
  } catch (error) {
    diagnostics.push({
      path: "",
      message: error instanceof Error ? error.message : "Level could not be compiled",
      severity: "error",
    });
  }

  return diagnostics;
}

/**
 * An authored Money Run block must be complete: at least one spawn and one
 * bank zone per team, all on the ground. Positions overlapping collision
 * are the derivation's problem to avoid, not the author's to prove.
 */
function validateMoneyRun(value: unknown, groundSize: unknown, diagnostics: LevelDiagnostic[]): void {
  if (!isRecord(value)) {
    diagnostics.push({ path: "moneyRun", message: "Expected a Money Run record", severity: "error" });
    return;
  }
  const onGround = (position: Vec3): boolean =>
    !isFiniteNumber(groundSize) ||
    (Math.abs(position.x) <= groundSize / 2 && Math.abs(position.z) <= groundSize / 2);

  const spawns = Array.isArray(value.spawns) ? value.spawns : [];
  if (!Array.isArray(value.spawns) || spawns.length === 0) {
    diagnostics.push({
      path: "moneyRun.spawns",
      message: "Money Run needs at least one money spawn",
      severity: "error",
    });
  }
  const spawnIds = new Set<string>();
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
  const zonesPerTeam: Record<Team, number> = { blue: 0, red: 0 };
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
        severity: "error",
      });
    } else {
      zonesPerTeam[zone.team] += 1;
    }
    if (zone.radius !== undefined && (!isFiniteNumber(zone.radius) || zone.radius <= 0)) {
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
        severity: "error",
      });
    }
  }
}

export function parseLevelDocument(input: unknown): LevelDocument {
  const diagnostics = validateLevel(input);
  const errors = diagnostics.filter((diagnostic) => diagnostic.severity === "error");
  if (errors.length > 0) {
    throw new Error(errors.map((diagnostic) => `${diagnostic.path}: ${diagnostic.message}`).join("\n"));
  }
  return input as LevelDocument;
}

export function serializeLevelDocument(level: LevelDocument): string {
  parseLevelDocument(level);
  return `${JSON.stringify(level, null, 2)}\n`;
}

export function cloneLevelDocument(level: LevelDocument): LevelDocument {
  return JSON.parse(serializeLevelDocument(level)) as LevelDocument;
}

export function levelObjectLabel(type: LevelObjectType): string {
  switch (type) {
    case "tire-stack": return "Tire Stack";
    case "fire-barrel": return "Fire Barrel";
    case "explosive-barrel": return "Explosive Barrel";
    case "smoke-zone": return "Smoke generator";
    case "alarm-zone": return "Alarm";
    case "stash": return "Stash";
    case "warning-light": return "Warning Light";
    case "cover-panel": return "Cover Panel";
    case "fence": return "Chain-link fence";
    case "fence-gate": return "Chain-link gate";
    case "trash-bag": return "Trash bag";
    case "oil-barrel": return "Oil barrel";
        case "pawn-store": return "Pawn Store";
    case "bank": return "Bank";
    case "stairs": return "Stairs";
    case "shipping-container": return "Shipping Container";
    case "sedan": return "Sedan";
    case "minivan": return "Minivan";
    case "minibus": return "Minibus";
    case "signpost": return "Signpost";
    case "tarp-crates": return "Tarp Crates";
    case "roadblock": return "Roadblock";
    case "concrete-wall": return "Concrete Wall";
    case "graffiti-wall": return "Graffiti Wall";
    case "pallet": return "Pallet";
    case "forklift": return "Forklift";
    case "wall":
      return "Wall";
    case "shop":
      return "Shop";
    case "warehouse":
      return "Warehouse";
    case "tenement":
      return "Tenement / office";
    case "car":
      return "Car";
    case "street-light":
      return "Street light";
    case "crate":
      return "Crate";
    case "traffic-cone":
      return "Traffic cone";
    case "tree":
      return "Tree";
    case "bush":
      return "Bush";
    case "pavement":
      return "Pavement";
    case "dropped-kerb":
      return "Dropped kerb";
    default: {
      const unhandled: never = type;
      return unhandled;
    }
  }
}

export const LEVEL_DEFAULTS = {
  groundSize: GROUND_SIZE,
  seed: MAP_SEED,
  shopSize: SHOP_SIZE,
  carSize: CAR_SIZE,
  streetLightSize: STREET_LIGHT_SIZE,
  treeTrunkSize: TREE_TRUNK_SIZE,
  bushSize: BUSH_SIZE,
  coneSize: CONE_SIZE,
  defaultSpawnPoints: SPAWN_POINTS,
  carBox,
  crateBox,
  shopBox,
  treeTrunkBox,
};
