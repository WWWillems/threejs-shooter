import * as THREE from 'three';

/** 1 / tan(half of 45°): the lens every particle size in the game was tuned with. */
const TUNED_LENS = 1 / Math.tan(THREE.MathUtils.degToRad(45 / 2));

/**
 * A `PointsMaterial` whose points keep their place in the scene whatever the
 * lens. three shrinks points with distance but ignores the field of view, so
 * behind the game's long, far-away camera they would come out half as big as
 * everything around them.
 */
export function worldPointsMaterial(parameters: THREE.PointsMaterialParameters): THREE.PointsMaterial {
  const material = new THREE.PointsMaterial(parameters);
  material.onBeforeCompile = scaleWithLens;
  return material;
}

/** Shared by every material, so they also share one compiled program. */
function scaleWithLens(shader: THREE.WebGLProgramParametersWithUniforms): void {
  shader.vertexShader = shader.vertexShader.replace(
    'scale / - mvPosition.z',
    `scale * projectionMatrix[ 1 ][ 1 ] / ${TUNED_LENS.toFixed(5)} / - mvPosition.z`
  );
}
