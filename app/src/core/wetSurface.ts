import * as THREE from 'three';
import { bakeTile } from './bakedTile';

/** Edge of one repeat of the baked surface detail, metres. */
const DETAIL_TILE = 8;
const DETAIL_RESOLUTION = 1024;

/**
 * Objects on this layer exist only in the puddle reflections: bright stand-ins
 * for lamp bulbs, whose glass is too small and dim to leave a streak on its own.
 */
export const REFLECTION_LAYER = 1;

/** How much brighter than its light colour a bulb looks to the wet ground. */
const BULB_GLARE = 26;

/** A bulb the wet ground can see and the player cannot. */
export function reflectedBulb(color: THREE.ColorRepresentation, radius = .17): THREE.Mesh {
  const bulb = new THREE.Mesh(
    new THREE.SphereGeometry(radius, 10, 8),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(BULB_GLARE), fog: false })
  );
  bulb.name = 'Reflected bulb';
  bulb.layers.set(REFLECTION_LAYER);
  return bulb;
}

/**
 * The ground's fine relief as one tile: slope in RG, a roughness variation in
 * B, hairline cracks in A.
 */
export function bakeWetDetail(renderer: THREE.WebGLRenderer): THREE.Texture {
  return bakeTile(renderer, DETAIL_RESOLUTION, `
    float relief(vec2 t) {
      return tileLayers(t, vec2(26.0)) * .09 + tileLayers(t, vec2(72.0)) * .13 + tileNoise(t, vec2(190.0)) * .05;
    }
    void main() {
      const float metres = ${DETAIL_TILE.toFixed(1)};
      const float e = 1.0 / ${DETAIL_RESOLUTION.toFixed(1)};
      vec2 slope = vec2(relief(tile + vec2(e, 0.0)) - relief(tile - vec2(e, 0.0)),
                        relief(tile + vec2(0.0, e)) - relief(tile - vec2(0.0, e))) / (2.0 * e * metres);
      float crack = 1.0 - smoothstep(.002, .010, abs(tileLayers(tile, vec2(5.0)) - .5));
      crack *= smoothstep(.45, .6, tileNoise(tile + .37, vec2(3.0)));
      gl_FragColor = vec4(slope, tileLayers(tile, vec2(9.0)), crack);
    }`);
}

/**
 * The shape of the wet ground, shared by the asphalt and its reflection so
 * puddles, seams and glints line up. Positions are in metres on the ground.
 */
export const wetSurfaceGLSL = `
  uniform sampler2D wetDetail;
  float wetHash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
  }
  float wetNoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(wetHash(i), wetHash(i + vec2(1.0, 0.0)), f.x),
               mix(wetHash(i + vec2(0.0, 1.0)), wetHash(i + vec2(1.0)), f.x), f.y);
  }
  float wetPatches(vec2 p) {
    return wetNoise(p) * .54 + wetNoise(p * 2.03 + 5.0) * .3 + wetNoise(p * 4.1 + 11.0) * .16;
  }
  /** 0 on damp asphalt, 1 in standing water. */
  float wetPuddle(vec2 metres) {
    return smoothstep(.52, .67, wetPatches(metres * .23 + 1.7));
  }
  /** Relief of the asphalt: slope (xy), roughness variation (z), cracks (w). */
  vec4 wetRelief(vec2 metres) {
    // A second, turned and differently scaled read hides the repeat.
    vec4 near = texture2D(wetDetail, metres / ${DETAIL_TILE.toFixed(1)});
    vec2 turned = vec2(metres.x * .8 - metres.y * .6, metres.x * .6 + metres.y * .8);
    vec4 far = texture2D(wetDetail, turned / ${(DETAIL_TILE * 1.37).toFixed(2)} + .31);
    // Turn the second slope back into ground axes.
    far.xy = vec2(far.x * .8 + far.y * .6, -far.x * .6 + far.y * .8);
    return vec4((near.xy + far.xy) * .72, mix(near.z, far.z, .5), max(near.w, far.w * .6));
  }
  /** Rain rings and dirt swallow the faint sky before they swallow a lamp. */
  vec3 wetMirror(vec3 reflected) {
    return reflected * mix(.5, 1.0, smoothstep(.015, .16, dot(reflected, vec3(.2126, .7152, .0722))));
  }
  const float SLAB = 3.6;
  vec2 wetSlab(vec2 metres) { return floor(metres / SLAB); }
  float wetSeam(vec2 metres) {
    vec2 q = abs(fract(metres / SLAB) - .5) * SLAB;
    float edge = SLAB * .5 - max(q.x, q.y) + (wetNoise(metres * 2.0) - .5) * .05;
    float blur = fwidth(edge);
    return 1.0 - smoothstep(.012, .045 + blur, edge);
  }
`;
