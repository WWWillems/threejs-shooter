import * as THREE from 'three';
import { CLOUD_EFFECTS, GRENADE } from '@threejs-shooter/shared';
import { streetArt, streetTexture } from '../environment/streetAtlas';

type Rgb = readonly [number, number, number];

/** What a detonation looks like. Every length is in metres and every time in seconds. */
export interface BlastLook {
  /** How far the dust rolls: the reach of the blast, so players can read it. */
  radius: number;
  flash: { size: number; life: number; color: Rgb };
  light: { color: number; intensity: number; life: number };
  fire: number;
  smoke: number;
  dust: number;
  sparks: number;
  /** Fire that splashes sideways instead of rising in a ball. */
  low?: boolean;
  scorch?: boolean;
}

export const FRAG_BLAST: BlastLook = {
  radius: GRENADE.blastRadius, flash: { size: 8, life: .13, color: [7, 4.4, 2.1] }, light: { color: 0xffa050, intensity: 700, life: .45 },
  fire: 22, smoke: 14, dust: 40, sparks: 60, scorch: true,
};
export const FLASH_BLAST: BlastLook = {
  radius: 2.5, flash: { size: 13, life: .26, color: [9, 9, 8.4] }, light: { color: 0xfff4dc, intensity: 1500, life: .4 },
  fire: 0, smoke: 5, dust: 8, sparks: 20,
};
export const MOLOTOV_BLAST: BlastLook = {
  radius: CLOUD_EFFECTS.fire.radius, flash: { size: 4, life: .12, color: [3, 1.4, .4] }, light: { color: 0xff7a28, intensity: 220, life: .6 },
  fire: 14, smoke: 3, dust: 0, sparks: 22, low: true, scorch: true,
};

const PUFFS = 320, SPARKS = 256, SCORCHES = 12, LIGHTS = 3;
/** Smoke of a blast thins out fast: only smoke grenades may hide anyone. */
const SMOKE_LIFE = 1.5;
const SCORCH_LIFE = 45;
const SCORCH_LEVEL = .0075;

const time = { value: 0 };

const puffVertex = `
  attribute vec4 origin;   // xyz, born
  attribute vec4 motion;   // velocity, life
  attribute vec4 shape;    // size at birth and death, heat, seed
  attribute vec3 glow;     // set for a flash, zero for fire, smoke and dust
  uniform float time;
  varying vec2 at;
  varying float age;
  varying float heat;
  varying float seed;
  varying float height;
  varying float lift;
  varying vec3 flash;
  void main() {
    age = (time - origin.w) / motion.w;
    at = position.xy * 2.0; heat = shape.z; seed = shape.w; flash = glow;
    if (age < 0.0 || age >= 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
    float t = time - origin.w;
    // The air stops everything quickly; what is left of the heat then rises.
    vec3 centre = origin.xyz + motion.xyz * (1.0 - exp(-t * 4.5)) / 4.5;
    centre.y += t * t * .5 * heat;
    float size = mix(shape.x, shape.y, 1.0 - pow(1.0 - age, 2.5));
    float turn = seed * 40.0 + t * (fract(seed * 7.0) - .5);
    vec2 corner = mat2(cos(turn), sin(turn), -sin(turn), cos(turn)) * position.xy * size;
    vec3 world = centre + vec3(corner, 0.0) * mat3(viewMatrix);
    height = world.y; lift = corner.y / size;
    vec4 view = viewMatrix * vec4(world, 1.0);
    // Slide a flash towards the eye: it looks the same, but the street no longer cuts it in half.
    if (glow.r > 0.0) view.xyz *= 1.0 - size * .6 / length(view.xyz);
    gl_Position = projectionMatrix * view;
  }`;

