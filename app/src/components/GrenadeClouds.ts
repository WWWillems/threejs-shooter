import * as THREE from "three";
import {
  CLOUD_EFFECTS,
  cloudObscures,
  type CloudKind,
  type CloudSnapshot,
} from "@threejs-shooter/shared";
import type { Replication } from "../net/Replication";
import { FIRE_TINT, GAS_TINT, SMOKE_TINT, createSmokeMaterial, type SmokeMaterial } from "./smokeShader";

interface CloudEffect {
  kind: CloudKind;
  root: THREE.Group;
  puffs: THREE.Mesh<THREE.PlaneGeometry, SmokeMaterial>[];
  /** Embers and firelight on the ground; only fire has them. */
  glow: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> | null;
  /** Newest server state, for the concealment test and the fade-out. */
  state: CloudSnapshot;
  /** Seconds since the cloud first appeared, for the fade-in. */
  age: number;
}

/** How each cloud kind is drawn. */
interface CloudLook {
  tint: { a: THREE.Color; b: THREE.Color };
  blending: THREE.Blending;
  /** Opacity once fully faded in. */
  peak: number;
  /** Horizontal spread of the puffs, as a fraction of the cloud radius, at fade-in start and end. */
  spread: [number, number];
  /** How high the puffs drift above the ground. */
  lift: number;
  /** How fast the puffs churn. */
  churn: number;
  /** How visible it is in the dark; gas hurts, so more than smoke. */
  ambient?: number;
  /** Does it burn on the ground? */
  glow: boolean;
}

const LOOKS: Record<CloudKind, CloudLook> = {
  // Smoke billows outwards after the pop; a wall you cannot see through.
  smoke: { tint: SMOKE_TINT, blending: THREE.NormalBlending, peak: 0.85, spread: [0.45, 0.7], lift: 1.9, churn: 0.1, glow: false },
  // Gas settles low and wide; a haze.
  gas: { tint: GAS_TINT, blending: THREE.NormalBlending, peak: 0.55, spread: [0.6, 0.6], lift: 1.1, churn: 0.1, glow: false, ambient: 0.5 },
  // Fire hugs the ground, flickers fast and lights it from below.
  fire: { tint: FIRE_TINT, blending: THREE.AdditiveBlending, peak: 0.2, spread: [0.5, 0.7], lift: 0.9, churn: 0.45, glow: true },
};

/** Firelight on the street reaches this many times further than the fire that burns you. */
const FIRELIGHT_REACH = 1.6;

