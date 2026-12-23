import * as THREE from 'three';
import { Rng, type MapLayout, type Vec3 } from '@threejs-shooter/shared';
import type { Quad } from '../core/QuadSheet';
import { windowArt, type WindowArt } from './streetAtlas';

/** A pane of glass in a building model, in the model's own metres. */
export interface Pane {
  at: readonly [x: number, y: number, z: number];
  /** Turn about the vertical away from facing +Z. */
  turn: number;
  size: readonly [width: number, height: number];
  /** What may be behind it. */
  behind: readonly WindowArt[];
  /** How often someone is home. */
  lit: number;
}

const HOMES: readonly WindowArt[] = [
  'window-curtains', 'window-parted', 'window-blinds', 'window-shade', 'window-curtains', 'window-parted',
  'window-shelves', 'window-dim', 'window-shade', 'window-dim', 'window-figure',
];
const OFFICES: readonly WindowArt[] = ['window-blinds', 'window-parted', 'window-blinds', 'window-shade', 'window-curtains'];

const BACK = Math.PI, EAST = Math.PI / 2, WEST = -Math.PI / 2;
const across = (xs: readonly number[], pane: (x: number) => Pane): Pane[] => xs.map(pane);

/** Two floors of offices over two display windows, as built by `model-noir-district.py`, just wide enough to cover its flat panes. */
function storefront(depth: number, floors: readonly (readonly [x: number, y: number])[], display: WindowArt): Pane[] {
  return [
    ...floors.map(([x, y]): Pane => ({ at: [x, y, -depth - .117], turn: BACK, size: [.94, 1.38], behind: OFFICES, lit: 1 })),
    ...across([-3, 3], x => ({ at: [x, 1.4, -depth - .207], turn: BACK, size: [1.95, 1.87], behind: [display], lit: 1 })),
  ];
}
/** The upstairs windows the model marks as lit; the rest are dark glass. */
const upstairs = (columns: readonly number[]): [number, number][] =>
  [4.5, 6.6].flatMap(y => columns.filter(x => (((x + Math.floor(y)) % 3) + 3) % 3 !== 0).map((x): [number, number] => [x, y]));

const PANES: Record<string, readonly Pane[]> = {
  bank: storefront(4, upstairs([-5, -3, -1, 1, 3, 5]), 'display-bank'),
  'pawn-store': storefront(3.5, upstairs([-4, -2, 0, 2, 4]), 'display-pawn'),
  // `add-noir-buildings.py`: three floors on every side, set back in the brick.
  tenement: [1.75, 4.15, 6.15].flatMap((y): Pane[] => {
    const home = { size: [.88, 1.18], behind: HOMES, lit: .5 } as const;
    return [
      ...across([-2.2, 0, 2.2], x => ({ ...home, at: [x, y, 3.786], turn: 0 })),
      ...across([-2.4, 0, 2.4], z => ({ ...home, at: [3.286, y, z], turn: EAST })),
      ...across([-2.4, 0, 2.4], z => ({ ...home, at: [-3.286, y, z], turn: WEST })),
    ];
  }),
  // Glass on the upright side of each sawtooth.
  warehouse: [-1.75, .5, 2.75].map((z): Pane =>
    ({ at: [0, 5.625, z - .014], turn: 0, size: [13.7, .75], behind: ['skylight'], lit: 1 })),
  shop: across([-2.8, 2.8], x => ({ at: [x, 2.01, 4.134], turn: 0, size: [1.36, 1.32], behind: ['window-shelves', 'window-parted'], lit: 1 })),
};

export interface PlacedPane extends Pane { centre: THREE.Vector3; right: THREE.Vector3; scale: number }

/** Every window of one placed building, in the world. */
export function panesOf(kind: string, { position, rotation = 0, scale = 1 }: { position: Vec3; rotation?: number; scale?: number }): PlacedPane[] {
  return (PANES[kind] ?? []).map(pane => ({
    ...pane, scale,
    centre: new THREE.Vector3(...pane.at).multiplyScalar(scale).applyAxisAngle(THREE.Object3D.DEFAULT_UP, rotation).add(position),
    right: new THREE.Vector3(1, 0, 0).applyAxisAngle(THREE.Object3D.DEFAULT_UP, rotation + pane.turn),
  }));
}

/**
 * Pictures of lamplit rooms, one for each window with somebody home. The
 * building models only have flat panes, and one flat orange looked like paint.
 */
export function litWindows(map: MapLayout): Quad[] {
  const rng = new Rng(4747);
  const buildings = [...map.buildings, ...map.props, { ...map.shop, type: 'shop' }];
  return buildings.flatMap(building => panesOf(building.type, building).flatMap((pane): Quad[] => {
    const home = rng.next() < pane.lit, art = pane.behind[rng.int(pane.behind.length)], glow = rng.range(.55, 1.25);
    if (!home) return [];
    return [{
      centre: pane.centre, right: pane.right, up: THREE.Object3D.DEFAULT_UP,
      size: [pane.size[0] * pane.scale, pane.size[1] * pane.scale], uv: windowArt(art).uv, tint: [glow, glow, glow],
    }];
  }));
}