const puffFragment = `
  varying vec2 at;
  varying float age;
  varying float heat;
  varying float seed;
  varying float height;
  varying float lift;
  varying vec3 flash;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
  }
  void main() {
    float r = length(at);
    if (flash.r > 0.0) {
      // Light in the lens, not a thing: brightest in the middle, fading as a square.
      float beam = pow(max(0.0, 1.0 - r), 2.6) * pow(1.0 - age, 1.5);
      gl_FragColor = vec4(flash * beam, 0.0);
      return;
    }
    vec2 p = at * 1.7 + seed * 91.0;
    float billow = noise(p) * .55 + noise(p * 2.3 + age * 1.5) * .3 + noise(p * 5.1 - age) * .15;
    // The edge is eaten away as the puff ages, so it tears apart instead of fading like a disc.
    float body = smoothstep(.0, .5, 1.0 - r - billow * .6 - age * age * .3);
    // A flat picture would be cut off in a straight line where it meets the street.
    body *= smoothstep(0.0, .5, height);
    // Cools from the outside in: the dark parts of the billow go out first.
    float temperature = clamp(heat * (1.5 - age * 2.6) - r * .45 + (billow - .5) * 1.3, 0.0, 1.0) * step(.4, heat);
    vec3 fire = mix(vec3(.20, .018, .0), vec3(2.6, .72, .07), smoothstep(.08, .6, temperature));
    fire = mix(fire, vec3(6.0, 3.3, .95), smoothstep(.6, 1.0, temperature)) * smoothstep(0.0, .2, temperature);
    float burning = smoothstep(.1, .8, temperature);
    // Dust (no heat) hangs thin and low; soot is thick enough to see the fire die in.
    float cover = body * (heat > 0.0 ? .6 : .34) * (1.0 - smoothstep(.4, 1.0, age));
    // Lighter on top, and no two puffs alike, or many of them add up to one flat grey.
    vec3 soot = mix(vec3(.010, .009, .009), vec3(.105, .088, .070), billow) * (.8 + 1.1 * lift)
      * mix(.45, 1.5, fract(seed * 13.0)) * (1.0 + 2.0 * (1.0 - age));
    gl_FragColor = vec4((soot * (1.0 - burning) + fire) * cover, cover * (1.0 - .6 * burning));
  }`;

const sparkVertex = `
  attribute vec4 origin;
  attribute vec4 motion;
  uniform float time;
  varying float along;
  varying float fade;
  void main() {
    float t = time - origin.w, age = t / motion.w;
    along = position.x + .5; fade = 1.0 - age;
    if (age < 0.0 || age >= 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
    vec3 speed = motion.xyz * exp(-t * 1.6);
    vec3 head = origin.xyz + motion.xyz * (1.0 - exp(-t * 1.6)) / 1.6 - vec3(0.0, 4.9 * t * t, 0.0);
    speed.y -= 9.8 * t;
    head.y = max(head.y, .03);
    // A streak as long as the spark flies in a fiftieth of a second.
    vec4 front = viewMatrix * vec4(head, 1.0), back = viewMatrix * vec4(head - speed * .02 * min(1.0, t * 50.0), 1.0);
    vec2 way = front.xy - back.xy, side = normalize(vec2(-way.y, way.x) + 1e-5);
    vec4 view = mix(back, front, along);
    view.xy += side * position.y * .045;
    gl_Position = projectionMatrix * view;
  }`;

const sparkFragment = `
  uniform vec3 color;
  varying float along;
  varying float fade;
  void main() { gl_FragColor = vec4(color * along * along * fade * fade, 0.0); }`;

const scorchVertex = `
  attribute float born;
  uniform float time;
  varying vec2 at;
  varying float fade;
  void main() {
    at = uv;
    fade = smoothstep(0.0, .15, time - born) * (1.0 - smoothstep(${(SCORCH_LIFE * .7).toFixed(1)}, ${SCORCH_LIFE.toFixed(1)}, time - born));
    gl_Position = projectionMatrix * viewMatrix * instanceMatrix * vec4(position, 1.0);
  }`;

const scorchFragment = `
  uniform sampler2D art;
  uniform vec4 cell;
  varying vec2 at;
  varying float fade;
  void main() { gl_FragColor = vec4(vec3(.004), texture2D(art, mix(cell.xy, cell.zw, at)).a * fade * .92); }`;

/** Adds its own light and covers what is behind it in one go, so fire can cool into smoke. */
const glowAndCover = {
  transparent: true, depthWrite: false, blending: THREE.CustomBlending,
  blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
} as const;

