import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { pavementOf, Rng, solidColliders, type AABB, type MapLayout } from '@threejs-shooter/shared';
import { quadSheet, type Quad } from '../core/QuadSheet';
import type { BakeLamp, BakePanel } from '../core/streetBake';
import { REFLECTION_LAYER } from '../core/wetSurface';
import { LAMP_COLOR } from '../core/Scene';
import { WEATHERED } from '../core/wallGrime';
import { litWindows, panesOf } from './litWindows';
import { PAINTED, POSTERS, SIGNS, STREET_FIXTURES, WALL_LIGHTS, type OnWall, type Side } from './rivertonDressing';
import { streetArt, streetTexture, windowArt, windowTexture, type StreetArt, type WindowArt } from './streetAtlas';

/**
 * Everything that makes the street look lived in: painted ads, posters, signs,
 * lit windows, litter, wall lamps and cables. None of it is in the shared
 * collision map, so all of it is flat on a surface or out of reach overhead:
 * nothing here may look like it could stop a player or a bullet.
 */
export function addStreetDressing(scene: THREE.Scene, map: MapLayout): void {
  const walls = wallsOf(map);
  scene.add(
    paintedWalls(walls), posters(walls), streetLitter(map), lampGlow(walls),
    ...lampFixtures(walls), ...signs(walls), windows(litWindows(map)), cables(map), airConditioners(map),
  );
}

/** Light from the dressing, for the baked street lighting: none of it is a live light. */
export function dressingLight(map: MapLayout): { lamps: BakeLamp[]; panels: BakePanel[] } {
  const walls = wallsOf(map), color = new THREE.Color(LAMP_COLOR);
  return {
    lamps: place(walls, WALL_LIGHTS).map(({ centre, out, power = WALL_LIGHT_POWER }) => ({
      position: centre.addScaledVector(out, LAMP_REACH), angle: WALL_LIGHT_ANGLE, penumbra: 1, distance: 14, unlit: true,
      power: [color.r * power, color.g * power, color.b * power],
    })),
    panels: place(walls, SIGNS).map(({ centre, out, width, art }) => ({
      // A sign on a roof lights the street in front of it, not the roof.
      position: centre.addScaledVector(out, .3), facing: { x: out.x, z: out.z },
      glow: SIGN_GLOW[art] ?? [1, .3, .1], area: width * width / windowArt(art).aspect,
    })),
  };
}

const UP = THREE.Object3D.DEFAULT_UP;
const FACING: Record<Side, { out: THREE.Vector3; right: THREE.Vector3 }> = {
  south: { out: new THREE.Vector3(0, 0, 1), right: new THREE.Vector3(1, 0, 0) },
  east: { out: new THREE.Vector3(1, 0, 0), right: new THREE.Vector3(0, 0, -1) },
};

/** Average linear colour of the building textures: paint is applied relative to it. */
const WALL_COLOR = {
  brick: [.141, .109, .086], plaster: [.093, .094, .089], concrete: [.222, .203, .177], metal: [.119, .114, .104],
} as const;
type Wall = { box: AABB; color: readonly [number, number, number] };

function wallsOf(map: MapLayout): Map<string, Wall> {
  const metal = new Set([...map.buildings, ...map.props].filter(o => o.type === 'warehouse' || o.type === 'shipping-container').map(o => o.id));
  const concrete = new Set(map.props.filter(o => o.type.endsWith('-wall')).map(o => o.id));
  return new Map(solidColliders(map).map(({ box, tag }): [string, Wall] => {
    // Props number their parts; every wall here is the first.
    const id = tag.id.replace(/:0$/, '');
    const material = id === map.shop.id ? 'plaster' : metal.has(id) ? 'metal' : concrete.has(id) ? 'concrete' : 'brick';
    return [id, { box, color: WALL_COLOR[material] }];
  }));
}

