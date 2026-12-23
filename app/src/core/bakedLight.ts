import * as THREE from 'three';
import { pavementOf, solidColliders, type MapLayout, type PropSpec } from '@threejs-shooter/shared';
import { LAMP_ANGLE, LAMP_COLOR, LAMP_DISTANCE, LAMP_INTENSITY, LAMP_PENUMBRA, MOON_DIRECTION } from './Scene';
import { bakeKerbDistance, bakeStreet, type BakeLamp, type BakePanel } from './streetBake';
import { bakeGrime, wallGrimeGLSL } from './wallGrime';

/** Edge of the baked square, metres: the yard plus a margin. */
const SIZE = 96;
/** Where a street lamp's light sits from the foot of its pole; see `StreetLight`. */
const LAMP_OFFSET = new THREE.Vector3(1.4, 5.9, 0);
/** Radiance of the lit windows, `district-window` in the Blender script. */
const WINDOW_GLOW = [.96, .576, .24] as const;
/** Half the depth of the buildings with lit shop windows on their -Z side. */
const SHOP_FRONTS: Partial<Record<PropSpec['type'], number>> = { bank: 4, 'pawn-store': 3.5 };
/** Lamps left on by the parked vehicles, as painted on their models: a pair each, at x to either side. */
const VEHICLE_LAMPS: Partial<Record<PropSpec['type'], { x: number; y: number; z: number; glow: readonly [number, number, number]; beam?: number }[]>> = {
  sedan: [{ x: .69, y: .8, z: 2.2, glow: [2.2, .16, .07] }],
  minivan: [{ x: .68, y: .82, z: -2.3, glow: [130, 84, 44], beam: 6 }],
};

/** Edge light on players, and the light they carry with them; linear radiance. */
const PLAYER_RIM = 'vec3(.075, .095, .12)';
const PLAYER_FILL = 'vec3(.075, .08, .09)';
const TOWARDS_MOON = `normalize(vec3(${MOON_DIRECTION.toArray().map(n => n.toFixed(1)).join(', ')}))`;

/**
 * Give a material this define when it is glossy, like wet car paint and glass:
 * it then mirrors the lamplit street below it and the sky above.
 */
export const GLOSSY = { STREET_GLOSS: '' };
/** The night as glossy things mirror it, linear: overhead and at the horizon. Brighter than `NightSky`, for shape. */
const MIRRORED_SKY = 'mix(vec3(.24, .27, .32), vec3(.11, .135, .175), saturate(mirrored.y * 1.4))';

const uniforms = {
  streetContact: { value: new THREE.Texture() },
  streetSpill: { value: new THREE.Texture() },
  streetBounce: { value: new THREE.Texture() },
  streetGrime: { value: new THREE.Texture() },
};

/** Reads of the bake by world position; needs `useBakedLight` for its uniforms. */
export const bakedLightGLSL = `
  // Open sky in R, metres to the nearest kerb in G.
  uniform sampler2D streetContact;
  uniform sampler2D streetSpill;
  uniform sampler2D streetBounce;
  vec2 streetUv(vec2 metres) { return metres / ${SIZE.toFixed(1)} + .5; }
  /** Position in the world of the fragment being shaded. */
  vec3 streetPosition(vec3 viewPosition) { return cameraPosition - viewPosition * mat3(viewMatrix); }
`;

export function useBakedLight(shader: { uniforms: Record<string, THREE.IUniform> }): void {
  Object.assign(shader.uniforms, uniforms);
}

/**
 * Bakes the light of the map's street lamps and shop windows, and of its `dressing`, and makes every standard material in the game
 * receive it. Call before the first render: it changes how they compile.
 *
 * The live lights are few and know nothing of the light that comes off the
 * street or of the corners it does not reach, which is why walls and props
 * looked pasted onto the ground.
 */
