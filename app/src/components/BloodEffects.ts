import * as THREE from 'three';
import { DecalGeometry } from 'three/examples/jsm/geometries/DecalGeometry.js';
import { GAME_EVENTS, PLAYER_MAX_HP, type CombatHitEvent } from '@threejs-shooter/shared';
import type { NetworkClient } from '../net/NetworkClient';

export const BLOOD_CAPACITY = 48;
const VERTICES = 768, LIFETIME = 25;
interface Stain { object: THREE.Mesh; instanceId?: number; matrix: THREE.Matrix4; born: number; }

/** One shared draw call, event-only raycasts/projection and a fixed-size ring buffer. */
export class BloodEffects {
  private readonly geometry = new THREE.BufferGeometry();
  private readonly material: THREE.MeshStandardMaterial;
  private readonly mesh: THREE.Mesh;
  private readonly time = { value: 0 };
  private readonly stains: (Stain | undefined)[] = Array(BLOOD_CAPACITY);
  private readonly hp = new Map<string, number>();
  private readonly lastHit = new Map<string, number>();
  private readonly ray = new THREE.Raycaster();
  private readonly scratch = new THREE.Matrix4();
  private readonly proxy = new THREE.Mesh();
  private next = 0;
  private nextHit = 0;

  constructor(private readonly scene: THREE.Scene, net: NetworkClient,
    private readonly players: () => Map<string, THREE.Object3D>) {
    for (const [name, size] of [['position',3],['normal',3],['uv',2],['born',1]] as const) {
      const attribute = new THREE.BufferAttribute(new Float32Array(BLOOD_CAPACITY * VERTICES * size), size);
      attribute.setUsage(THREE.DynamicDrawUsage); this.geometry.setAttribute(name, attribute);
    }
    (this.geometry.attributes.born.array as Float32Array).fill(-1000);
    this.material = new THREE.MeshStandardMaterial({color:0x650b0d, roughness:.68,
      transparent:true, depthWrite:false, polygonOffset:true, polygonOffsetFactor:-2, polygonOffsetUnits:-2});
    this.material.onBeforeCompile = shader => {
      shader.uniforms.bloodTime = this.time;
      shader.vertexShader = 'attribute float born; varying float bloodBorn; varying vec2 bloodUv;\n' + shader.vertexShader.replace(
        '#include <begin_vertex>', '#include <begin_vertex>\nbloodBorn=born; bloodUv=uv;');
      shader.fragmentShader = 'uniform float bloodTime; varying float bloodBorn; varying vec2 bloodUv;\n' + shader.fragmentShader.replace(
        '#include <color_fragment>', `#include <color_fragment>
        float age=bloodTime-bloodBorn;
        if(age<0. || age>25.) discard;
        vec2 p=(bloodUv-.5)*2.;
        float angle=atan(p.y,p.x);
        float edge=.48+.10*sin(angle*7.+bloodBorn*3.)+.065*sin(angle*13.);
        float mask=1.-smoothstep(edge-.045,edge,length(p));
        for(int i=0;i<7;i++) {
          float f=float(i); float a=f*2.399+ bloodBorn;
          vec2 centre=vec2(cos(a),sin(a))*(.62+.13*sin(f*8.));
          mask=max(mask,1.-smoothstep(.035,.075,length(p-centre)));
        }
        diffuseColor.a *= mask * (1.-smoothstep(19.,25.,age))*.88;
        if(diffuseColor.a<.02) discard;`);
    };
    this.material.customProgramCacheKey = () => 'bounded-blood-v1';
    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.name = 'Blood surface splats'; this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true; this.mesh.renderOrder = 2; scene.add(this.mesh);
    net.on(GAME_EVENTS.COMBAT.HIT, event => this.hit(event));
    net.on(GAME_EVENTS.GAME.STATE, ({players}) => { this.clear(); for (const player of players) this.hp.set(player.id, player.hp); });
    net.on(GAME_EVENTS.PLAYER.RESPAWN, ({playerId}) => { this.hp.set(playerId, PLAYER_MAX_HP); this.lastHit.delete(playerId); });
  }

