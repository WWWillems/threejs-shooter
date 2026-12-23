import * as THREE from 'three';

/** Noise that wraps after `cells`, so a texture made of it tiles without a seam. */
const tileNoiseGLSL = `
  varying vec2 tile;
  float tileHash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
  }
  float tileNoise(vec2 t, vec2 cells) {
    vec2 p = t * cells, i = floor(p), f = fract(p);
    f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    vec4 c = vec4(tileHash(mod(i, cells) + cells), tileHash(mod(i + vec2(1.0, 0.0), cells) + cells),
                  tileHash(mod(i + vec2(0.0, 1.0), cells) + cells), tileHash(mod(i + 1.0, cells) + cells));
    return mix(mix(c.x, c.y, f.x), mix(c.z, c.w, f.x), f.y);
  }
  float tileLayers(vec2 t, vec2 cells) {
    return tileNoise(t, cells) * .5 + tileNoise(t, cells * 2.0) * .28
         + tileNoise(t, cells * 4.0) * .15 + tileNoise(t, cells * 8.0) * .07;
  }
`;

/**
 * Renders a procedural pattern once into a tiling, mipmapped texture.
 * Evaluating noise per pixel costs far more, and without mipmaps every fine
 * detail would shimmer as the camera moves. `body` holds the GLSL `main`,
 * which writes `gl_FragColor` for the position `tile` (0..1).
 */
export function bakeTile(renderer: THREE.WebGLRenderer, resolution: number, body: string): THREE.Texture {
  const target = new THREE.WebGLRenderTarget(resolution, resolution, {
    type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: true,
    wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping,
    minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter,
    anisotropy: Math.min(8, renderer.capabilities.getMaxAnisotropy()),
  });
  const material = new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false, toneMapped: false,
    vertexShader: 'varying vec2 tile; void main() { tile = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: tileNoiseGLSL + body,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  quad.frustumCulled = false;
  const previous = renderer.getRenderTarget();
  renderer.setRenderTarget(target);
  renderer.render(quad, new THREE.Camera());
  renderer.setRenderTarget(previous);
  quad.geometry.dispose();
  material.dispose();
  return target.texture;
}