export function installBakedLight(
  map: MapLayout, renderer: THREE.WebGLRenderer, dressing: { lamps: BakeLamp[]; panels: BakePanel[] }
): void {
  const bake = bakeStreet(
    solidColliders(map).map(collider => collider.box), [...streetLamps(map), ...dressing.lamps],
    [...map.props.flatMap(shopWindows), ...map.props.flatMap(vehicleLamps), ...dressing.panels], SIZE
  );
  uniforms.streetContact.value = dataTexture([bake.contact.data, bakeKerbDistance(pavementOf(map), SIZE)], bake.contact.resolution);
  uniforms.streetSpill.value = dataTexture(channels(bake.spill), bake.resolution);
  uniforms.streetBounce.value = dataTexture(channels(bake.bounce), bake.resolution);
  uniforms.streetGrime.value = bakeGrime(renderer);
  // On the prototype, so models that load later and cloned materials have it too.
  // Materials with a hook of their own (the ground) add the parts they need.
  THREE.MeshStandardMaterial.prototype.onBeforeCompile = receiveBakedLight;
}

export function receiveBakedLight(shader: THREE.WebGLProgramParametersWithUniforms): void {
  useBakedLight(shader);
  // Players are the only skinned things. three tells the vertex shader, not the fragment shader.
  const player = shader.skinning ? '#define STREET_PLAYER' : '';
  shader.fragmentShader = shader.fragmentShader.replace('void main() {', `${player}
    ${bakedLightGLSL}
    #ifdef STREET_GRIME
      ${wallGrimeGLSL}
    #endif
    void main() {`).replace(
    '#include <color_fragment>', `#include <color_fragment>
    #ifdef STREET_GRIME
      float wet = weather(diffuseColor.rgb, streetPosition(vViewPosition),
        inverseTransformDirection(normalize(vNormal), viewMatrix));
    #endif`
  ).replace(
    '#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
    #ifdef STREET_GRIME
      roughnessFactor = mix(roughnessFactor, .32, wet);
    #endif`
  ).replace(
    '#include <normal_fragment_maps>', `#include <normal_fragment_maps>
    #ifdef STREET_GLOSS
      // Edges thinner than a pixel count as rough, or their highlights break up into dots.
      vec3 bend = fwidth(normal);
      roughnessFactor = min(1.0, sqrt(roughnessFactor * roughnessFactor + dot(bend, bend) * .6));
    #endif`
  ).replace(
    '#include <lights_fragment_maps>', `#include <lights_fragment_maps>
    vec3 streetAt = streetPosition(vViewPosition);
    vec3 streetNormal = inverseTransformDirection(normal, viewMatrix);
    // Light off the street reaches what faces it: walls, legs, the undersides of things.
    irradiance += texture2D(streetBounce, streetUv(streetAt.xz + streetNormal.xz * .8)).rgb
      * (.5 - .5 * streetNormal.y) * exp(-max(streetAt.y, 0.0) * .4);
    #ifdef STREET_GROUND
      // Lies on the asphalt, so it gets the same light: see \`Ground\`.
      irradiance += texture2D(streetSpill, streetUv(streetAt.xz)).rgb + texture2D(streetBounce, streetUv(streetAt.xz)).rgb * .4;
    #endif`
  ).replace(
    '#include <aomap_fragment>', `#include <aomap_fragment>
    // Walls darken towards their foot and into corners. Tops look at the sky, whatever they stand on.
    float streetShade = mix(1.0, texture2D(streetContact, streetUv(streetAt.xz + streetNormal.xz * .35)).r,
      (1.0 - smoothstep(0.0, 2.6, streetAt.y)) * (1.0 - max(streetNormal.y, 0.0)));
    #ifdef STREET_GROUND
      streetShade = texture2D(streetContact, streetUv(streetAt.xz)).r;
    #endif
    #ifdef STREET_PLAYER
      // Players wear black on a black street. They keep their light in dark corners,
      // and the edge towards the moon catches a cool rim that draws their outline.
      streetShade = mix(1.0, streetShade, .3);
      float rim = pow(1.0 - saturate(dot(normal, geometryViewDir)), 1.8)
        * smoothstep(.1, .9, dot(streetNormal, ${TOWARDS_MOON}));
      reflectedLight.indirectDiffuse += rim * ${PLAYER_RIM} + diffuseColor.rgb * ${PLAYER_FILL};
    #endif
    #ifdef STREET_GLOSS
      // Smooth glass would show the studio lights of \`scene.environment\` and, as the camera sits
      // near its mirror angle, the moon: whole windows turned white.
      float tame = mix(.2, 1.0, smoothstep(.15, .4, roughnessFactor));
      reflectedLight.directSpecular *= tame;
      reflectedLight.indirectSpecular *= tame;
      vec3 mirrored = inverseTransformDirection(reflect(-geometryViewDir, normal), viewMatrix);
      // Where the reflection comes down on the street, and how much light that spot gives off.
      vec2 seen = streetAt.xz + mirrored.xz * min(max(streetAt.y, .2) / max(-mirrored.y, .05), 7.0);
      vec3 street = texture2D(streetBounce, streetUv(seen)).rgb * .8 + texture2D(streetSpill, streetUv(seen)).rgb * .1;
      float fresnel = .05 + .5 * pow(1.0 - saturate(dot(normal, geometryViewDir)), 3.0);
      reflectedLight.indirectSpecular += mix(${MIRRORED_SKY}, street, 1.0 - smoothstep(-.12, .05, mirrored.y))
        * fresnel * pow(1.0 - roughnessFactor, 1.5);
    #endif
    reflectedLight.indirectDiffuse *= streetShade;
    reflectedLight.indirectSpecular *= streetShade;
    reflectedLight.directDiffuse *= mix(1.0, streetShade, .4);`
  );
}

