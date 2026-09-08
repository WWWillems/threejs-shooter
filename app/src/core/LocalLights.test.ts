import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { LocalLights } from './LocalLights';

function fixture() {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 1, .1, 200);
  camera.position.set(0, 20, 20); camera.lookAt(0, 0, 0);
  const budget = new LocalLights(scene);
  const slots = () => scene.children.filter((o): o is THREE.Light => o instanceof THREE.Light && o.userData.lightSlot);
  return { scene, camera, budget, slots };
}

describe('local light budget', () => {
  it('keeps a fixed shader light count with bounded shadows as sources change', () => {
    const { scene, camera, budget, slots } = fixture();
    for (let i = 0; i < 30; i++) {
      const light = new THREE.SpotLight(0xffcc88, 30, 20);
      light.position.set(i - 15, 6, 0); scene.add(light, light.target);
    }
    budget.update(camera, 0);
    expect(slots()).toHaveLength(10);
    expect(slots().filter(l => l.castShadow)).toHaveLength(2);
    expect(scene.children.filter(o => o instanceof THREE.SpotLight && o.visible)).toHaveLength(6);
    camera.position.x = 30; camera.lookAt(30, 0, 0);
    budget.update(camera, 100);
    expect(slots()).toHaveLength(10);
  });

  it('does not light the world from hidden or removed props', () => {
    const { scene, camera, budget, slots } = fixture();
    const prop = new THREE.Group(); scene.add(prop);
    const source = new THREE.PointLight(0xff2200, 8, 10);
    prop.add(source); budget.update(camera, 0);
    const lit = () => slots().filter(l => l instanceof THREE.PointLight && l.intensity > 0);
    expect(lit()).toHaveLength(1);
    prop.visible = false; budget.update(camera, 10); expect(lit()).toHaveLength(0);
    prop.visible = true; budget.update(camera, 20); expect(lit()).toHaveLength(1);
    scene.remove(prop); budget.update(camera, 30); expect(lit()).toHaveLength(0);
  });

  it('copies world transforms and animated intensity, and discovers late model lights', () => {
    const { scene, camera, budget, slots } = fixture();
    budget.update(camera, 0);
    const prop = new THREE.Group(); prop.position.set(2, 0, 1); scene.add(prop);
    const source = new THREE.PointLight(0xff2200, 8, 10); source.position.y = 3;
    prop.add(source); budget.update(camera, 500);
    const slot = slots().find(l => l instanceof THREE.PointLight && l.intensity > 0)!;
    expect(slot.position.toArray()).toEqual([2, 3, 1]);
    source.intensity = 2; budget.update(camera, 510); expect(slot.intensity).toBe(2);
    source.intensity = 0; budget.update(camera, 520); expect(slot.intensity).toBe(0);
  });

  it('updates moving shadows on every rendered frame', () => {
    const { scene, camera, budget, slots } = fixture();
    const source = new THREE.SpotLight(0xffffff, 30, 20);
    source.position.y = 6; source.castShadow = true; scene.add(source, source.target);
    budget.update(camera, 0);
    const slot = slots().find(l => l instanceof THREE.SpotLight && l.intensity > 0) as THREE.SpotLight;
    expect(slot.shadow.needsUpdate).toBe(true);
    slot.shadow.needsUpdate = false;
    budget.update(camera, 20); expect(slot.shadow.needsUpdate).toBe(true);
    budget.update(camera, 50); expect(slot.shadow.needsUpdate).toBe(true);
  });
});
