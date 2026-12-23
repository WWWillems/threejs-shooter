import * as THREE from 'three';
import { bakeTile } from './bakedTile';

/** Edge of one repeat of the grime, metres. Taller than any wall, so it never visibly repeats upwards. */
const GRIME_TILE = 10;

/**
 * Give a material this define to have it weathered in the game: uneven tone,
 * rain streaks, damp at its foot, tar and standing water on its roof. It is
 * laid down in world space, so walls that share a texture all age differently
 * and no model needs to know about it.
 */
export const WEATHERED = { STREET_GRIME: '' };

/** Tone in R, dirty runs in G, pale lime runs in B, pits and chips in A. */
export function bakeGrime(renderer: THREE.WebGLRenderer): THREE.Texture {
  return bakeTile(renderer, 1024, `
    float runs(vec2 t, float seed) {
      // Rain runs straight down: narrow across the wall, metres long down it.
      float thin = tileNoise(t + seed, vec2(110.0, 3.0));
      float wide = tileNoise(t + seed * 1.7, vec2(34.0, 2.0));
      return smoothstep(.52, .86, thin * .5 + wide * .5) * smoothstep(.3, .65, tileNoise(t + seed * .3, vec2(7.0, 4.0)));
    }
    void main() {
      float tone = tileLayers(tile, vec2(5.0));
      float pits = smoothstep(.70, .78, tileNoise(tile, vec2(150.0))) * smoothstep(.5, .7, tileLayers(tile + .4, vec2(9.0)));
      gl_FragColor = vec4(tone, runs(tile, .13), runs(tile, .57), pits);
    }`);
}

export const wallGrimeGLSL = `
  uniform sampler2D streetGrime;
  /** Weathers the colour of a surface at a place in the world; returns how wet it is. */
  float weather(inout vec3 color, vec3 at, vec3 facing) {
    if (facing.y > .6) {
      vec4 grime = texture2D(streetGrime, at.xz / ${GRIME_TILE.toFixed(1)});
      // Flat roofs are tarred and hold water. Lower tops are ledges and kerbs: only dirty.
      float roof = smoothstep(3.6, 4.4, at.y);
      float pool = smoothstep(.5, .62, grime.r) * roof;
      vec3 tar = vec3(.030, .030, .032) * (.6 + 1.1 * grime.r);
      color = mix(color * mix(.62, 1.05, grime.r), mix(color * .3, tar, .75), roof) * mix(1.0, .6, pool);
      return pool;
    }
    // Along whichever way the wall runs; the offset keeps two walls of a corner apart.
    vec2 on = vec2(abs(facing.x) > .6 ? at.z + 37.3 : at.x, at.y);
    vec4 grime = texture2D(streetGrime, on / ${GRIME_TILE.toFixed(1)});
    color *= mix(.48, 1.42, smoothstep(.25, .75, grime.r));
    color *= 1.0 - .62 * grime.g;
    color = mix(color, vec3(.24, .22, .19), .20 * grime.b);
    color *= 1.0 - .45 * grime.a;
    // Splashed and mossy where the wall meets the street.
    float foot = 1.0 - smoothstep(0.0, .35 + 1.5 * grime.r, at.y);
    color *= mix(vec3(1.0), vec3(.44, .48, .40), foot);
    return max(foot * .5, grime.g * .4);
  }
`;
