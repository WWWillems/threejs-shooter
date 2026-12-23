import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

/**
 * Tone mapping and colour space (three's `OutputPass`), then the finish on that
 * final image: deeper shadows, a touch of cool in the blacks against warm
 * highlights, darker corners, and a little grain to break up banding in the dark
 * gradients. Kept subtle; the look comes from the lights and materials.
 *
 * One pass rather than a grade of its own behind `OutputPass`: every extra
 * full-screen pass goes through a multisampled buffer.
 */
export class GradedOutputPass extends OutputPass {
  constructor() {
    super();
    const source = this.material.fragmentShader;
    const end = source.lastIndexOf('}');
    this.material.name = 'Graded output';
    this.material.fragmentShader = source.slice(0, end).replace('void main() {', `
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
      void main() {`) + `
      gl_FragColor.rgb = grade(gl_FragColor.rgb);
    }`;
  }
}
