/**
 * Riverton, the default level: four streets round a market square. Run with
 * Node 22 from the repository root; docs/levels/riverton.md explains the plan.
 *
 * x runs east and z runs south. The plan is point-symmetric: every wall, kerb
 * and piece of cover has a twin of the same size on the other side of (0, 0),
 * so blue (north-west) and red (south-east) fight over the same ground. Only
 * what it is differs: a bus here is a container there.
 */
import { writeFileSync } from 'node:fs';

const EAST = -Math.PI / 2, SOUTH = Math.PI, QUARTER = Math.PI / 2;
const objects = [];
const place = (id, type, [x, y, z], rotation, [sx, sy, sz]) => objects.push({
  id, type, transform: { position: { x, y, z }, rotation: { x: 0, y: rotation, z: 0 }, scale: { x: sx, y: sy, z: sz } },
});
/** Heights are above whatever ground is there, so nothing here needs to know about kerbs. */
const add = (id, type, x, z, rotation = 0, scale = 1, y = 0) => place(id, type, [x, y, z], rotation, [scale, scale, scale]);
/** One object north-west of the centre and one like it opposite; the second can be of another kind. */
const twins = ([id, type, turn = 0], [otherId, otherType = type, otherTurn = turn], x, z) => {
  add(id, type, x, z, turn);
  add(otherId, otherType, -x, -z, otherTurn);
};
const wall = (id, x0, z0, x1, z1, height, thickness) => place(id, 'wall', [(x0 + x1) / 2, height / 2, (z0 + z1) / 2], 0,
  [Math.abs(x1 - x0) + thickness, height, Math.abs(z1 - z0) + thickness]);

// ---------------------------------------------------------------- the edge

// Overlapping axis-aligned wall ends match the shared AABB movement model.
const outline = [
  [-38,-30], [-26,-30], [-26,-27], [8,-27], [8,-31], [22,-31], [22,4], [38,4],
  [38,30], [26,30], [26,27], [-8,27], [-8,31], [-22,31], [-22,-4], [-38,-4],
];
outline.forEach(([x, z], i) => wall(`perimeter-${i}`, x, z, ...outline[(i + 1) % outline.length], 3.5, .6));

// Lower walls keep the yards and the spawn courts apart from the streets. The openings are
// ways in; the two of each yard on the enemy's side have a lift gate (see "gates and alarms").
const partitions = {
  'court-gate': [[-38,-18,-35,-18], [-29.5,-18,-26,-18]],
  'court-side': [[-26,-26.7,-26,-25], [-26,-21,-26,-18]],
  'yard-front': [[-26,-18,-22,-18], [-17,-18,-10,-18], [-10,-18,-3,-18], [2,-18,8,-18]],
  'yard-side': [[8,-26.7,8,-25], [8,-20.5,8,-18]],
};
for (const [name, pieces] of Object.entries(partitions)) pieces.forEach(([x0, z0, x1, z1], i) => {
  wall(`blue-${name}-${i}`, x0, z0, x1, z1, 2.6, .4);
  wall(`red-${name}-${i}`, -x0, -z0, -x1, -z1, 2.6, .4);
});

// ------------------------------------------------------------ the pavements

// Plain rectangles. Where they touch they become one, and the kerb goes round the lot.
const pave = (id, x0, z0, x1, z1) => place(id, 'pavement', [(x0 + x1) / 2, 0, (z0 + z1) / 2], 0, [Math.abs(x1 - x0), 1, Math.abs(z1 - z0)]);
pave('pavement-market-square', -11, -7, 11, 7);
for (const [name, twin, x0, z0, x1, z1] of [
  ['bank-front', 'quay-end', -46, -18, -31, -4],
  ['bank-street-north', 'quay-street-south', -40, -18, 8, -15],
  ['bank-street-south', 'quay-street-north', -40, -7, -19, 0],
  ['blue-court', 'red-court', -40, -32, -26, -18],
  ['mercer-street-west', 'hotel-row-east', 8, -33, 11, -15],
  ['mercer-street-end', 'hotel-row-end', 8, -39, 24, -28],
  ['mercer-street-east', 'hotel-row-west', 19, -33, 24, -4],
]) {
  pave(`pavement-${name}`, x0, z0, x1, z1);
  pave(`pavement-${twin}`, -x0, -z0, -x1, -z1);
}
// The buildings on these two stand further back than their twins across the square.
pave('pavement-hotel-lots', -30, -4, -19, 20);
pave('pavement-pawn-lot', 19, -4, 40, 4);

