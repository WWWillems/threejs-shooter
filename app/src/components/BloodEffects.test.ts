import { expect, it } from 'vitest';
import * as THREE from 'three';
import { GAME_EVENTS } from '@threejs-shooter/shared';
import type { NetworkClient } from '../net/NetworkClient';
import { BloodEffects, BLOOD_CAPACITY, surfaceMatrix } from './BloodEffects';

function fixture() {
  const handlers = new Map<string, (event: any) => void>();
  const net = {on: (name: string, fn: (event:any)=>void) => handlers.set(name,fn)} as unknown as NetworkClient;
  const scene = new THREE.Scene();
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(20,20), new THREE.MeshStandardMaterial());
  floor.rotation.x = -Math.PI/2; scene.add(floor);
  const victim = new THREE.Group(), shooter = new THREE.Group(); shooter.position.x = -1;
  const effect = new BloodEffects(scene, net, () => new Map([['victim',victim],['shooter',shooter]]));
  const mesh = scene.getObjectByName('Blood surface splats') as THREE.Mesh;
  const hit = (hp: number) => handlers.get(GAME_EVENTS.COMBAT.HIT)!({targetId:'victim', shooterId:'shooter',hp,damage:20,source:'pistol',position:{x:0,y:1,z:0}});
  const active = () => [...mesh.geometry.attributes.born.array].filter(n=>n>=0).length;
  return {scene,floor,effect,mesh,hit,active,handlers};
}

it('creates no blood for armor-only hits and projects health damage onto the ground', () => {
  const f = fixture(); f.hit(100); expect(f.active()).toBe(0);
  f.hit(80); expect(f.active()).toBeGreaterThan(0);
  const positions = f.mesh.geometry.attributes.position;
  for(let i=0;i<positions.count;i++) expect(Math.abs(positions.getY(i))).toBeLessThan(.00001);
  f.effect.update(26); expect(f.mesh.visible).toBe(false); expect(f.active()).toBe(0);
});

it('clips splats onto nearby object faces and removes them with the surface', () => {
  const f = fixture(); f.scene.remove(f.floor);
  const wall = new THREE.Mesh(new THREE.BoxGeometry(.2,3,3), new THREE.MeshStandardMaterial());
  wall.position.set(1,1.5,0); f.scene.add(wall); f.hit(80);
  expect(f.active()).toBeGreaterThan(0);
  const positions = f.mesh.geometry.attributes.position;
  const nonzeroX = Array.from({length:positions.count},(_,i)=>positions.getX(i)).filter(x=>x!==0);
  expect(nonzeroX.length).toBeGreaterThan(0);
  for(const x of nonzeroX) expect(x).toBeCloseTo(.9);
  f.scene.remove(wall); f.effect.update(.01); expect(f.active()).toBe(0);
});

it('bounds allocation through sustained hits and clears on a new round', () => {
  const f = fixture(), original = f.mesh.geometry.attributes.position.array;
  for(let i=0;i<100;i++) {
    f.effect.update(.16);
    f.handlers.get(GAME_EVENTS.PLAYER.RESPAWN)!({playerId:'victim'}); f.hit(80);
  }
  expect(f.mesh.geometry.attributes.position.array).toBe(original);
  expect(f.active()).toBeLessThanOrEqual(BLOOD_CAPACITY * 768);
  expect(f.scene.children.filter(o=>o.name==='Blood surface splats')).toHaveLength(1);
  f.handlers.get(GAME_EVENTS.GAME.STATE)!({players:[]}); expect(f.active()).toBe(0);
});

it('uses instance world transforms and rejects destroyed instance matrices', () => {
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(),new THREE.MeshStandardMaterial(),1);
  mesh.position.x=2; mesh.updateMatrixWorld();
  mesh.setMatrixAt(0,new THREE.Matrix4().makeTranslation(3,0,0));
  expect(surfaceMatrix(mesh,0,new THREE.Matrix4())!.elements[12]).toBe(5);
  mesh.setMatrixAt(0,new THREE.Matrix4().makeScale(0,0,0));
  expect(surfaceMatrix(mesh,0,new THREE.Matrix4())).toBeNull();
});