  private hit(event: CombatHitEvent): void {
    const previous = this.hp.get(event.targetId) ?? PLAYER_MAX_HP;
    this.hp.set(event.targetId, event.hp);
    const now = this.time.value;
    // Armor-only hits and ongoing burns/gas do not produce ballistic blood sprays.
    if (event.hp >= previous || event.source === 'gas' || event.source === 'fire'
      || now < this.nextHit || now - (this.lastHit.get(event.targetId) ?? -1) < .15) return;
    this.nextHit = now + .10; this.lastHit.set(event.targetId, now);
    const players = this.players(), victim = players.get(event.targetId);
    const origin = new THREE.Vector3(event.position.x, event.position.y, event.position.z);
    if (victim) origin.y = Math.max(origin.y, victim.position.y + 1.05);
    const shooter = players.get(event.shooterId);
    const direction = shooter ? origin.clone().sub(shooter.position).setY(-.2).normalize() : new THREE.Vector3(0,-1,0);
    const excluded = new Set(players.values());
    const surfaces: THREE.Object3D[] = [];
    const visit = (object: THREE.Object3D) => {
      if (!object.visible || excluded.has(object) || object === this.mesh) return;
      if (object instanceof THREE.Mesh && !(object instanceof THREE.SkinnedMesh)) {
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        if (materials.every(m => !m.transparent) && object.geometry.attributes.normal) surfaces.push(object);
      }
      for (const child of object.children) visit(child);
    };
    this.scene.updateMatrixWorld(); visit(this.scene);
    // One spray ray away from the shooter and one falling splat. Both use real
    // rendered triangles, including GPU instances, rather than collider planes.
    for (const rayDirection of [direction, new THREE.Vector3(.12,-1,.08).normalize()]) {
      this.ray.set(origin, rayDirection); this.ray.near = .04; this.ray.far = 3.5;
      const hit = this.ray.intersectObjects(surfaces, false)[0];
      if (!hit?.face || !(hit.object instanceof THREE.Mesh)) continue;
      const matrix = surfaceMatrix(hit.object, hit.instanceId, new THREE.Matrix4());
      if (!matrix || hit.object.geometry.attributes.position.count > 24000) continue;
      const normal = hit.face.normal.clone().applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(matrix));
      const orientation = new THREE.Euler().setFromQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,0,1), normal));
      this.proxy.geometry = hit.object.geometry; this.proxy.matrixWorld.copy(matrix);
      const size = event.hp <= 0 ? .85 : .45 + Math.min(previous-event.hp, 50)*.005;
      const decal = new DecalGeometry(this.proxy, hit.point, orientation, new THREE.Vector3(size,size,.18));
      this.store(decal, {object:hit.object, instanceId:hit.instanceId, matrix, born:now});
      decal.dispose();
    }
  }

  private store(decal: THREE.BufferGeometry, stain: Stain): void {
    const count = decal.attributes.position.count;
    if (!count || count > VERTICES) return;
    const index = this.next; this.next = (index+1) % BLOOD_CAPACITY;
    this.mesh.visible = true;
    for (const name of ['position','normal','uv']) {
      const target = this.geometry.getAttribute(name) as THREE.BufferAttribute;
      const offset = index * VERTICES * target.itemSize;
      (target.array as Float32Array).fill(0, offset, offset+VERTICES*target.itemSize);
      (target.array as Float32Array).set(decal.getAttribute(name).array, offset);
      target.addUpdateRange(offset, VERTICES*target.itemSize); target.needsUpdate = true;
    }
    const born = this.geometry.getAttribute('born') as THREE.BufferAttribute;
    (born.array as Float32Array).fill(stain.born, index*VERTICES, (index+1)*VERTICES);
    born.addUpdateRange(index*VERTICES, VERTICES); born.needsUpdate = true;
    this.stains[index] = stain;
  }

  update(dt: number): void {
    this.time.value += dt;
    for (let i=0;i<BLOOD_CAPACITY;i++) {
      const stain = this.stains[i]; if (!stain) continue;
      // Disappear with destroyed crates or moving gates, never leave floating blood.
      const matrix = surfaceMatrix(stain.object, stain.instanceId, this.scratch);
      if (this.time.value-stain.born < LIFETIME && matrix?.equals(stain.matrix) && attachedVisible(stain.object, this.scene)) continue;
      this.stains[i] = undefined;
      const born = this.geometry.attributes.born as THREE.BufferAttribute;
      (born.array as Float32Array).fill(-1000, i*VERTICES, (i+1)*VERTICES);
      born.addUpdateRange(i*VERTICES, VERTICES); born.needsUpdate = true;
    }
    this.mesh.visible = this.stains.some(Boolean);
  }
  clear(): void {
    this.stains.fill(undefined); this.hp.clear(); this.lastHit.clear(); this.nextHit = 0;
    (this.geometry.attributes.born.array as Float32Array).fill(-1000);
    this.geometry.attributes.born.needsUpdate = true; this.mesh.visible = false;
  }
}

const instanceTransform = new THREE.Matrix4();
export function surfaceMatrix(object: THREE.Mesh, instanceId: number | undefined, target: THREE.Matrix4): THREE.Matrix4 | null {
  target.copy(object.matrixWorld);
  if (object instanceof THREE.InstancedMesh) {
    if (instanceId === undefined || instanceId >= object.count) return null;
    object.getMatrixAt(instanceId, instanceTransform); target.multiply(instanceTransform);
  }
  return Math.abs(target.determinant()) > 1e-10 ? target : null;
}
function attachedVisible(object: THREE.Object3D, scene: THREE.Scene): boolean {
  let current: THREE.Object3D | null = object;
  while (current && current !== scene) { if (!current.visible) return false; current = current.parent; }
  return current === scene;
}