/**
 * Detonations, purely for show. Particles are laid out once when something
 * goes off and flown by the graphics card from then on; the buffers are fixed
 * rings, so a grenade costs no allocations and three draw calls however many
 * go off together.
 */
export class BlastEffects {
  private readonly puffs = new ParticleRing(PUFFS, { origin: 4, motion: 4, shape: 4, glow: 3 }, puffVertex, puffFragment);
  private readonly sparks = new ParticleRing(SPARKS, { origin: 4, motion: 4 }, sparkVertex, sparkFragment, { color: { value: new THREE.Color(9, 4.4, 1.3) } });
  private readonly scorches: THREE.InstancedMesh;
  private readonly lights: { light: THREE.PointLight; born: number; life: number; intensity: number }[] = [];
  private nextLight = 0;
  private nextScorch = 0;

  constructor(scene: THREE.Scene, private readonly groundAt: (x: number, z: number) => number = () => 0) {
    this.scorches = scorchMarks();
    scene.add(this.puffs.mesh, this.sparks.mesh, this.scorches);
    for (let i = 0; i < LIGHTS; i++) {
      const light = new THREE.PointLight(0xffffff, 0, 18, 2);
      scene.add(light);
      this.lights.push({ light, born: -1, life: 1, intensity: 0 });
    }
  }

  spawn(at: THREE.Vector3, look: BlastLook): void {
    const now = time.value;
    const ground = Math.max(.05, at.y - .1);
    const { radius, flash } = look;
    const puff = (origin: Rgb, velocity: Rgb, life: number, from: number, to: number, heat: number, glow: Rgb = [0, 0, 0], delay = 0) =>
      this.puffs.add(life + delay, { origin: [...origin, now + delay], motion: [...velocity, life], shape: [from, to, heat, Math.random()], glow });

    // Drawn in this order: the fire has to burn in front of its own smoke.
    for (let i = 0; i < look.dust; i++) {
      // Slowed by the air to a stop at the edge of the blast.
      const turn = (i + Math.random()) / look.dust * Math.PI * 2, reach = radius * 4.5 * random(.72, .95);
      puff([at.x, ground + .25, at.z], [Math.cos(turn) * reach, random(.1, .8), Math.sin(turn) * reach], random(.6, 1.1), 1, random(2.2, 3.4), 0);
    }
    for (let i = 0; i < look.smoke; i++) {
      const turn = Math.random() * Math.PI * 2, speed = random(1, 8);
      puff([at.x, at.y + .5, at.z], [Math.cos(turn) * speed, random(2, 14) * (1.2 - speed / 10), Math.sin(turn) * speed],
        random(.6, 1) * SMOKE_LIFE, random(1, 1.6), random(2.2, 3.8), random(.1, .35), undefined, random(.06, .28));
    }
    for (let i = 0; i < look.fire; i++) {
      const turn = Math.random() * Math.PI * 2, out = Math.sqrt(Math.random());
      const speed = look.low ? radius * 3.6 * out : 8.5 * out, rise = look.low ? random(.5, 2.5) : random(1, 10) * (1.1 - out * .6);
      puff([at.x, at.y + .25, at.z], [Math.cos(turn) * speed, rise, Math.sin(turn) * speed],
        random(.45, .95), random(.7, 1.2), look.low ? random(1.3, 2) : random(2.2, 3.8), random(.75, 1.05));
    }
    puff([at.x, at.y + .4, at.z], [0, 0, 0], flash.life, flash.size, flash.size * 1.15, 0, flash.color);
    for (let i = 0; i < look.sparks; i++) {
      const turn = Math.random() * Math.PI * 2, tilt = random(.1, 1.4), speed = random(5, 17);
      const life = random(.35, 1);
      this.sparks.add(life, {
        origin: [at.x, at.y + .15, at.z, now],
        motion: [Math.cos(turn) * Math.cos(tilt) * speed, Math.sin(tilt) * speed * .8, Math.sin(turn) * Math.cos(tilt) * speed, life],
      });
    }
    this.shine(at, look.light);
    if (look.scorch && at.y < 1) this.burn(at, radius);
  }