/** Finds the spots on the walls; things on an object the level no longer has are left out. */
function place<T extends OnWall>(walls: Map<string, Wall>, things: readonly T[]) {
  return things.flatMap(thing => {
    const wall = walls.get(thing.on);
    if (!wall) return [];
    const { out, right } = FACING[thing.side], { min, max } = wall.box;
    const centre = new THREE.Vector3((min.x + max.x) / 2, min.y + thing.height, (min.z + max.z) / 2)
      .add(new THREE.Vector3(out.x * (max.x - min.x) / 2, 0, out.z * (max.z - min.z) / 2))
      .addScaledVector(right, thing.along ?? 0);
    return [{ ...thing, centre, out, right, color: wall.color }];
  });
}

// ------------------------------------------------------------- on the walls

/** Paint on old brick never covers it completely. */
const PAINT_STRENGTH = .62;

/**
 * Paint swaps the wall's average colour for its own by multiplying what is
 * already on screen, so the brickwork, the grime and every light and shadow
 * on the wall carry on through it at no extra cost.
 */
function paintedWalls(walls: Map<string, Wall>): THREE.Mesh {
  const quads = place(walls, PAINTED).map(({ centre, out, right, art, scale = 1, color, on }): Quad => {
    const { uv, size } = streetArt(art);
    // Containers have ridges that stand proud of their collision box.
    const proud = on.endsWith('container') ? .08 : .02;
    return {
      centre: centre.addScaledVector(out, proud), right, up: UP, size: [size[0] * scale, size[1] * scale], uv,
      tint: [PAINT_STRENGTH / color[0], PAINT_STRENGTH / color[1], PAINT_STRENGTH / color[2]],
    };
  });
  const mesh = quadSheet(quads, new THREE.ShaderMaterial({
    uniforms: { art: { value: streetTexture() } },
    vertexShader: `
      attribute vec3 color;
      varying vec2 at;
      varying vec3 strength;
      void main() { at = uv; strength = color; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `
      uniform sampler2D art;
      varying vec2 at;
      varying vec3 strength;
      void main() {
        vec4 paint = texture2D(art, at);
        gl_FragColor = vec4(mix(vec3(1.0), paint.rgb * strength, paint.a), 1.0);
      }`,
    ...onSurface, blending: THREE.CustomBlending, blendSrc: THREE.DstColorFactor, blendDst: THREE.ZeroFactor,
  }));
  mesh.name = 'Painted walls';
  mesh.renderOrder = -2;
  return mesh;
}

/** Shared by everything pasted onto something else. */
const onSurface = { transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 } as const;

const POSTER_ART: readonly StreetArt[] = ['poster-mayor', 'poster-fight', 'poster-wanted', 'poster-jazz', 'poster-film', 'poster-missing'];

function posters(walls: Map<string, Wall>): THREE.Mesh {
  const rng = new Rng(9);
  const quads = place(walls, POSTERS).flatMap(({ centre, out, right, count, first }) => Array.from({ length: count }, (_, i): Quad => {
    const { uv, size } = streetArt(POSTER_ART[(first + i) % POSTER_ART.length]);
    const lean = rng.range(-.07, .07), age = rng.range(.55, .95);
    return {
      centre: centre.clone().addScaledVector(out, .03).addScaledVector(right, (i - (count - 1) / 2) * .8 + rng.range(-.08, .08)).addScaledVector(UP, rng.range(-.14, .14)),
      right: right.clone().applyAxisAngle(out, lean), up: UP.clone().applyAxisAngle(out, lean),
      size: [size[0], size[1]], uv, tint: [age, age, age],
    };
  }));
  const mesh = quadSheet(quads, new THREE.MeshStandardMaterial({ map: streetTexture(), vertexColors: true, roughness: .8, ...onSurface }));
  mesh.name = 'Posters';
  mesh.receiveShadow = true;
  mesh.renderOrder = -3;
  return mesh;
}

// -------------------------------------------------------------- on the street

/** Height above the ground: under the mirror pass, so paper and paint get wet with what they lie on. */
const STREET_LEVEL = .006;

function streetLitter(map: MapLayout): THREE.Mesh {
  const rng = new Rng(map.seed + 47);
  const boxes = solidColliders(map).map(({ box }) => box);
  const clearance = (x: number, z: number) => Math.min(...boxes.map(({ min, max }) =>
    Math.hypot(Math.max(min.x - x, 0, x - max.x), Math.max(min.z - z, 0, z - max.z))));
  const bounds = new THREE.Box3();
  for (const { box } of map.walls) bounds.expandByPoint(new THREE.Vector3().copy(box.min)).expandByPoint(new THREE.Vector3().copy(box.max));

  const quads: Quad[] = [];
  const pavement = pavementOf(map);
  type Tone = number | readonly [number, number, number];
  /** False if the picture would hang over a kerb. */
  const lay = (art: StreetArt, x: number, z: number, turn: number, scale: number | readonly [number, number] = 1, tone: Tone = 1): boolean => {
    const { uv, size } = streetArt(art), [across, along] = typeof scale === 'number' ? [scale, scale] : scale;
    const quad = {
      size: [size[0] * across, size[1] * along] as const, uv, tint: typeof tone === 'number' ? [tone, tone, tone] as const : tone,
      right: new THREE.Vector3(Math.cos(turn), 0, Math.sin(turn)), up: new THREE.Vector3(Math.sin(turn), 0, -Math.cos(turn)),
    };
    const ground = pavement.heightAt(x, z);
    for (const [i, j] of [[-.5, -.5], [.5, -.5], [.5, .5], [-.5, .5]]) {
      const dx = i * quad.size[0], dy = j * quad.size[1];
      if (pavement.heightAt(x + quad.right.x * dx + quad.up.x * dy, z + quad.right.z * dx + quad.up.z * dy) !== ground) return false;
    }
    quads.push({ ...quad, centre: new THREE.Vector3(x, ground + STREET_LEVEL, z) });
    return true;
  };
  /** Drops `count` pictures at random where the nearest wall is between `near` and `far` metres off. */
  const scatter = (art: StreetArt, count: number, near: number, far: number, tone = 1, onRoad = false) => {
    for (let placed = 0, tries = 0; placed < count && tries < count * 60; tries++) {
      const x = rng.range(bounds.min.x, bounds.max.x), z = rng.range(bounds.min.z, bounds.max.z);
      const distance = clearance(x, z);
      if (distance < near || distance > far || (onRoad && pavement.heightAt(x, z) > 0)) continue;
      if (lay(art, x, z, rng.range(0, Math.PI * 2), rng.range(.8, 1.25), tone * rng.range(.75, 1))) placed++;
    }
  };
  // Repairs and stains first; rubbish lies on top of them. Everything is soaked, so darker than it was painted.
  scatter('patch', 12, 1.8, 20, .32, true);
  scatter('tar', 22, 1.4, 20, 1, true);
  scatter('oil', 16, 1, 5, 1, true);
  for (const { art, tone, scale, at } of STREET_FIXTURES) for (const [x, z, turn] of at) lay(art, x, z, turn, scale, tone);
  // Wind and feet sweep rubbish up against the walls.
  scatter('litter-street', 40, .7, 1.7, .75);
  scatter('litter-paper', 18, .8, 1.5, .55);
  scatter('newspaper', 16, .35, 1.2, .5);
  scatter('cardboard', 11, .6, 1.2, .5);
  for (const { position } of [...map.trees, ...map.bushes]) {
    for (let tries = 0; tries < 12; tries++) {
      if (lay('litter-leaves', position.x + rng.range(-.9, .9), position.z + rng.range(-.9, .9), rng.range(0, 6), rng.range(.6, 1.1))) break;
    }
  }

  const material = new THREE.MeshStandardMaterial({ map: streetTexture(), vertexColors: true, roughness: .92, ...onSurface });
  Object.assign(material.defines ??= {}, { STREET_GROUND: '' });
  const mesh = quadSheet(quads, material);
  mesh.name = 'Street litter';
  mesh.receiveShadow = true;
  // Before the reflection (0): water lies over all of this.
  mesh.renderOrder = -1;
  return mesh;
}

// ------------------------------------------------------------------- lights

const WALL_LIGHT_POWER = 75;
const WALL_LIGHT_ANGLE = 1.2;
/** How far a lamp stands off its wall. */
const LAMP_REACH = .55;
/** Irradiance of an unlit wall at night; the glow is added on top of it. */
const WALL_AMBIENT = 1.1;

/** The scallop of light a wall lamp throws on its own wall. */
function lampGlow(walls: Map<string, Wall>): THREE.Mesh {
  const color = new THREE.Color(LAMP_COLOR);
  const quads = place(walls, WALL_LIGHTS).map(({ centre, out, right, power = WALL_LIGHT_POWER, height }): Quad => {
    const drop = Math.min(height - .02, 5.4), rise = .35, width = 7;
    return {
      centre: centre.addScaledVector(out, .035).addScaledVector(UP, (rise - drop) / 2), right, up: UP,
      size: [width, drop + rise],
      // Metres from the lamp, not a place in a texture.
      uv: [-width / 2, -drop, width / 2, rise],
      tint: [color.r * power / WALL_AMBIENT, color.g * power / WALL_AMBIENT, color.b * power / WALL_AMBIENT],
    };
  });
  const mesh = quadSheet(quads, new THREE.ShaderMaterial({
    vertexShader: `
      attribute vec3 color;
      varying vec2 metres;
      varying vec3 power;
      void main() { metres = uv; power = color; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `
      varying vec2 metres;
      varying vec3 power;
      void main() {
        const float reach = ${LAMP_REACH.toFixed(2)};
        float squared = dot(metres, metres) + reach * reach;
        float down = -metres.y / sqrt(squared);
        float cone = smoothstep(${Math.cos(WALL_LIGHT_ANGLE).toFixed(4)}, .75, down);
        // The same lamp as in the baked light: inverse square, grazing the wall.
        float light = cone * reach / (squared * sqrt(squared)) * (1.0 - smoothstep(1.5, 3.5, abs(metres.x)));
        gl_FragColor = vec4(power * light, 1.0);
      }`,
    ...onSurface, blending: THREE.CustomBlending, blendSrc: THREE.DstColorFactor, blendDst: THREE.OneFactor,
  }));
  mesh.name = 'Wall lamp glow';
  mesh.renderOrder = -1;
  return mesh;
}

function lampFixtures(walls: Map<string, Wall>): THREE.Mesh[] {
  const metalwork: THREE.BufferGeometry[] = [], bulbs: THREE.BufferGeometry[] = [], mirrored: THREE.BufferGeometry[] = [];
  for (const { centre, out } of place(walls, WALL_LIGHTS)) {
    const lamp = centre.clone().addScaledVector(out, LAMP_REACH);
    // Swan-neck bracket over an enamel shade.
    metalwork.push(tube([centre.clone().addScaledVector(UP, .12), centre.clone().addScaledVector(out, .2).addScaledVector(UP, .42),
      lamp.clone().addScaledVector(UP, .4), lamp.clone().addScaledVector(UP, .16)], .022, 8, 5));
    metalwork.push(new THREE.CylinderGeometry(.05, .24, .17, 14, 1, true).translate(lamp.x, lamp.y + .09, lamp.z));
    bulbs.push(new THREE.SphereGeometry(.075, 10, 8).translate(lamp.x, lamp.y + .02, lamp.z));
    mirrored.push(new THREE.SphereGeometry(.11, 8, 6).translate(lamp.x, lamp.y, lamp.z));
  }
  if (!metalwork.length) return [];
  const color = new THREE.Color(LAMP_COLOR);
  const shades = new THREE.Mesh(merge(metalwork), new THREE.MeshStandardMaterial({ color: 0x1d2421, roughness: .5, metalness: .3, side: THREE.DoubleSide }));
  const glass = new THREE.Mesh(merge(bulbs), new THREE.MeshBasicMaterial({ color: color.clone().multiplyScalar(5) }));
  const glare = new THREE.Mesh(merge(mirrored), new THREE.MeshBasicMaterial({ color: color.clone().multiplyScalar(9), fog: false }));
  glare.layers.set(REFLECTION_LAYER);
  shades.name = 'Wall lamps'; glass.name = 'Wall lamp bulbs'; glare.name = 'Reflected wall lamps';
  return [shades, glass, glare];
}

const SIGN_GLOW: Partial<Record<WindowArt, readonly [number, number, number]>> = {
  'neon-bar': [1.3, .10, .04], 'neon-guns': [1.0, .10, .04], 'neon-hotel': [1.2, .34, .07], 'neon-market': [.5, .24, .07],
};
const SIGN_BRIGHTNESS = 1.9;

function signs(walls: Map<string, Wall>): THREE.Mesh[] {
  const boxes: THREE.BufferGeometry[] = [], quads: Quad[] = [];
  for (const { centre, out, right, side, art, width, off = .17 } of place(walls, SIGNS)) {
    const { uv, aspect } = windowArt(art), height = width / aspect, front = centre.clone().addScaledVector(out, off);
    const box = new THREE.BoxGeometry(width + .1, height + .1, .16);
    if (side === 'east') box.rotateY(Math.PI / 2);
    const middle = front.clone().addScaledVector(out, -.09);
    boxes.push(box.translate(middle.x, middle.y, middle.z));
    quads.push({ centre: front, right, up: UP, size: [width, height], uv, tint: [SIGN_BRIGHTNESS, SIGN_BRIGHTNESS, SIGN_BRIGHTNESS] });
  }
  if (!quads.length) return [];
  const casing = new THREE.Mesh(merge(boxes), new THREE.MeshStandardMaterial({ color: 0x15181a, roughness: .55, metalness: .4 }));
  casing.castShadow = casing.receiveShadow = true;
  casing.name = 'Sign casings';
  const faces = windows(quads);
  faces.name = 'Neon signs';
  return [casing, faces];
}

/** Lit from behind: they shine by themselves and take no light from the street. */
export function windows(quads: readonly Quad[]): THREE.Mesh {
  const mesh = quadSheet(quads, new THREE.MeshBasicMaterial({ map: windowTexture(), vertexColors: true }));
  mesh.name = 'Lit windows';
  return mesh;
}

// ----------------------------------------------------------------- overhead

/** Where wires are tied to a street lamp's crossarm, from the foot of its pole. */
const CROSSARM = [-.38, .38].map(x => new THREE.Vector3(x, 6.2, 0));
const LONGEST_SPAN = 31;
const LONGEST_DROP = 15;

/** Drooping wires from pole to pole and on to the nearest house, wherever the way is clear. */
function cables(map: MapLayout): THREE.Mesh {
  const houses = [...map.buildings.map(b => b.id), ...map.props.filter(p => p.type === 'bank' || p.type === 'pawn-store').map(p => `${p.id}:0`)];
  const boxes = solidColliders(map).filter(({ box, tag }) => box.max.y > 4 && !map.streetLights.some(light => light.id === tag.id));
  const poles = map.streetLights.map(({ position, rotation, scale }) => CROSSARM.map(end =>
    end.clone().multiplyScalar(scale).applyAxisAngle(UP, rotation).add(position)));
  const clear = (a: THREE.Vector3, b: THREE.Vector3, sag: number) => boxes.every(({ box }) => {
    for (let i = 1; i < 24; i++) {
      const t = i / 24, p = a.clone().lerp(b, t).addScaledVector(UP, -sag * 4 * t * (1 - t));
      if (p.x > box.min.x - .3 && p.x < box.max.x + .3 && p.z > box.min.z - .3 && p.z < box.max.z + .3 && p.y < box.max.y + .3) return false;
    }
    return true;
  });
  const wires: THREE.BufferGeometry[] = [];
  const hang = (a: THREE.Vector3, b: THREE.Vector3) => {
    const sag = a.distanceTo(b) * .045;
    const points = Array.from({ length: 13 }, (_, i) => a.clone().lerp(b, i / 12).addScaledVector(UP, -sag * 4 * (i / 12) * (1 - i / 12)));
    wires.push(tube(points, .017, 16, 3));
  };
  const strung = new Set<string>();
  poles.forEach((from, i) => {
    const neighbours = poles.map((to, j) => ({ to, j, span: from[0].distanceTo(to[0]) }))
      .filter(({ to, j, span }) => j !== i && span < LONGEST_SPAN && clear(from[0], to[0], span * .045))
      .sort((a, b) => a.span - b.span).slice(0, 2);
    for (const { to, j } of neighbours) {
      const line = [i, j].sort().join();
      if (!strung.has(line)) from.forEach((end, wire) => hang(end, to[wire]));
      strung.add(line);
    }
    // One service drop to the nearest wall, just under its roof.
    const drop = boxes.filter(({ tag }) => houses.includes(tag.id)).map(({ box: { min, max } }) => {
      const x = THREE.MathUtils.clamp(from[0].x, min.x + .6, max.x - .6), z = THREE.MathUtils.clamp(from[0].z, min.z + .6, max.z - .6);
      const west = Math.abs(from[0].x - x) > Math.abs(from[0].z - z);
      return new THREE.Vector3(west ? (from[0].x < x ? min.x : max.x) : x, Math.min(max.y - .5, 6.4), west ? z : (from[0].z < z ? min.z : max.z));
    }).sort((a, b) => a.distanceTo(from[0]) - b.distanceTo(from[0]))[0];
    if (drop && drop.distanceTo(from[0]) < LONGEST_DROP) hang(from[0], drop);
  });
  const mesh = new THREE.Mesh(wires.length ? merge(wires) : new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ color: 0x060607 }));
  mesh.name = 'Cables';
  return mesh;
}

