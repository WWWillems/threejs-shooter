import * as THREE from "three";
import { bakedLightGLSL, useBakedLight } from "../core/bakedLight";

/**
 * Billboarded noise-cloud shader shared by the yard's smoke generators and
 * barrels (`WorldInteractions`) and by grenade clouds (`GrenadeClouds`).
 * `tintA`/`tintB` are the dark and light ends of the cloud's colour; `ambient`
 * is how much of it shows where no lamp reaches.
 */
const smokeVertex = `
  varying vec2 vUv;
  varying vec3 at;
  void main() {
    vUv = uv;
    vec4 world = modelMatrix * vec4(position, 1.0);
    at = world.xyz;
    gl_Position = projectionMatrix * viewMatrix * world;
  }`;
const smokeFragment = `
  varying vec2 vUv;
  varying vec3 at;
  uniform float opacity;
  uniform float time;
  uniform vec3 tintA;
  uniform vec3 tintB;
  uniform float ambient;
  ${bakedLightGLSL}
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
  }
  void main() {
    vec2 drift = vec2(time * .1, -time * .16);
    float billow = noise(vUv * 5.0 + drift) * .6 + noise(vUv * 11.0 + drift * 1.8) * .4;
    float edge = 1.0 - smoothstep(.18, .5, length(vUv - .5) + (billow - .5) * .16);
    // Soft where it touches the street: a flat picture would be cut off in a straight line.
    edge *= smoothstep(0.0, .45, at.y);
    vec3 light = vec3(1.0);
    #ifndef SELF_LIT
      // Smoke shines in the lamplight and is only a shape in the dark.
      vec2 street = streetUv(at.xz);
      light = vec3(ambient) + texture2D(streetBounce, street).rgb * 1.1 + texture2D(streetSpill, street).rgb * .12;
    #endif
    gl_FragColor = vec4(mix(tintA, tintB, billow) * light, edge * opacity * (.6 + billow * .4));
  }`;

/** The yard's grey-blue smoke. */
export const SMOKE_TINT = { a: new THREE.Color(0.19, 0.22, 0.24), b: new THREE.Color(0.39, 0.42, 0.43) };
/** Poison gas: a sickly yellow-green haze. */
export const GAS_TINT = { a: new THREE.Color(0.28, 0.36, 0.1), b: new THREE.Color(0.62, 0.72, 0.28) };
/** Molotov fire: deep ember red to bright flame orange. Drawn additively so it glows. */
export const FIRE_TINT = { a: new THREE.Color(0.12, 0.02, 0.0), b: new THREE.Color(1.1, 0.42, 0.03) };

export type SmokeMaterial = THREE.ShaderMaterial & {
  uniforms: {
    opacity: { value: number };
    time: { value: number };
    tintA: { value: THREE.Color };
    tintB: { value: THREE.Color };
    ambient: { value: number };
  };
};

export function createSmokeMaterial(
  tint: { a: THREE.Color; b: THREE.Color } = SMOKE_TINT,
  blending: THREE.Blending = THREE.NormalBlending,
  ambient = 0.3
): SmokeMaterial {
  const material = new THREE.ShaderMaterial({
    // Only fire is drawn additively, and it makes its own light.
    defines: blending === THREE.AdditiveBlending ? { SELF_LIT: "" } : {},
    vertexShader: smokeVertex,
    fragmentShader: smokeFragment,
    uniforms: {
      opacity: { value: 0 },
      time: { value: 0 },
      tintA: { value: tint.a.clone() },
      tintB: { value: tint.b.clone() },
      ambient: { value: ambient },
    },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending,
  }) as SmokeMaterial;
  useBakedLight(material);
  return material;
}