  update(dt: number): void {
    time.value += dt;
    this.puffs.sync();
    this.sparks.sync();
    for (const { light, born, life, intensity } of this.lights) {
      const left = 1 - (time.value - born) / life;
      light.intensity = born >= 0 && left > 0 ? intensity * left ** 2.5 : 0;
    }
  }

  private shine(at: THREE.Vector3, { color, intensity, life }: BlastLook['light']): void {
    const slot = this.lights[this.nextLight++ % LIGHTS];
    slot.light.color.setHex(color);
    // High enough to light the tops of nearby walls and not burn a hole in the street.
    slot.light.position.set(at.x, at.y + 1.6, at.z);
    Object.assign(slot, { born: time.value, life, intensity });
  }

  private burn(at: THREE.Vector3, radius: number): void {
    const slot = this.nextScorch++ % SCORCHES, size = radius * random(.85, 1.05);
    this.scorches.setMatrixAt(slot, new THREE.Matrix4().compose(
      new THREE.Vector3(at.x, this.groundAt(at.x, at.z) + SCORCH_LEVEL, at.z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, random(0, Math.PI * 2))),
      new THREE.Vector3(size, size, 1)
    ));
    this.scorches.instanceMatrix.needsUpdate = true;
    const born = this.scorches.geometry.getAttribute('born');
    born.setX(slot, time.value);
    born.needsUpdate = true;
  }
}

/** A fixed number of instanced quads that are overwritten oldest first. */
class ParticleRing<Attribute extends string> {
  readonly mesh: THREE.Mesh;
  private readonly attributes: Record<Attribute, THREE.InstancedBufferAttribute>;
  private next = 0;
  /** Drawn, but empty, for the first moments: compiling at the first blast would make that one stutter. */
  private busyUntil = time.value + .5;

  constructor(private readonly capacity: number, sizes: Record<Attribute, number>, vertexShader: string, fragmentShader: string, uniforms: Record<string, THREE.IUniform> = {}) {
    const quad = new THREE.PlaneGeometry(1, 1), geometry = new THREE.InstancedBufferGeometry();
    geometry.index = quad.index;
    geometry.setAttribute('position', quad.getAttribute('position'));
    geometry.instanceCount = capacity;
    this.attributes = {} as typeof this.attributes;
    for (const name of Object.keys(sizes) as Attribute[]) {
      const attribute = new THREE.InstancedBufferAttribute(new Float32Array(capacity * sizes[name]), sizes[name]);
      attribute.setUsage(THREE.DynamicDrawUsage);
      // Long dead, so an unused slot is never drawn.
      if (name === 'origin') attribute.array.fill(-1000);
      if (name === 'motion') attribute.array.fill(1);
      geometry.setAttribute(name, this.attributes[name] = attribute);
    }
    this.mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({ vertexShader, fragmentShader, uniforms: { time, ...uniforms }, side: THREE.DoubleSide, ...glowAndCover }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
  }

  add(life: number, values: Record<Attribute, readonly number[]>): void {
    const slot = this.next++ % this.capacity;
    for (const name of Object.keys(values) as Attribute[]) {
      const attribute = this.attributes[name];
      attribute.array.set(values[name], slot * attribute.itemSize);
      attribute.needsUpdate = true;
    }
    this.busyUntil = Math.max(this.busyUntil, time.value + life);
  }

  /** Nothing in the air costs nothing. */
  sync(): void {
    this.mesh.visible = time.value < this.busyUntil;
  }
}

function scorchMarks(): THREE.InstancedMesh {
  const geometry = new THREE.PlaneGeometry(1, 1);
  geometry.setAttribute('born', new THREE.InstancedBufferAttribute(new Float32Array(SCORCHES).fill(-SCORCH_LIFE * 2), 1));
  const marks = new THREE.InstancedMesh(geometry, new THREE.ShaderMaterial({
    vertexShader: scorchVertex, fragmentShader: scorchFragment,
    uniforms: { time, art: { value: streetTexture() }, cell: { value: new THREE.Vector4(...streetArt('scorch').uv) } },
    transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  }), SCORCHES);
  marks.name = 'Scorch marks';
  marks.frustumCulled = false;
  // With the litter, under the water on the street.
  marks.renderOrder = -1;
  return marks;
}

const random = (low: number, high: number): number => low + Math.random() * (high - low);