// Kerbs go down at the crossings and at the gates of the yards.
for (const [name, x, z, width] of [
  ['bank-crossing-north', -6.5, -15, 3], ['bank-crossing-south', -6.5, -7, 3],
  ['mercer-crossing-west', 11, -2.5, 3], ['mercer-crossing-east', 19, -2.5, 3],
  ['west-gate-street', -19.5, -15, 4], ['west-gate-yard', -19.5, -18, 4],
  ['east-gate-street', -.5, -15, 4], ['east-gate-yard', -.5, -18, 4],
  ['side-gate-street', 11, -22.75, 3.4], ['side-gate-yard', 8, -22.75, 3.4],
  ['court-gate', -26, -23, 2.4],
]) {
  place(`dropped-blue-${name}`, 'dropped-kerb', [x, 0, z], 0, [width, 1, 1]);
  place(`dropped-red-${name}`, 'dropped-kerb', [-x, 0, -z], 0, [width, 1, 1]);
}

// ------------------------------------------------------------ the buildings

// The camera looks north-west. It sees only south and east walls, and a tall
// building hides the street behind it. So the tall ones stand along the north
// and west edges, or with nothing but closed ground behind them, and what
// stands between the streets is low. A facade is the model's -Z side.
add('market-shop', 'shop', 0, 0);
add('bank-street-bank', 'bank', -41.4, -11, EAST);
add('loading-warehouse', 'warehouse', -9, -31.4);
add('north-tenement', 'tenement', 15, -34.6);
add('pawn-corner', 'pawn-store', 32.6, 1.1, SOUTH);
add('service-tenement', 'tenement', -25.1, 3.5);
add('row-tenement', 'tenement', -25.1, 14);
// Out of reach, over the walls.
add('backdrop-court', 'tenement', -31, -37.4, 0, 1.15);
add('backdrop-yard', 'tenement', 3.6, -35.6, QUARTER);
add('backdrop-bank', 'tenement', -44.6, -24, 0, 1.1);
add('backdrop-west', 'tenement', -35.4, 9, QUARTER, 1.1);
add('backdrop-quay', 'warehouse', 34.5, -14);
add('backdrop-quay-container', 'shipping-container', 28, -24, .2);
add('backdrop-quay-stack', 'shipping-container', 33, -22.4, -.1);
// South of the wall these have to stay low, or they would cover the yard behind them.
add('backdrop-south-container', 'shipping-container', 2.4, 33.6, .06);
add('backdrop-south-stack', 'shipping-container', 9.8, 35.2, -.1);
add('backdrop-south-bus', 'minibus', 18.6, 33.4, QUARTER + .04);
add('backdrop-south-crates', 'tarp-crates', -4.4, 31.6, .3);

// ------------------------------------------------------------- the streets

// Parked along the kerb, turned so that lit lamps face the camera.
add('bank-corner-sedan', 'sedan', -11.4, -13.85, QUARTER);
add('quay-corner-sedan', 'sedan', 11.4, 13.85, QUARTER);
add('market-delivery-van', 'minivan', -25, -8.15, EAST);
add('pawn-delivery-van', 'minivan', 25, 8.15, EAST);
add('quay-bus-stop', 'minibus', 17.7, -21, SOUTH);
add('market-container', 'shipping-container', -17.6, 21, QUARTER);

// A barricade halfway down each long street, and roadworks at the junctions.
twins(['bank-barricade-crates', 'tarp-crates', .12], ['quay-barricade-crates', 'tarp-crates'], 3.4, -11.6);
twins(['market-roadblock', 'roadblock', .06], ['quay-crossing-roadblock'], 1, -9.1);
twins(['loading-fire', 'fire-barrel'], ['service-fire'], 5.5, -10.4);
twins(['mercer-works-west', 'roadblock', QUARTER], ['hotel-works-east'], 13.2, -9.2);
twins(['mercer-works-south', 'roadblock', .3], ['hotel-works-north'], 16.6, -6.2);
twins(['loading-warning', 'warning-light'], ['service-warning'], 14.6, -7.2);
twins(['mercer-works-panel', 'cover-panel', QUARTER], ['market-cover-panel'], 16.6, 1.4);
twins(['bank-street-roadblock', 'roadblock', QUARTER + .1], ['pawn-street-roadblock'], -22.4, -12.6);
twins(['quay-explosive', 'explosive-barrel'], ['service-explosive'], 18.1, -16.6);
[[14.4,-10.6], [15.5,-9.9], [15.9,-8.5]].forEach(([x, z], i) => twins([`work-cone-${i}`, 'traffic-cone'], [`work-cone-${i + 3}`], x, z));

// ---------------------------------------------------------- courts and yards

twins(['blue-courtyard-screen', 'graffiti-wall'], ['red-courtyard-screen'], -32.2, -20.6);
twins(['blue-side-screen', 'concrete-wall', QUARTER], ['red-side-screen'], -23.4, -23.4);
twins(['loading-container', 'shipping-container'], ['service-container'], -13.2, -24.8);
twins(['loading-forklift', 'forklift', QUARTER], ['service-tarp-cover', 'tarp-crates', QUARTER], -4.6, -23);
twins(['loading-tarp-cover', 'tarp-crates'], ['service-tarp-stack'], 4.6, -20.4);
twins(['loading-tires', 'tire-stack'], ['service-tires'], 1.9, -25.9);
// Opposite the steps of the bank, and as big.
add('quay-tarp-cover', 'tarp-crates', 36.2, 11.1, QUARTER);
add('bank-steps', 'stairs', -36.4, -11, QUARTER);

