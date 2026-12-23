import * as THREE from 'three';
import {type MapLayout,pavementOf,Rng} from '@threejs-shooter/shared';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {surface} from '../core/models';
import { BRICK_TILE, CONCRETE_TILE, tiledBox } from '../core/tiledBox';
import type { Quad } from '../core/QuadSheet';
import { windows } from './StreetDressing';
import { streetArt, streetTexture, windowArt, type WindowArt } from './streetAtlas';

const FAR_WINDOWS: readonly WindowArt[] = ['window-curtains', 'window-shade', 'window-blinds', 'window-dim', 'window-parted'];

/** Low-cost set dressing beyond the playable boundary plus bounded ambient motion. */
export class CityAtmosphere {
  private readonly rain:THREE.LineSegments;
  private readonly rainPositions:Float32Array;
  private readonly papers:THREE.InstancedMesh;
  private readonly rng=new Rng(613);
  private time=0;
  private readonly dummy=new THREE.Object3D();
  private readonly paperStarts:THREE.Vector3[]=[];
  constructor(scene:THREE.Scene,private readonly map:MapLayout,private readonly player:THREE.Object3D) {
    const boxes=map.walls.map(w=>w.box);
    const minX=Math.min(...boxes.map(b=>b.min.x)),maxX=Math.max(...boxes.map(b=>b.max.x));
    const minZ=Math.min(...boxes.map(b=>b.min.z)),maxZ=Math.max(...boxes.map(b=>b.max.z));
    const concrete=surface('weathered-concrete')??new THREE.MeshStandardMaterial({color:0x737b80,roughness:1});
    const masonry=surface('brick-soot')??new THREE.MeshStandardMaterial({color:0x454b50,roughness:1});
    const buildings:THREE.BufferGeometry[]=[],roofs:THREE.BufferGeometry[]=[];
    const lit:Quad[]=[];
    const box=(x:number,y:number,z:number,sx:number,sy:number,sz:number,tile:number)=>
      tiledBox(new THREE.Vector3(sx,sy,sz),tile).translate(x,y,z);
    for(const side of [-1,1])for(let i=0;i<10;i++) {
      const along=-48+i*10.5,h=this.rng.range(5,13),depth=this.rng.range(6,10);
      const north=i%2===0;
      const x=north?along:(side<0?minX-13:maxX+13),z=north?(side<0?minZ-13:maxZ+13):along;
      buildings.push(box(x,h/2,z,8,h,depth,BRICK_TILE));roofs.push(box(x,h+.1,z,8.3,.25,depth+.3,CONCRETE_TILE));
      for(let row=0;row<2;row++)for(let col=0;col<4;col++) {
        const glow=this.rng.range(.1,.6),art=FAR_WINDOWS[this.rng.int(FAR_WINDOWS.length)];
        if(this.rng.next()<.4)continue;
        lit.push({centre:new THREE.Vector3(x+(col-1.5)*1.5,2+row*2.5,z+(side<0?1:-1)*(depth/2+.025)),
          right:new THREE.Vector3(side<0?1:-1,0,0),up:THREE.Object3D.DEFAULT_UP,size:[.8,1.15],uv:windowArt(art).uv,tint:[glow,glow,glow]});
      }
    }
    scene.add(new THREE.Mesh(mergeGeometries(buildings),masonry),new THREE.Mesh(mergeGeometries(roofs),concrete),windows(lit));
    // Two draw calls for rain and drifting scraps; no lights, physics or per-frame allocations.
    this.rainPositions=new Float32Array(180*6);
    for(let i=0;i<180;i++){this.rainPositions[i*6]=this.rng.range(-22,22);this.rainPositions[i*6+1]=this.rng.range(1,18);this.rainPositions[i*6+2]=this.rng.range(-22,22);}
    const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.BufferAttribute(this.rainPositions,3).setUsage(THREE.DynamicDrawUsage));
    this.rain=new THREE.LineSegments(geometry,new THREE.LineBasicMaterial({color:0xa6b9cc,transparent:true,opacity:.16,depthWrite:false}));this.rain.frustumCulled=false;scene.add(this.rain);
    const page=new THREE.PlaneGeometry(.34,.25),[left,bottom,right,top]=streetArt('newspaper').uv;
    for(let i=0;i<4;i++)page.attributes.uv.setXY(i,i%2?right:left,i<2?top:bottom);
    this.papers=new THREE.InstancedMesh(page,new THREE.MeshStandardMaterial({map:streetTexture(),color:0x9a9080,alphaTest:.5,side:THREE.DoubleSide,roughness:1}),16);
    for(let i=0;i<16;i++)this.paperStarts.push(new THREE.Vector3(this.rng.range(minX+2,maxX-2),.035,this.rng.range(minZ+2,maxZ-2)));
    scene.add(this.papers);
  }
  update(dt:number) {
    this.time+=dt;this.rain.position.set(this.player.position.x,0,this.player.position.z);
    for(let i=0;i<180;i++) {
      const k=i*6;this.rainPositions[k+1]-=dt*13;if(this.rainPositions[k+1]<0)this.rainPositions[k+1]+=18;
      this.rainPositions[k+3]=this.rainPositions[k]+.08;this.rainPositions[k+4]=this.rainPositions[k+1]+.45;this.rainPositions[k+5]=this.rainPositions[k+2]+.03;
    }
    this.rain.geometry.attributes.position.needsUpdate=true;
    for(let i=0;i<16;i++) {
      const p=this.paperStarts[i];const x=p.x+Math.sin(this.time*.3+i)*.6,z=p.z+Math.cos(this.time*.2+i)*.5;
      this.dummy.position.set(x,pavementOf(this.map).heightAt(x,z)+.04+Math.max(0,Math.sin(this.time*.7+i))*.12,z);
      this.dummy.rotation.set(-Math.PI/2+Math.sin(this.time+i)*.15,0,this.time*.2+i);this.dummy.scale.setScalar(1);this.dummy.updateMatrix();this.papers.setMatrixAt(i,this.dummy.matrix);
    }
    this.papers.instanceMatrix.needsUpdate=true;
  }
}
