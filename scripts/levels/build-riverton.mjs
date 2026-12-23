/** Authored asymmetric district. Run with Node 22 from the repository root. */
import { writeFileSync } from 'node:fs';

const objects = [];
const add = (id, type, x, z, rotation = 0, scale = 1, y = 0) => objects.push({
  id, type, transform: {
    position: { x, y, z }, rotation: { x: 0, y: rotation, z: 0 },
    scale: { x: scale, y: scale, z: scale },
  },
});

// Deep recesses separate the bank court, loading yard, service loop and quay.
// Overlapping axis-aligned wall ends match the shared AABB movement model.
const outline = [
  [-38,-24], [-16,-24], [-16,-16], [-8,-16], [-8,-34], [12,-34],
  [12,-12], [22,-12], [22,-6], [38,-6], [38,14], [30,14],
  [30,30], [12,30], [12,24], [2,24], [2,32], [-14,32],
  [-14,16], [-24,16], [-24,8], [-38,8],
];
outline.forEach(([x,z], i) => {
  const [nx,nz] = outline[(i+1) % outline.length];
  objects.push({id:`perimeter-${i}`,type:'wall',transform:{
    position:{x:(x+nx)/2,y:1.75,z:(z+nz)/2},rotation:{x:0,y:0,z:0},
    scale:{x:Math.abs(nx-x)+.6,y:3.5,z:Math.abs(nz-z)+.6},
  }});
});

// Facades define spaces. Tenement islands create loops through the district.
add('bank-street-bank','bank',-33,-1,Math.PI/2);
add('market-shop','shop',-8,0);
add('pawn-corner','pawn-store',33,3,-Math.PI/2);
add('loading-warehouse','warehouse',2,-29);
add('north-tenement','tenement',1,-12);
add('service-tenement','tenement',-7,15);
// Inaccessible neighboring blocks fill recesses outside the playable streets.
add('backdrop-north-recess','tenement',18,-23,0,1.2);
add('backdrop-west-recess','tenement',-28,25,Math.PI/2,1.4);
add('backdrop-bank-recess','tenement',-12,-27,0,.85);

add('loading-container','shipping-container',-5,-20,Math.PI/2);
add('quay-container','shipping-container',23,-3);
add('service-container','shipping-container',-8,28);
add('market-container','shipping-container',6,5,Math.PI/2);

// Different-shaped spawn pockets have alternate exits and screened approaches.
add('blue-courtyard-screen','graffiti-wall',-25,-15);
add('blue-side-screen','concrete-wall',-20,-20,Math.PI/2);
add('red-courtyard-screen','graffiti-wall',23,20);
add('red-side-screen','concrete-wall',16,25,Math.PI/2);

// Parked vehicles and work areas provide cover beside clear crossings.
add('bank-corner-sedan','sedan',-22,-4,.12);
add('bank-street-roadblock','roadblock',-18,7,Math.PI/2);
add('market-delivery-van','minivan',-10,-9,Math.PI/2);
add('market-roadblock','roadblock',8,-4);
add('quay-bus-stop','minibus',24,11,.12);
add('quay-crossing-roadblock','roadblock',16,6,Math.PI/2);
add('loading-forklift','forklift',7,-21,Math.PI/2);
add('loading-tarp-cover','tarp-crates',0,-22);
add('service-tarp-cover','tarp-crates',-11,22);
add('quay-tarp-cover','tarp-crates',32,11);
add('market-cover-panel','cover-panel',-17,0,Math.PI/2);
add('service-fire','fire-barrel',-11,30);
add('loading-fire','fire-barrel',10,-27);
add('quay-explosive','explosive-barrel',26,-3);
add('service-explosive','explosive-barrel',-3,28);
add('quay-tires','tire-stack',35,10);
add('pawn-alarm','alarm-zone',28,7);
add('loading-warning','warning-light',10,-23);

// Ground crates use a centered pivot: their bases must stay at y=0.
const stacks = [
  ['blue-supplies',-35,-21,3], ['bank-delivery',-27,5,3],
  ['market-stock',-11,5.5,3], ['loading-stock',8,-18,3],
  ['quay-stock',24,0,3], ['service-stock',-12.8,18,3],
  ['red-supplies',26,27,3], ['pawn-stock',36,-3,2],
];
for (const [id,x,z,count] of stacks) {
  for (let i=0;i<count;i++) add(`${id}-${i}`,'crate',x+(i%2)*1.15,z+Math.floor(i/2)*1.15,0,1,.5);
  if (count>=3) add(`${id}-top`,'crate',x,z,0,1,1.5);
}

for (const [id,x,z] of [['loading',3,-22],['service',-11,26],['pawn',30,-3]]) {
  add(`${id}-pallet`,'pallet',x,z);
  add(`${id}-barrel`,'oil-barrel',x+1.3,z);
  add(`${id}-bag`,'trash-bag',x+1.4,z+1);
}
add('bank-steps','stairs',-28,-1,Math.PI/2);
add('pawn-steps','stairs',28,3,-Math.PI/2);
add('bank-direction','signpost',-18,-12,Math.PI/2);
add('quay-direction','signpost',13,14);
for (const [i,x,z,r] of [
  [0,-29,-13,0], [1,-24,6,Math.PI], [2,-6,-18,0], [3,10,-15,0],
  [4,13,1,Math.PI], [5,-1,21,Math.PI], [6,28,18,Math.PI],
]) add(`street-light-${i}`,'street-light',x,z,r);
for (const [i,x,z] of [[0,-36,5],[1,-21,13],[2,-12,30],[3,35,-3]]) {
  add(`street-tree-${i}`,'tree',x,z,0,.8);
  add(`street-bush-${i}`,'bush',x+1.4,z);
}
for (const [i,x,z] of [[0,6,-24],[1,7,-24],[2,26,8],[3,27,8]]) add(`work-cone-${i}`,'traffic-cone',x,z);

const spawnPoints = [
  ...[[-32,-18],[-29,-20],[-26,-20],[-32,-15],[-29,-16]].map(([x,z],i)=>({id:`blue-bank-court-${i}`,team:'blue',position:{x,y:1,z}})),
  ...[[21,26],[24,25],[27,23],[20,23],[24,28]].map(([x,z],i)=>({id:`red-quay-court-${i}`,team:'red',position:{x,y:1,z}})),
];
const level = {schemaVersion:2,id:'default',name:'Riverton — Crooked Mile',seed:20260913,groundSize:84,objects,spawnPoints};
writeFileSync(new URL('../../shared/levels/default.json',import.meta.url),JSON.stringify(level,null,2)+'\n');
console.log(`Authored ${objects.length} objects, ${spawnPoints.length} spawns.`);
