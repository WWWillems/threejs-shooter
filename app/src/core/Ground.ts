import * as THREE from 'three';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import { bakeWetDetail, REFLECTION_LAYER, wetSurfaceGLSL } from './wetSurface';
import { pavementOf, type MapLayout } from '@threejs-shooter/shared';
import { bakedLightGLSL, receiveBakedLight, useBakedLight } from './bakedLight';
import { gutterGLSL, pavingGLSL } from './paving';
import { pavementGeometry } from './pavementGeometry';
import { loadTextureSet } from './textures';

/** Edge of the ground plane, metres. Its UVs span it once. */
const SIZE = 400;
const TEXTURE_REPEAT = 64;
/** One repeat of the concrete on pavements, metres. */
const PAVING_TILE = 3;

/**
 * three's direct lighting, minus the moon's highlight. The camera looks down
 * close to the moon's mirror angle, so its sheen covered the lower left of the
 * view and made every bump there look like crumpled foil.
 */
const DIRECTIONAL_LIGHTS = '#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )';
const LAMPS_ONLY_SPECULAR = THREE.ShaderChunk.lights_fragment_begin.replace(
  DIRECTIONAL_LIGHTS, `vec3 lampSpecular = reflectedLight.directSpecular;\n${DIRECTIONAL_LIGHTS}`
) + '\nreflectedLight.directSpecular = lampSpecular;';

/**
 * Wet asphalt at night. The surface itself is nearly black; what reads as
 * "ground" is mostly lamps mirrored in it, broken into glints by the relief on
 * damp asphalt and left whole in the puddles. Two layers: the lit PBR asphalt,
 * and one low-resolution mirror pass smeared towards the viewer on top. The
 * pavements that rise from it are wet in the same way, and borrow its mirror.
 */
export class Ground {
  constructor(scene: THREE.Scene, renderer: THREE.WebGLRenderer, map: MapLayout) {
    const wetDetail = { value: bakeWetDetail(renderer) };
    const mirror = this.reflection(wetDetail);
    scene.add(this.asphalt(wetDetail), mirror);
    if (!map.pavements?.length) return;
    const geometry = pavementGeometry(pavementOf(map));
    const sheen = this.pavementSheen(geometry, wetDetail, mirror);
    scene.add(this.paving(geometry, wetDetail), sheen);
    // The mirror pass draws into the very texture the sheen reads.
    const render = mirror.onBeforeRender;
    mirror.onBeforeRender = (...args) => { sheen.visible = false; render.apply(mirror, args); sheen.visible = true; };
  }

