import * as THREE from 'three';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { BlastEffects, FRAG_BLAST, MOLOTOV_BLAST } from './BlastEffects';

beforeAll(() => {
  // three loads textures through an <img>, which node does not have.
  vi.stubGlobal('document', { createElementNS: () => ({ addEventListener: () => {}, removeEventListener: () => {} }) });
});

const parts = (scene: THREE.Scene) => {
  const lights: THREE.PointLight[] = [], particles: THREE.Mesh[] = [];
  for (const object of scene.children) {
    if (object instanceof THREE.PointLight) lights.push(object);
    else if (object instanceof THREE.Mesh && object.name !== 'Scorch marks') particles.push(object);
  }
  return { lights, particles };
};

describe('blast effects', () => {
  it('light the street and are gone within a couple of seconds', () => {
    const scene = new THREE.Scene(), blasts = new BlastEffects(scene);
    const { lights, particles } = parts(scene);
    blasts.update(1);
    expect(particles.some(mesh => mesh.visible)).toBe(false);
    blasts.spawn(new THREE.Vector3(1, .2, 2), FRAG_BLAST);
    blasts.update(.05);
    expect(particles.every(mesh => mesh.visible)).toBe(true);
    expect(Math.max(...lights.map(light => light.intensity))).toBeGreaterThan(100);
    // Lingering smoke would hide players, which is the smoke grenade's job.
    blasts.update(1.8);
    expect(particles.some(mesh => mesh.visible)).toBe(false);
    expect(lights.every(light => light.intensity === 0)).toBe(true);
  });

  it('scorch the pavement they go off on, not the street under it', () => {
    const scene = new THREE.Scene(), blasts = new BlastEffects(scene, x => x > 0 ? .15 : 0);
    const marks = scene.children.find((o): o is THREE.InstancedMesh => o.name === 'Scorch marks')!;
    const matrix = new THREE.Matrix4();
    [3, -3].forEach((x, slot) => {
      blasts.spawn(new THREE.Vector3(x, .3, 0), FRAG_BLAST);
      marks.getMatrixAt(slot, matrix);
      expect(matrix.elements[13]).toBeCloseTo(x > 0 ? .1575 : .0075);
    });
  });

  it('never add anything to the scene, however many go off', () => {
    const scene = new THREE.Scene(), blasts = new BlastEffects(scene), before = scene.children.length;
    for (let i = 0; i < 60; i++) {
      blasts.spawn(new THREE.Vector3(i % 7, .2, i % 5), i % 2 ? FRAG_BLAST : MOLOTOV_BLAST);
      blasts.update(.02);
    }
    expect(scene.children).toHaveLength(before);
  });
});
