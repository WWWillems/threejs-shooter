import { KERB_WIDTH } from '@threejs-shooter/shared';

/** Edge of a paving slab, metres. Pavements laid on whole metres get whole slabs. */
const FLAG = 1.5;

/**
 * What a kerb does to the street next to it: rain runs off the crown of the
 * road into the gutter and stays there, along with the dirt. Needs
 * `wetSurfaceGLSL` and `bakedLightGLSL`.
 */
export const gutterGLSL = `
  /** Metres to the nearest kerb, about 2 at most. */
  float kerbDistance(vec2 at) { return texture2D(streetContact, streetUv(at)).g; }
  /** 1 where water stands along the kerb. */
  float gutterWater(vec2 metres, float kerb) {
    float width = .1 + .75 * smoothstep(.36, .7, wetNoise(metres * .38 + 3.1)) + .16 * wetNoise(metres * 2.3);
    return 1.0 - smoothstep(width - .06, width + .05, kerb);
  }
  float gutterTone(vec2 metres, float kerb) {
    // A smoother strip of cement at the kerb, dark with silt against the stones.
    float strip = 1.0 - smoothstep(.36, .39, kerb);
    float joint = smoothstep(.022, .0, abs(kerb - .375));
    return mix(1.0, 1.3, strip) * (1.0 - .55 * joint) * mix(.34, 1.0, smoothstep(-.02, .22 + .12 * wetNoise(metres * 3.1), kerb));
  }
`;

/** The surface of pavements, shared by the slabs and their reflection. Needs `wetSurfaceGLSL`. */
export const pavingGLSL = `
  struct Paving {
    vec3 tone;
    float roughness;
    /** Slope of the surface along x and z. */
    vec2 tilt;
    /** 1 in standing water. */
    float water;
    float sheen;
  };
  /** Distance to the edge of a cell, and which cell. */
  vec3 pavingCell(vec2 at, vec2 size) {
    vec2 p = at / size, q = (.5 - abs(fract(p) - .5)) * size;
    return vec3(min(q.x, q.y), floor(p));
  }
  Paving pavingAt(vec3 at, vec3 facing, vec2 kerb) {
    Paving result;
    vec4 relief = wetRelief(at.xz * 1.3 + 7.0);
    float mottle = wetPatches(at.xz * .9 + 2.0);
    if (kerb.x >= 0.0) {
      // Granite kerb stones: paler than the slabs, worn round at the front, dirty at the foot.
      float stone = floor(kerb.y), along = fract(kerb.y);
      float joint = 1.0 - smoothstep(.006, .016, min(along, 1.0 - along));
      float back = smoothstep(${(KERB_WIDTH - .035).toFixed(3)}, ${(KERB_WIDTH - .012).toFixed(3)}, kerb.x);
      float grain = wetHash(floor(at.xz * 70.0) + floor(at.y * 70.0));
      float tone = (.5 + .26 * wetHash(vec2(stone, 4.7))) * (.72 + .5 * mottle) * (.86 + .28 * grain);
      // The bevel is scuffed bare by feet and tyres.
      tone *= 1.0 + .5 * smoothstep(.3, .6, facing.y) * smoothstep(.98, .8, facing.y);
      tone *= mix(.42, 1.0, smoothstep(.0, .11, at.y + .03 * mottle));
      result.tone = vec3(1.0, .985, .95) * tone * (1.0 - .72 * max(joint, back));
      result.roughness = mix(.42, .66, relief.z);
      result.tilt = relief.xy * .05 + (vec2(wetHash(vec2(stone, 1.0)), wetHash(vec2(stone, 2.0))) - .5) * .03;
      result.water = 0.0;
      result.sheen = 1.0 - .8 * max(joint, back);
      return result;
    }
    vec3 cell = pavingCell(at.xz, vec2(${FLAG.toFixed(2)}));
    float luck = wetHash(cell.yz + 3.3);
    // Some have been replaced by smaller ones, some have cracked across.
    vec3 small = pavingCell(at.xz, luck > .5 ? vec2(${(FLAG / 2).toFixed(2)}, ${FLAG.toFixed(2)}) : vec2(${FLAG.toFixed(2)}, ${(FLAG / 2).toFixed(2)}));
    float split = step(.74, wetHash(cell.yz + 11.0));
    vec3 flag = mix(cell, small, split);
    float ragged = (wetNoise(at.xz * 7.0) - .5) * .022;
    float joint = 1.0 - smoothstep(.010, .034, flag.x + ragged);
    float crack = relief.w * step(.55, wetHash(flag.yz + 23.0));
    float tone = (.23 + .17 * wetHash(flag.yz + 5.0)) * (.55 + .85 * mottle);
    // Old stains and trodden-in gum.
    tone *= 1.0 - .45 * smoothstep(.56, .74, wetNoise(at.xz * .55 + 21.0));
    vec2 gum = floor(at.xz * 5.0);
    vec2 blob = fract(at.xz * 5.0) - .5 - (vec2(wetHash(gum), wetHash(gum + 9.0)) - .5) * .7;
    tone *= 1.0 - .4 * step(.93, wetHash(gum + 31.0)) * smoothstep(.16, .11, length(blob));
    result.water = smoothstep(.55, .66, wetPatches(at.xz * .31 + 9.4)) * (1.0 - .5 * joint);
    tone *= (1.0 - .74 * joint) * (1.0 - .6 * crack) * mix(1.0, .55, result.water);
    // Moss keeps to the joints.
    result.tone = mix(vec3(.97, .985, 1.0), vec3(.8, .92, .66), joint * smoothstep(.45, .7, mottle)) * tone;
    result.roughness = mix(mix(.32, .6, relief.z), .13, result.water);
    vec2 settled = (vec2(wetHash(flag.yz), wetHash(flag.yz + 17.3)) - .5) * .035;
    result.tilt = relief.xy * mix(.055, .01, result.water) + settled * (1.0 - result.water);
    result.sheen = (.45 + 1.1 * wetHash(flag.yz + 41.0) * mottle + .25 * smoothstep(-.4, .8, relief.y)) * (1.0 - .85 * joint) * (1.0 - .6 * crack);
    return result;
  }
`;