/** Window units, only on the upper floors: at street level they would look like cover. */
function airConditioners(map: MapLayout): THREE.Mesh {
  const rng = new Rng(77), parts: THREE.BufferGeometry[] = [];
  for (const building of map.buildings) for (const { centre, right, scale } of panesOf(building.type, building)) {
    if (building.type !== 'tenement' || centre.y < 3 * scale || rng.next() > .22) continue;
    const turn = Math.atan2(-right.z, right.x);
    const at = centre.clone().addScaledVector(new THREE.Vector3().crossVectors(right, UP), .34 * scale).addScaledVector(UP, -.36 * scale);
    const put = (geometry: THREE.BufferGeometry, z: number) => parts.push(geometry.translate(0, 0, z).scale(scale, scale, scale).rotateY(turn).translate(at.x, at.y, at.z));
    put(new THREE.BoxGeometry(.8, .46, .62), 0);
    for (let i = 0; i < 5; i++) put(new THREE.BoxGeometry(.7, .03, .05).translate(0, -.16 + i * .08, 0), .32);
  }
  const material = new THREE.MeshStandardMaterial({ color: 0x5d5f58, roughness: .6, metalness: .3 });
  Object.assign(material.defines ??= {}, WEATHERED);
  const mesh = new THREE.Mesh(parts.length ? merge(parts) : new THREE.BufferGeometry(), material);
  mesh.name = 'Air conditioners';
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

function tube(points: THREE.Vector3[], radius: number, segments: number, sides: number): THREE.BufferGeometry {
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), segments, radius, sides);
}

function merge(geometries: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = mergeGeometries(geometries);
  for (const geometry of geometries) geometry.dispose();
  return merged;
}
