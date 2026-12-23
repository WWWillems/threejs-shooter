import * as THREE from "three";
import {
  GAME_EVENTS,
  GRENADE_KINDS,
  type GrenadeKind,
} from "@threejs-shooter/shared";
import type { NetworkClient } from "../net/NetworkClient";
import type { ReplicatedWorld, Replication } from "../net/Replication";
import { sfx } from "../audio/sfx";
import { BlastEffects, FLASH_BLAST, FRAG_BLAST, MOLOTOV_BLAST } from "./BlastEffects";
import type { FlashOverlay } from "./FlashOverlay";
import { grenadeGeometry, grenadeMaterial } from "./grenadeMeshes";

/**
 * Presentation only: draws the grenades the server simulates (read from the
 * interpolated snapshot stream) and plays a cosmetic detonation when the
 * server says one went off: a blast for frag, a burst of light for flash, a
 * pop for smoke and gas, a splash of flame for the molotov (their clouds are
 * drawn by `GrenadeClouds`). Damage arrives separately via COMBAT.HIT /
 * CRATE.*; being blinded arrives on the exploded event's `flashed` list and is
 * shown through `FlashOverlay`.
 */
export class GrenadeRenderer {
  private readonly meshes = new Map<string, THREE.Mesh>();
  private readonly blasts: BlastEffects;
  private readonly geometries: Record<GrenadeKind, THREE.BufferGeometry> = Object.fromEntries(
    GRENADE_KINDS.map((kind) => [kind, grenadeGeometry(kind)])
  ) as Record<GrenadeKind, THREE.BufferGeometry>;
  private readonly materials: Record<GrenadeKind, THREE.MeshStandardMaterial> = Object.fromEntries(
    GRENADE_KINDS.map((kind) => [kind, grenadeMaterial(kind)])
  ) as Record<GrenadeKind, THREE.MeshStandardMaterial>;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly net: NetworkClient,
    private readonly replication: Replication,
    private readonly flashOverlay: FlashOverlay,
    groundAt?: (x: number, z: number) => number
  ) {
    this.blasts = new BlastEffects(scene, groundAt);
    net.on(GAME_EVENTS.WORLD.ARC, ({points}) => {
      const vertices:THREE.Vector3[]=[];
      for(let i=1;i<points.length;i++) {
        const a=new THREE.Vector3(points[i-1].x,points[i-1].y,points[i-1].z),b=new THREE.Vector3(points[i].x,points[i].y,points[i].z);
        for(let j=0;j<=8;j++){const p=a.clone().lerp(b,j/8);if(j>0&&j<8){p.x+=(Math.random()-.5)*.25;p.y+=(Math.random()-.5)*.25;}vertices.push(p);}
      }
      const line=new THREE.Line(new THREE.BufferGeometry().setFromPoints(vertices),new THREE.LineBasicMaterial({color:0x88eaff,transparent:true,opacity:1,blending:THREE.AdditiveBlending}));
      this.scene.add(line);let age=0;
      const animate=(dt:number)=>{age+=dt;(line.material as THREE.LineBasicMaterial).opacity=Math.max(0,1-age/.22);if(age>=.22){this.scene.remove(line);line.geometry.dispose();(line.material as THREE.Material).dispose();window.__impactAnimations=window.__impactAnimations.filter(f=>f!==animate);}};
      window.__impactAnimations??=[];window.__impactAnimations.push(animate);
    });
    net.on(GAME_EVENTS.WORLD.BLAST, ({position}) => {
      const p = new THREE.Vector3(position.x,position.y,position.z);
      sfx.play("grenade:explode",p);this.blasts.spawn(p, FRAG_BLAST);
    });
    net.on(GAME_EVENTS.GRENADE.THROW, (event) => {
      sfx.play(
        "grenade:throw",
        new THREE.Vector3(
          event.position.x,
          event.position.y,
          event.position.z
        )
      );
    });

    net.on(GAME_EVENTS.GRENADE.EXPLODED, (event) => {
      const position = new THREE.Vector3(
        event.position.x,
        event.position.y,
        event.position.z
      );
      switch (event.kind) {
        case "frag":
          sfx.play("grenade:explode", position);
          this.blasts.spawn(position, FRAG_BLAST);
          break;
        case "flash": {
          sfx.play("grenade:flash", position);
          this.blasts.spawn(position, FLASH_BLAST);
          const me = event.flashed.find((f) => f.targetId === this.net.selfId);
          if (me) this.flashOverlay.flash(me.intensity);
          break;
        }
        case "smoke":
          sfx.play("grenade:smoke", position);
          break;
        case "gas":
          sfx.play("grenade:gas", position);
          break;
        case "molotov":
          sfx.play("grenade:molotov", position);
          this.blasts.spawn(position, MOLOTOV_BLAST);
          break;
        default: {
          const unhandled: never = event.kind;
          throw new Error(`Unhandled grenade kind: ${String(unhandled)}`);
        }
      }
    });
  }

  update(delta: number, world?: ReplicatedWorld): void {
    this.syncGrenades(world);
    this.blasts.update(delta);
  }

  private syncGrenades(world?: ReplicatedWorld): void {
    const { grenades } = world ?? this.replication.sampleWorld(performance.now());

    for (const [id, state] of grenades) {
      let mesh = this.meshes.get(id);
      if (!mesh) {
        mesh = new THREE.Mesh(this.geometries[state.kind], this.materials[state.kind]);
        mesh.castShadow = true;
        this.meshes.set(id, mesh);
        this.scene.add(mesh);
      }
      mesh.position.set(state.position.x, state.position.y, state.position.z);
      // Canisters and bottles tumble in flight; the sphere would not show it.
      if (state.kind !== "frag") mesh.rotation.x += 0.15;
    }

    for (const [id, mesh] of this.meshes) {
      if (!grenades.has(id)) {
        this.scene.remove(mesh);
        this.meshes.delete(id);
      }
    }
  }
}
