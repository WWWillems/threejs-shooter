import * as THREE from 'three';

/** Something that stands on the street and can move or disappear. */
export interface Grounded {
  x: number;
  z: number;
  /** Radius of its footprint, metres. */
  radius: number;
  /** Height of the ground it stands on, and of its underside, metres. */
  ground: number;
  foot: number;
}

const CAPACITY = 128;
/** Shadow of something standing on the ground, at its darkest. */
const STRENGTH = .78;
/** Lifted this high, it no longer darkens the street, metres. */
const MAX_LIFT = 1.4;

/**
 * Soft dark patches under players and crates. Only two lamps cast real shadows,
 * so elsewhere these are what keeps feet on the ground. Fixed things are in the
 * baked contact map instead (`streetBake`).
 */
export class ContactShadows {
  private readonly patches: THREE.InstancedMesh;
  private readonly strength = new THREE.InstancedBufferAttribute(new Float32Array(CAPACITY), 1);
  private readonly matrix = new THREE.Matrix4();

  constructor(scene: THREE.Scene, private readonly standing: () => Iterable<Grounded>) {
    const geometry = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
    geometry.setAttribute('strength', this.strength);
    this.patches = new THREE.InstancedMesh(geometry, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      vertexShader: `
        attribute float strength;
        varying vec2 fromCentre;
        varying float shade;
        void main() {
          fromCentre = position.xz;
          shade = strength;
          gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `
        varying vec2 fromCentre;
        varying float shade;
        void main() {
          float fade = 1.0 - smoothstep(.15, 1.0, length(fromCentre));
          gl_FragColor = vec4(0.0, 0.0, 0.0, shade * fade * fade);
        }`,
    }), CAPACITY);
    this.patches.name = 'Contact shadows';
    this.patches.frustumCulled = false;
    // Just above the wet reflection, and drawn after it.
    this.patches.position.y = .02;
    this.patches.renderOrder = 1;
    scene.add(this.patches);
  }

  update(): void {
    let count = 0;
    for (const { x, z, radius, ground, foot } of this.standing()) {
      const lift = foot - ground;
      if (lift >= MAX_LIFT || count === CAPACITY) continue;
      const height = Math.max(0, lift) / MAX_LIFT;
      const spread = radius * (1.9 + height);
      this.patches.setMatrixAt(count, this.matrix.makeScale(spread, 1, spread).setPosition(x, ground, z));
      this.strength.setX(count++, STRENGTH * (1 - height));
    }
    this.patches.count = count;
    this.patches.instanceMatrix.needsUpdate = true;
    this.strength.needsUpdate = true;
  }
}