function streetLamps(map: MapLayout): BakeLamp[] {
  const color = new THREE.Color(LAMP_COLOR);
  return map.streetLights.map(({ position, rotation, scale }) => {
    const at = LAMP_OFFSET.clone().multiplyScalar(scale).applyAxisAngle(THREE.Object3D.DEFAULT_UP, rotation).add(position);
    return {
      position: at, angle: LAMP_ANGLE, penumbra: LAMP_PENUMBRA, distance: LAMP_DISTANCE,
      power: [color.r * LAMP_INTENSITY, color.g * LAMP_INTENSITY, color.b * LAMP_INTENSITY],
    };
  });
}

function shopWindows({ type, position, rotation, scale }: PropSpec): BakePanel[] {
  const depth = SHOP_FRONTS[type];
  if (depth === undefined) return [];
  // Two display windows, and the lit half of the floors above as two more.
  return [[-3, 1.4, 3.2], [3, 1.4, 3.2], [-2.5, 5.5, 4], [2.5, 5.5, 4]].map(([x, y, area]) => {
    const at = new THREE.Vector3(x, y, -depth - .25).multiplyScalar(scale).applyAxisAngle(THREE.Object3D.DEFAULT_UP, rotation).add(position);
    return { position: at, facing: { x: -Math.sin(rotation), z: -Math.cos(rotation) }, glow: WINDOW_GLOW, area: area * scale * scale };
  });
}

function vehicleLamps({ type, position, rotation, scale }: PropSpec): BakePanel[] {
  return (VEHICLE_LAMPS[type] ?? []).flatMap(({ x, y, z, ...light }) => [x, -x].map(side => {
    const at = new THREE.Vector3(side, y, z).multiplyScalar(scale).applyAxisAngle(THREE.Object3D.DEFAULT_UP, rotation).add(position);
    const out = Math.sign(z);
    return { position: at, facing: { x: out * Math.sin(rotation), z: out * Math.cos(rotation) }, area: 1, ...light };
  }));
}

/** Takes RGB values apart. */
const channels = (values: Float32Array): Float32Array[] => [0, 1, 2].map(c => values.filter((_, i) => i % 3 === c));

/** One texture channel per array. */
function dataTexture(values: readonly Float32Array[], resolution: number): THREE.DataTexture {
  // Half floats: linear filtering of full ones is an optional extension.
  const half = new Uint16Array(resolution * resolution * 4);
  values.forEach((channel, c) => {
    for (let i = 0; i < channel.length; i++) half[i * 4 + c] = THREE.DataUtils.toHalfFloat(channel[i]);
  });
  const texture = new THREE.DataTexture(half, resolution, resolution, THREE.RGBAFormat, THREE.HalfFloatType);
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}
