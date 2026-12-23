import * as THREE from 'three';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { DIRECTIONS, type SightHorizon } from './sightHorizon';

/** What is left of the light, and of the colour, where the player cannot see. */
const UNSEEN_LIGHT = .5, UNSEEN_COLOR = .5;

/**
 * Tone mapping and colour space (three's `OutputPass`), then the finish on that
 * final image: deeper shadows, a touch of cool in the blacks against warm
 * highlights, darker corners, and a little grain to break up banding in the dark
 * gradients. Kept subtle; the look comes from the lights and materials.
 *
 * It also dims what the player has no view of. The camera looks over walls the
 * player cannot, so this is what tells you where someone could be standing
 * unseen.
 *
 * One pass rather than a grade of its own behind `OutputPass`: every extra
 * full-screen pass goes through a multisampled buffer.
 */
export class GradedOutputPass extends OutputPass {
  private readonly horizon: THREE.DataTexture;
  private readonly reach = new Uint16Array(DIRECTIONS);
  private readonly sight = {
    tDepth: { value: null as THREE.Texture | null },
    horizon: { value: null as THREE.Texture | null },
    /** Screen and depth back to a place in the world. */
    toWorld: { value: new THREE.Matrix4() },
    /** Where the player stands, x and z. */
    eyes: { value: new THREE.Vector2() },
    /** 0 leaves the picture alone, 1 dims in full. */
    dimming: { value: 0 },
  };

  constructor() {
    super();
    // Last in line: nothing reads what it writes. Swapping would hand the next frame a buffer without depth.
    this.needsSwap = false;
    this.horizon = new THREE.DataTexture(this.reach, DIRECTIONS, 1, THREE.RedFormat, THREE.HalfFloatType);
    this.horizon.wrapS = THREE.RepeatWrapping;
    this.horizon.minFilter = this.horizon.magFilter = THREE.LinearFilter;
    this.sight.horizon.value = this.horizon;
    Object.assign(this.uniforms, this.sight);
    const source = this.material.fragmentShader;
    const end = source.lastIndexOf('}');
    this.material.name = 'Graded output';
    this.material.fragmentShader = source.slice(0, end).replace('void main() {', `
      uniform highp sampler2D tDepth;
      uniform highp sampler2D horizon;
      uniform mat4 toWorld;
      uniform vec2 eyes;
      uniform float dimming;
      float grain(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
      vec3 grade(vec3 color) {
        float luma = dot(color, vec3(.2126, .7152, .0722));
        color = max(color - .012, 0.0) * 1.02;
        color = mix(color, pow(color, vec3(1.22)) * 1.12, .8);
        color *= mix(vec3(1.0, .985, .97), vec3(1.05, 1.0, .93), smoothstep(.05, .45, luma));
        color *= mix(vec3(.96, .99, 1.05), vec3(1.0), smoothstep(0.0, .16, luma));
        vec2 fromCentre = (vUv - .5) * vec2(1.05, 1.0);
        color *= 1.0 - .45 * smoothstep(.35, .95, length(fromCentre));
        return color + (grain(gl_FragCoord.xy) - .5) * .014;
      }
      /** 0 in the player's view, 1 out of it, with a soft edge. */
      float unseen() {
        float depth = texture2D(tDepth, vUv).r;
        if (depth >= 1.0) return 0.0;
        vec4 place = toWorld * vec4(vec3(vUv, depth) * 2.0 - 1.0, 1.0);
        place /= place.w;
        vec2 away = place.xz - eyes;
        float distance = length(away), direction = atan(away.y, away.x) / 6.2831853 + .5, hidden = 0.0;
        for (int i = -2; i <= 2; i++) {
          float reach = texture2D(horizon, vec2(direction + float(i) * .0012, .5)).r;
          // The near side of the obstacle itself is in plain view.
          hidden += smoothstep(.2, .8, distance - reach);
        }
        // Nobody hides up there, and lit windows above a wall are what keeps the street warm.
        return hidden / 5.0 * (1.0 - smoothstep(2.6, 5.5, place.y));
      }
      void main() {`) + `
      gl_FragColor.rgb = grade(gl_FragColor.rgb);
      if (dimming > 0.0) {
        vec3 dim = mix(vec3(dot(gl_FragColor.rgb, vec3(.2126, .7152, .0722))), gl_FragColor.rgb, ${UNSEEN_COLOR.toFixed(2)}) * ${UNSEEN_LIGHT.toFixed(2)};
        gl_FragColor.rgb = mix(gl_FragColor.rgb, dim, unseen() * dimming);
      }
    }`;
  }

  /** Dim what lies past `horizon`, seen through `camera`; `strength` 0 turns it off. */
  setSight(camera: THREE.PerspectiveCamera, horizon: SightHorizon, strength: number): void {
    this.sight.dimming.value = strength;
    if (strength <= 0) return;
    horizon.distances.forEach((metres, i) => { this.reach[i] = THREE.DataUtils.toHalfFloat(metres); });
    this.horizon.needsUpdate = true;
    this.sight.eyes.value.set(horizon.from.x, horizon.from.z);
    camera.updateMatrixWorld(); // it may have moved since the last frame was drawn
    this.sight.toWorld.value.multiplyMatrices(camera.matrixWorld, camera.projectionMatrixInverse);
  }

  override render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget,
    ...rest: [number, boolean]): void {
    this.sight.tDepth.value = readBuffer.depthTexture;
    super.render(renderer, writeBuffer, readBuffer, ...rest);
  }
}