// --------------------------------------------------------- gates and alarms

/** A thing for both teams, each on their own side, facing the same way for the camera. `extra`: what else there is to it. */
const both = (name, type, x, z, turn = 0, scale = 1, extra = () => ({})) => {
  for (const [team, side] of [['blue', 1], ['red', -1]]) {
    add(`${team}-${name}`, type, side * x, side * z, turn, scale);
    Object.assign(objects.at(-1), extra(team));
  }
};
// The way into a yard from the middle and from the cross street. They hang inside the wall, clear of the kerb.
both('yard-gate', 'fence-gate', -.5, -18.36, 0, 1.1);
both('side-gate', 'fence-gate', 7.64, -22.75, QUARTER);
// What there is to break in for, and what goes off when somebody does. The case stands clear of the
// wall behind it, which would hide red's from the camera, with room to walk round it.
both('stash', 'stash', .8, -23.1);
both('yard-alarm', 'alarm-zone', -.5, -23.4, 0, 1, team => ({ team, gates: [`${team}-yard-gate`, `${team}-side-gate`] }));
// On the screen inside the front opening of the court: nobody walks into a spawn unnoticed.
both('court-alarm', 'alarm-zone', -32.2, -20.16, 0, 1, team => ({ team }));
// Beside the crossing where most people get shot.
both('smoke', 'smoke-zone', -4.2, -8.9, 0, 1.25);

// Ground crates use a centred pivot: their bases must stay at y=0.
for (const [id, twin, x, z, count] of [
  ['blue-supplies', 'red-supplies', -36.4, -28.2, 3], ['bank-delivery', 'pawn-stock', -34.9, -6.3, 3],
  ['loading-stock', 'service-stock', 4.8, -25.2, 3], ['yard-stock', 'depot-stock', -12.6, -19.6, 2],
  ['market-stock', 'quay-stock', -7.6, -1.4, 3],
]) for (const [name, side] of [[id, 1], [twin, -1]]) {
  for (let i = 0; i < count; i++) add(`${name}-${i}`, 'crate', side * (x + (i % 2) * 1.15), side * (z + Math.floor(i / 2) * 1.15), 0, 1, .5);
  if (count >= 3) add(`${name}-top`, 'crate', side * x, side * z, 0, 1, 1.5);
}
for (const [id, twin, x, z] of [['loading', 'service', -1.6, -25.4], ['pawn', 'hotel', 20.6, 1.6]]) for (const [name, side] of [[id, 1], [twin, -1]]) {
  add(`${name}-pallet`, 'pallet', side * x, side * z);
  add(`${name}-barrel`, 'oil-barrel', side * (x + .1), side * (z - 1.2));
  add(`${name}-bag`, 'trash-bag', side * (x + .2), side * (z + 1.1));
}

// Things that line a pavement, just behind the kerb.
twins(['bank-direction', 'signpost', QUARTER], ['quay-direction'], 9.8, -6.1);
// Few enough that no more than six are in view: that is how many the game lights at once.
// The market is lit by its own wall lamps, and so are the yards and courts.
[[-26.8,-15.7,EAST], [-10.2,-15.7,EAST], [10.3,-26.4,0], [19.7,-10.8,Math.PI]].forEach(([x, z, turn], i) => {
  add(`street-light-${i}`, 'street-light', x, z, turn);
  add(`street-light-${i + 4}`, 'street-light', -x, -z, turn + Math.PI);
});
[[-8.9,3.9,.75], [-36.4,-20.2,.8], [20.6,-26.2,.8]].forEach(([x, z, scale], i) => {
  for (const [n, side] of [[i, 1], [i + 3, -1]]) add(`street-tree-${n}`, 'tree', side * x, side * z, 0, scale);
});
twins(['street-bush-0', 'bush'], ['street-bush-1'], -36.6, -22.2);
twins(['street-bush-2', 'bush'], ['street-bush-3'], 20.7, -27.6);

const spawnPoints = ['blue', 'red'].flatMap(team => [[-34,-24.8], [-32,-27.8], [-28.6,-27.6], [-35,-22.4], [-29,-24.4]].map(([x, z], i) => {
  const side = team === 'blue' ? 1 : -1;
  return { id: `${team}-court-${i}`, team, position: { x: side * x, y: 1, z: side * z } };
}));
const level = {schemaVersion:2,id:'default',name:'Riverton — Crooked Mile',seed:20260913,groundSize:84,objects,spawnPoints};
writeFileSync(new URL('../../shared/levels/default.json',import.meta.url),JSON.stringify(level,null,2)+'\n');
console.log(`Authored ${objects.length} objects, ${spawnPoints.length} spawns.`);
