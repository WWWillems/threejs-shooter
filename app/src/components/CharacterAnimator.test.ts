import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { CharacterAnimator, type CharacterMotion } from './CharacterAnimator';
const bytes = readFileSync(new URL('../../public/models/noir-character.glb', import.meta.url));
const asset = await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
const rest: CharacterMotion = {speed:0,forward:0,strafe:0,verticalSpeed:0,grounded:true,crouched:false,dead:false,reload:0};
const make = () => new CharacterAnimator(clone(asset.scene),asset.animations);
const advance = (a:CharacterAnimator,motion:CharacterMotion,seconds=1) => {for(let t=0;t<seconds;t+=1/60)a.update(1/60,motion);};
describe('Blender character animation',()=>{
 it('exports a complete rig and independent skeletons for separate players',()=>{
  expect(asset.animations.map(a=>a.name)).toEqual(expect.arrayContaining(['Idle','Walk','Run','CrouchIdle','CrouchWalk','Jump','Fall','Land','Death']));
  const a=make(),b=make();advance(a,{...rest,speed:10,forward:10},.19);advance(b,rest,.19);
  expect(a.model.getObjectByName('ThighL')).not.toBe(b.model.getObjectByName('ThighL'));
  expect(a.model.getObjectByName('ThighL')!.quaternion.equals(b.model.getObjectByName('ThighL')!.quaternion)).toBe(false);
 });
 it('bends the crouch skeleton without scaling the character and keeps the gun near the hands',()=>{
  const a=make();advance(a,rest);const standing=a.socket!.getWorldPosition(new THREE.Vector3());
  expect(standing.y).toBeGreaterThan(1.2);expect(standing.z).toBeLessThan(-.3);
  advance(a,{...rest,crouched:true});const crouched=a.socket!.getWorldPosition(new THREE.Vector3());
  expect(crouched.y).toBeLessThan(standing.y-.15);expect(a.model.scale.y).toBe(1);
  expect(a.model.getObjectByName('ShinL')!.quaternion.angleTo(new THREE.Quaternion())).toBeGreaterThan(.4);
 });
 it('transitions jump to fall and landing, then holds death until reset',()=>{
  const a=make();advance(a,{...rest,grounded:false,verticalSpeed:3},.1);expect(a.state).toBe('Jump');
  advance(a,{...rest,grounded:false,verticalSpeed:-3},.1);expect(a.state).toBe('Fall');
  a.update(1/60,rest);expect(a.state).toBe('Land');advance(a,{...rest,dead:true},2);
  const root=a.model.getObjectByName('Root')!;const q=root.quaternion.clone();advance(a,{...rest,dead:true},1);expect(root.quaternion.angleTo(q)).toBeLessThan(.001);
  a.reset();advance(a,rest,.3);expect(a.state).toBe('Idle');expect(root.quaternion.angleTo(q)).toBeGreaterThan(1);
 });
 it('keeps every deformed vertex finite across all authored actions',()=>{
  for(const clip of asset.animations){const scene=clone(asset.scene);const mixer=new THREE.AnimationMixer(scene);mixer.clipAction(clip).play();mixer.update(clip.duration*.53);scene.updateMatrixWorld(true);
   const bounds=new THREE.Box3().setFromObject(scene,true);expect([...bounds.min.toArray(),...bounds.max.toArray()].every(Number.isFinite)).toBe(true);
   expect(bounds.getSize(new THREE.Vector3()).length()).toBeLessThan(4);
  }
 });
 it('turns the legs towards travel while the shoulders stay on the aim',()=>{
  const across=(a:CharacterAnimator,left:string,right:string)=>{const v=a.model.getObjectByName(left)!.getWorldPosition(new THREE.Vector3()).sub(a.model.getObjectByName(right)!.getWorldPosition(new THREE.Vector3()));return Math.atan2(-v.z,v.x);};
  const still=make();advance(still,rest,.5);
  const hips=across(still,'ThighL','ThighR'),shoulders=across(still,'UpperArmL','UpperArmR');
  const turned=(a:CharacterAnimator)=>THREE.MathUtils.euclideanModulo(across(a,'ThighL','ThighR')-hips+Math.PI,Math.PI*2)-Math.PI;
  const right=make();advance(right,{...rest,speed:6,strafe:6},.6);
  expect(turned(right)).toBeLessThan(-.9);
  expect(Math.abs(across(right,'UpperArmL','UpperArmR')-shoulders)).toBeLessThan(.25);
  const left=make();advance(left,{...rest,speed:6,strafe:-6},.6);expect(turned(left)).toBeGreaterThan(.9);
  const back=make();advance(back,{...rest,speed:4.3,forward:-4.3},.6);expect(Math.abs(turned(back))).toBeLessThan(.3);
 });
 it('layers poses on the clips without accumulating',()=>{
  const a=make();advance(a,{...rest,speed:6,strafe:6},1);advance(a,rest,2);
  const spine=a.model.getObjectByName('Spine')!.quaternion.clone();
  const b=make();advance(b,rest,3);
  expect(spine.angleTo(b.model.getObjectByName('Spine')!.quaternion)).toBeLessThan(.05);
  const hit=make();advance(hit,rest,1);const before=hit.model.getObjectByName('Spine')!.quaternion.clone();
  hit.hit(1);hit.update(1/60,rest);expect(hit.model.getObjectByName('Spine')!.quaternion.angleTo(before)).toBeGreaterThan(.1);
  advance(hit,rest,1);expect(hit.model.getObjectByName('Spine')!.quaternion.angleTo(before)).toBeLessThan(.05);
 });
 it('lands a foot twice per stride while moving and never while still',()=>{
  const count=(motion:CharacterMotion)=>{const a=make();let steps=0;for(let f=0;f<120;f++){a.update(1/60,motion);if(a.stepped)steps++;}return steps;};
  expect(count(rest)).toBe(0);
  expect(count({...rest,speed:6,forward:6})).toBeGreaterThanOrEqual(5);expect(count({...rest,speed:6,forward:6})).toBeLessThanOrEqual(8);
  expect(count({...rest,speed:4.3,forward:-4.3})).toBeGreaterThan(5);
 });
});