  private asphalt(wetDetail: THREE.IUniform<THREE.Texture>): THREE.Mesh {
    const maps = loadTextureSet('wet-asphalt', { repeat: TEXTURE_REPEAT });
    const material = new THREE.MeshStandardMaterial({
      map: maps.basecolor, normalMap: maps.normal, normalScale: new THREE.Vector2(.5, .5),
      aoMap: maps.ao, aoMapIntensity: .6, metalness: 0,
    });
    material.onBeforeCompile = (shader) => {
      shader.uniforms.wetDetail = wetDetail;
      useBakedLight(shader);
      shader.vertexShader = 'varying vec2 groundMetres;\n' + shader.vertexShader.replace(
        '#include <begin_vertex>', `#include <begin_vertex>\ngroundMetres = uv * ${SIZE.toFixed(1)};`
      );
      shader.fragmentShader = 'varying vec2 groundMetres;\n' + wetSurfaceGLSL + shader.fragmentShader.replace(
        'void main() {', `${bakedLightGLSL}\n${gutterGLSL}\nvoid main() {`
      ).replace(
        '#include <map_fragment>', `#include <map_fragment>
        float kerb = kerbDistance(streetPosition(vViewPosition).xz);
        float puddle = max(wetPuddle(groundMetres), gutterWater(groundMetres, kerb));
        vec4 relief = wetRelief(groundMetres);
        vec2 slab = wetSlab(groundMetres);
        // Water fills the pores: wet asphalt is several times darker than dry.
        float tone = mix(.08, .22, wetPatches(groundMetres * .35 + 4.0)) * (.82 + .36 * wetHash(slab));
        tone *= (1.0 - .4 * wetSeam(groundMetres)) * (1.0 - .6 * relief.w) * gutterTone(groundMetres, kerb);
        diffuseColor.rgb = mix(vec3(dot(diffuseColor.rgb, vec3(.33))), diffuseColor.rgb, .35);
        diffuseColor.rgb *= tone * mix(1.0, .45, puddle);`
      ).replace(
        '#include <roughnessmap_fragment>',
        'float roughnessFactor = mix(mix(.36, .66, relief.z), .12, puddle);'
      ).replace(
        '#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        vec2 tilt = relief.xy * mix(.085, .015, puddle) + (vec2(wetHash(slab), wetHash(slab + 17.3)) - .5) * .04;
        vec3 reliefNormal = normalize((viewMatrix * vec4(-tilt.x, 1.0, tilt.y, 0.0)).xyz);
        normal = normalize(mix(normal, reliefNormal, .85));`
      ).replace(
        '#include <lights_fragment_begin>', LAMPS_ONLY_SPECULAR
      ).replace(
        // The mirror pass is the real reflection; without this the puddles also
        // show the bright panels of the generic room in `scene.environment`.
        '#include <lights_fragment_maps>', `#include <lights_fragment_maps>
        radiance = vec3(0.0);
        vec2 streetAt = streetUv(streetPosition(vViewPosition).xz);
        irradiance += texture2D(streetSpill, streetAt).rgb + texture2D(streetBounce, streetAt).rgb * .4;`
      ).replace(
        '#include <aomap_fragment>', `#include <aomap_fragment>
        float contact = texture2D(streetContact, streetAt).r;
        reflectedLight.indirectDiffuse *= contact;
        reflectedLight.directDiffuse *= mix(1.0, contact, .55);
        reflectedLight.directSpecular *= mix(1.0, contact, .55);`
      );
    };
    material.customProgramCacheKey = () => 'wet-asphalt-v6';
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(SIZE, SIZE), material);
    ground.name = 'Wet asphalt';
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    // After the other opaque things, so pixels they cover skip this shader.
    ground.renderOrder = 1;
    return ground;
  }

  private reflection(wetDetail: THREE.IUniform<THREE.Texture>): Reflector {
    const reflection = new Reflector(new THREE.PlaneGeometry(SIZE, SIZE), {
      textureWidth: 768, textureHeight: 768, multisample: 0, clipBias: .003,
      shader: {
        name: 'Wet ground reflection',
        uniforms: {
          tDiffuse: { value: null }, color: { value: new THREE.Color() },
          textureMatrix: { value: new THREE.Matrix4() }, wetDetail: { value: null },
        },
        vertexShader: `
          uniform mat4 textureMatrix;
          varying vec4 reflectionUv;
          varying vec2 groundMetres;
          varying vec3 worldPosition;
          void main() {
            groundMetres = uv * ${SIZE.toFixed(1)};
            reflectionUv = textureMatrix * vec4(position, 1.0);
            worldPosition = (modelMatrix * vec4(position, 1.0)).xyz;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }`,
        fragmentShader: `
          ${wetSurfaceGLSL}
          ${bakedLightGLSL}
          ${gutterGLSL}
          uniform sampler2D tDiffuse;
          varying vec4 reflectionUv;
          varying vec2 groundMetres;
          varying vec3 worldPosition;
          const int TAPS = 10;
          void main() {
            float puddle = max(wetPuddle(groundMetres), gutterWater(groundMetres, kerbDistance(worldPosition.xz)));
            vec4 relief = wetRelief(groundMetres);
            vec2 uv = reflectionUv.xy / reflectionUv.w;
            // Each facet of the relief picks up a different part of the scene.
            vec2 facetShift = relief.xy * vec2(.009, .065) * mix(1.0, .06, puddle);
            // Rough water smears a light towards the viewer: a streak, not a dot.
            float reach = mix(.075, .012, puddle);
            float jitter = wetHash(floor(groundMetres * 60.0));
            vec3 reflected = vec3(0.0);
            float total = 0.0;
            for (int i = 0; i < TAPS; i++) {
              float along = (float(i) + jitter) / float(TAPS) * 2.0 - 1.0;
              float weight = exp(-along * along * 2.0);
              reflected += min(texture2D(tDiffuse, uv + facetShift + vec2(0.0, along * reach)).rgb, vec3(9.0)) * weight;
              total += weight;
            }
            reflected /= total;
            float distanceToEye = length(cameraPosition - worldPosition);
            float grazing = pow(1.0 - abs((cameraPosition - worldPosition).y / distanceToEye), 4.0);
            float facet = .4 + .9 * smoothstep(-.4, .8, relief.y + relief.x * .3);
            float strength = mix(.5 * facet, .8, puddle) * (.47 + 1.5 * grazing);
            strength *= (1.0 - .2 * wetSeam(groundMetres)) * (1.0 - smoothstep(90.0, 130.0, distanceToEye));
            // Rough damp asphalt mirrors the whole sky, less of it next to a wall. A puddle mirrors the wall itself.
            strength *= mix(mix(.5, 1.0, texture2D(streetContact, streetUv(worldPosition.xz)).r), 1.0, puddle);
            gl_FragColor = vec4(wetMirror(reflected), clamp(strength, 0.0, .9));
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`,
      },
    });
    reflection.name = 'Wet ground reflection';
    reflection.rotation.x = -Math.PI / 2;
    reflection.position.y = .012;
    // The mirror camera also sees the bulbs placed for its benefit.
    reflection.camera.layers.enable(REFLECTION_LAYER);
    const material = reflection.material as THREE.ShaderMaterial;
    // Reflector clones its uniforms, so the shared texture goes in afterwards.
    material.uniforms.wetDetail.value = wetDetail.value;
    useBakedLight(material);
    material.transparent = true;
    material.depthWrite = false;
    return reflection;
  }

  /** Kerb stones and paving slabs. */
  private paving(geometry: THREE.BufferGeometry, wetDetail: THREE.IUniform<THREE.Texture>): THREE.Mesh {
    const maps = loadTextureSet('weathered-concrete', { repeat: 1 / PAVING_TILE });
    const material = new THREE.MeshStandardMaterial({
      map: maps.basecolor, normalMap: maps.normal, normalScale: new THREE.Vector2(.7, .7), metalness: 0,
    });
    // Lit like the street around it, rather than like a thing standing on it.
    Object.assign(material.defines ??= {}, { STREET_GROUND: '' });
    material.onBeforeCompile = (shader) => {
      receiveBakedLight(shader);
      shader.uniforms.wetDetail = wetDetail;
      shader.vertexShader = 'attribute vec2 kerb;\nvarying vec2 vKerb;\n' + shader.vertexShader.replace(
        '#include <begin_vertex>', '#include <begin_vertex>\nvKerb = kerb;'
      );
      shader.fragmentShader = shader.fragmentShader.replace(
        'void main() {', `varying vec2 vKerb;\n${wetSurfaceGLSL}\n${pavingGLSL}\nvoid main() {`
      ).replace(
        '#include <map_fragment>', `#include <map_fragment>
        vec3 pavedAt = streetPosition(vViewPosition);
        Paving paving = pavingAt(pavedAt, inverseTransformDirection(normalize(vNormal), viewMatrix), vKerb);
        diffuseColor.rgb = mix(vec3(dot(diffuseColor.rgb, vec3(.33))), diffuseColor.rgb, .55) * paving.tone;`
      ).replace(
        '#include <roughnessmap_fragment>', 'float roughnessFactor = paving.roughness;'
      ).replace(
        '#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        normal = normalize(normal + (viewMatrix * vec4(paving.tilt.x, 0.0, paving.tilt.y, 0.0)).xyz);`
      ).replace(
        '#include <lights_fragment_begin>', LAMPS_ONLY_SPECULAR
      ).replace(
        '#include <lights_fragment_maps>', '#include <lights_fragment_maps>\nradiance = vec3(0.0);'
      );
    };
    material.customProgramCacheKey = () => 'paving-v1';
    const paving = new THREE.Mesh(geometry, material);
    paving.name = 'Pavements';
    paving.receiveShadow = true;
    // Covers the asphalt under it, which then need not be shaded.
    paving.renderOrder = .5;
    return paving;
  }

  /**
   * What the pavements mirror. The mirror pass is made for the street; seen
   * from this little higher up, the mirrored world is the same but shifted.
   */
  private pavementSheen(geometry: THREE.BufferGeometry, wetDetail: THREE.IUniform<THREE.Texture>, mirror: Reflector): THREE.Mesh {
    const { tDiffuse, textureMatrix } = (mirror.material as THREE.ShaderMaterial).uniforms;
    const material = new THREE.ShaderMaterial({
      uniforms: { tDiffuse, textureMatrix, wetDetail },
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
      vertexShader: `
        uniform mat4 textureMatrix;
        attribute vec2 kerb;
        varying vec4 reflectionUv;
        varying vec3 at;
        varying vec3 facing;
        varying vec2 vKerb;
        void main() {
          at = position; facing = normal; vKerb = kerb;
          reflectionUv = textureMatrix * vec4(position.x, -position.z, ${mirror.position.y.toFixed(3)} - position.y, 1.0);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `
        ${wetSurfaceGLSL}
        ${bakedLightGLSL}
        ${pavingGLSL}
        uniform sampler2D tDiffuse;
        varying vec4 reflectionUv;
        varying vec3 at;
        varying vec3 facing;
        varying vec2 vKerb;
        const int TAPS = 8;
        void main() {
          if (facing.y < .8) discard;
          Paving paving = pavingAt(at, facing, vKerb);
          vec2 uv = reflectionUv.xy / reflectionUv.w + paving.tilt * vec2(.03, .16) * (1.0 - paving.water);
          // Rougher than asphalt: a longer, softer streak.
          float reach = mix(.095, .014, paving.water);
          float jitter = wetHash(floor(at.xz * 60.0));
          vec3 reflected = vec3(0.0);
          float total = 0.0;
          for (int i = 0; i < TAPS; i++) {
            float along = (float(i) + jitter) / float(TAPS) * 2.0 - 1.0;
            float weight = exp(-along * along * 2.0);
            reflected += min(texture2D(tDiffuse, uv + vec2(0.0, along * reach)).rgb, vec3(9.0)) * weight;
            total += weight;
          }
          float distanceToEye = length(cameraPosition - at);
          float grazing = pow(1.0 - abs((cameraPosition - at).y / distanceToEye), 4.0);
          float strength = mix(.42 * paving.sheen, .72, paving.water) * (.47 + 1.5 * grazing);
          strength *= mix(mix(.5, 1.0, texture2D(streetContact, streetUv(at.xz)).r), 1.0, paving.water);
          gl_FragColor = vec4(wetMirror(reflected / total), clamp(strength, 0.0, .9));
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    useBakedLight(material);
    const sheen = new THREE.Mesh(geometry, material);
    sheen.name = 'Wet pavement reflection';
    // After the mirror pass has been drawn for this frame.
    sheen.renderOrder = .5;
    return sheen;
  }
}
