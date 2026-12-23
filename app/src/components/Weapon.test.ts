import {beforeEach,afterEach,describe,it,expect,vi} from 'vitest';
import * as THREE from 'three';
import {WEAPONS,LOOT_WEAPON_IDS} from '@threejs-shooter/shared';
vi.mock('../core/models',()=>({attachModel:(parent:THREE.Group,_name:string,ready?:(model:THREE.Group)=>void)=>{const model=new THREE.Group();const muzzle=new THREE.Object3D();muzzle.name='Muzzle';muzzle.position.set(0,0,-.5);model.add(muzzle);parent.add(model);ready?.(model);}}));
import {WeaponSystem} from './Weapon';
let now=5000;
beforeEach(()=>{vi.stubGlobal('window',{__impactAnimations:[]});vi.spyOn(performance,'now').mockImplementation(()=>now);});
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();});
function system(){return new WeaponSystem(new THREE.Scene(),new THREE.Mesh(),null);}
describe('looted weapon inventory',()=>{
 it('retains dedicated ammo before acquisition and never gives fuel to another gun',()=>{
  const w=system();w.addAmmoById('flamethrower',40);w.addAmmoById('rocket',2);
  w.grantWeapon('flamethrower',20);expect(w.getCurrentWeapon().totalBullets).toBe(60);
  w.grantWeapon('rocket',2);expect(w.getCurrentWeapon().totalBullets).toBe(4);
  expect(w.getInventory()[0].totalBullets).toBe(120);w.dispose();
 });
 it('adds four looted guns, merges duplicate loot, and switches all seven slots',()=>{
  const w=system();for(const id of LOOT_WEAPON_IDS)w.grantWeapon(id);
  expect(w.getInventory()).toHaveLength(7);const reserve=w.getCurrentWeapon().totalBullets;
  w.grantWeapon('arc');expect(w.getInventory()).toHaveLength(7);expect(w.getCurrentWeapon().totalBullets).toBe(reserve+WEAPONS.arc.ammoPickup+WEAPONS.arc.magazineSize);
  for(let i=0;i<7;i++){w.switchToWeapon(i);expect(w.getCurrentWeaponIndex()).toBe(i);}w.dispose();
 });
 it('cycles over available weapons instead of empty slots',()=>{
  const w=system();w.switchToWeapon(1);w.dropCurrentWeapon();
  expect(w.getCurrentWeaponIndex()).toBe(0);
  w.nextWeapon();expect(w.getCurrentWeaponIndex()).toBe(2);
  w.nextWeapon();expect(w.getCurrentWeaponIndex()).toBe(0);
  w.previousWeapon();expect(w.getCurrentWeaponIndex()).toBe(2);w.dispose();
 });
 it('consumes one rocket per trigger and reloads only from its own reserve',()=>{
  const w=system();w.grantWeapon('rocket',2);const scene=new THREE.Scene();w.shoot(scene);
  expect(w.getCurrentWeapon().bulletsInMagazine).toBe(0);now+=2000;expect(w.shoot(scene)).toBe(null);
  w.reload();now+=3000;expect(w.checkReloadProgress(now)).toBe(true);w.completeReload();
  expect(w.getCurrentWeapon().bulletsInMagazine).toBe(1);expect(w.getCurrentWeapon().totalBullets).toBe(1);w.dispose();
 });
});

describe('trigger timing',()=>{
 const rifle=()=>{const w=system();w.switchToWeapon(1);w.setMouseDown(true);return w;};
 it('averages the nominal rate of fire whatever the frame rate',()=>{
  for(const hz of [50,60,144]){
   const w=rifle();w.getCurrentWeapon().bulletsInMagazine=1000;const scene=new THREE.Scene();
   for(let f=0;f<hz*10;f++){now+=1000/hz;w.updateAutoFire(scene,1/hz);}
   const perSecond=(1000-w.getCurrentWeapon().bulletsInMagazine)/10;
   expect(Math.abs(perSecond-1/WEAPONS.rifle.fireRate)).toBeLessThan(.15);w.dispose();
  }
 });
 it('fires a click that lands just before the weapon is ready, once, and forgets an early one',()=>{
  const w=system(),scene=new THREE.Scene(),gun=w.getCurrentWeapon();
  w.pullTrigger(scene);expect(gun.bulletsInMagazine).toBe(11);
  now+=320;w.pullTrigger(scene);w.updateAutoFire(scene,0);expect(gun.bulletsInMagazine).toBe(11);
  now+=90;w.updateAutoFire(scene,0);expect(gun.bulletsInMagazine).toBe(10);
  now+=450;w.updateAutoFire(scene,0);expect(gun.bulletsInMagazine).toBe(10);
  w.pullTrigger(scene);now+=100;w.pullTrigger(scene);now+=400;w.updateAutoFire(scene,0);expect(gun.bulletsInMagazine).toBe(9);
  w.dispose();
 });
 it('abandons a reload when the weapon is put away',()=>{
  const w=system(),scene=new THREE.Scene();w.shoot(scene);w.reload();expect(w.isReloading()).toBe(true);
  w.switchToWeapon(1);now+=5000;w.switchToWeapon(0);
  expect(w.isReloading()).toBe(false);expect(w.getCurrentWeapon().bulletsInMagazine).toBe(11);w.dispose();
 });
 it('holds fire during a roll',()=>{
  const w=system(),scene=new THREE.Scene();w.setRolling(true);expect(w.shoot(scene)).toBe(null);
  w.setRolling(false);expect(w.shoot(scene)).not.toBe(null);w.dispose();
 });
});