const groundFireVertex = `
  varying vec2 at;
  void main() { at = position.xy * ${FIRELIGHT_REACH.toFixed(2)}; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
/** A ragged pool of burning fuel that ends where the damage does, and the light around it. */
const groundFireFragment = `
  uniform float strength;
  uniform float time;
  varying vec2 at;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
  }
  void main() {
    float r = length(at);
    float flames = noise(at * 5.0 + vec2(time * .4, -time * .7)) * .6 + noise(at * 12.0 - time * .9) * .4;
    float pool = 1.0 - smoothstep(.82, 1.02, r + (flames - .5) * .3);
    float light = pow(max(0.0, 1.0 - r / ${FIRELIGHT_REACH.toFixed(2)}), 2.0);
    // Mostly dark fuel with bright tongues in it; bright all over, it turns to cream.
    vec3 fire = mix(vec3(.2, .045, .002), vec3(1.5, .52, .05), smoothstep(.42, .78, flames));
    gl_FragColor = vec4((fire * pool * .75 + vec3(.2, .075, .012) * light) * strength, 1.0);
  }`;

const PUFFS_PER_CLOUD = 12;
/** Seconds to fade in after the grenade pops, and to thin out before it is gone. */
const FADE_IN = 0.6;
const FADE_OUT = 1.5;

/**
 * Presentation only: draws the smoke, gas and fire clouds the server keeps in
 * its snapshots. Clouds do not move, so the newest snapshot is read as-is
 * rather than interpolated. Also answers whether a smoke cloud sits between the
 * camera and a point, so nameplates behind it can be hidden.
 */
export class GrenadeClouds {
  private readonly effects = new Map<string, CloudEffect>();
  private readonly geometry = new THREE.PlaneGeometry(1, 1);
  private time = 0;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly replication: Replication,
    private readonly camera: THREE.Camera
  ) {}

  /** True when smoke hides `position` from the camera. */
  obscures(position: THREE.Vector3): boolean {
    for (const effect of this.effects.values()) {
      if (cloudObscures(this.camera.position, position, effect.state)) return true;
    }
    return false;
  }

  update(dt: number): void {
    this.time += dt;
    (window as unknown as { __cloudsDebug: unknown }).__cloudsDebug = { effects: this.effects, camera: this.camera, latest: this.replication.latest };
    this.sync(this.replication.latest?.clouds ?? []);

    for (const effect of this.effects.values()) {
      effect.age += dt;
      const { radius } = CLOUD_EFFECTS[effect.kind];
      const look = LOOKS[effect.kind];
      const fadeIn = Math.min(1, effect.age / FADE_IN);
      const fadeOut = Math.min(1, effect.state.remaining / FADE_OUT);
      const opacity = look.peak * fadeIn * fadeOut;
      const spread = radius * (look.spread[0] + (look.spread[1] - look.spread[0]) * fadeIn);

      effect.puffs.forEach((puff, i) => {
        const phase = (this.time * look.churn + i * 0.137) % 1;
        const angle = i * 2.399 + this.time * 0.04;
        const ring = 0.4 + 0.6 * ((i * 0.618) % 1);
        puff.position.set(
          Math.cos(angle) * spread * ring,
          0.7 + phase * look.lift,
          Math.sin(angle) * spread * ring
        );
        puff.scale.setScalar(radius * (0.9 + 0.35 * phase) * (0.6 + 0.4 * fadeIn));
        puff.quaternion.copy(this.camera.quaternion);
        puff.material.uniforms.time.value = this.time + i;
        puff.material.uniforms.opacity.value = opacity * (0.8 + 0.2 * Math.sin(phase * Math.PI));
      });

      if (effect.glow) {
        const flicker = 0.85 + 0.15 * Math.sin(this.time * 17 + effect.age * 3);
        effect.glow.material.uniforms.strength.value = fadeIn * fadeOut * flicker;
        effect.glow.material.uniforms.time.value = this.time;
        effect.glow.scale.setScalar(radius * FIRELIGHT_REACH * (0.7 + 0.3 * fadeIn));
      }
    }
  }

  /** Create effects for new clouds, adopt the newest state of known ones, drop the gone. */
  private sync(clouds: CloudSnapshot[]): void {
    const present = new Set<string>();
    for (const state of clouds) {
      present.add(state.id);
      const known = this.effects.get(state.id);
      if (known) {
        known.state = state;
        continue;
      }
      this.effects.set(state.id, this.createEffect(state));
    }
    for (const [id, effect] of this.effects) {
      if (present.has(id)) continue;
      this.scene.remove(effect.root);
      for (const puff of effect.puffs) puff.material.dispose();
      if (effect.glow) {
        effect.glow.geometry.dispose();
        effect.glow.material.dispose();
      }
      this.effects.delete(id);
    }
  }

  private createEffect(state: CloudSnapshot): CloudEffect {
    const root = new THREE.Group();
    root.position.set(state.position.x, state.position.y, state.position.z);
    const look = LOOKS[state.kind];
    const puffs: CloudEffect["puffs"] = [];
    for (let i = 0; i < PUFFS_PER_CLOUD; i++) {
      const puff = new THREE.Mesh(this.geometry, createSmokeMaterial(look.tint, look.blending, look.ambient));
      root.add(puff);
      puffs.push(puff);
    }

    let glow: CloudEffect["glow"] = null;
    if (look.glow) {
      glow = new THREE.Mesh(
        new THREE.PlaneGeometry(2, 2),
        new THREE.ShaderMaterial({
          uniforms: { strength: { value: 0 }, time: { value: 0 } },
          vertexShader: groundFireVertex, fragmentShader: groundFireFragment,
          transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
        })
      );
      glow.rotation.x = -Math.PI / 2;
      glow.position.y = 0.03;
      root.add(glow);
    }

    this.scene.add(root);
    return { kind: state.kind, root, puffs, glow, state, age: 0 };
  }
}
