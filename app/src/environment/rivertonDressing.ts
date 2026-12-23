import type { StreetArt, WindowArt } from './streetAtlas';

/** The camera only ever sees the sides of things that face south (+Z) or east (+X). */
export type Side = 'south' | 'east';

/** A place on the wall of an object in the level, so it moves along when the level is edited. */
export interface OnWall {
  /** Id of the object in `shared/levels/default.json`; nothing is drawn if it is gone. */
  on: string;
  side: Side;
  /** Metres to the right of the wall's middle, as the player sees it. */
  along?: number;
  /** Metres from the foot of the object to the middle of the thing. */
  height: number;
}

export interface WallArt extends OnWall { art: StreetArt; scale?: number }
export interface WallSign extends OnWall { art: WindowArt; width: number; /** How far its face stands off the wall. */ off?: number }
/** Candela; street lamps have 300. */
export interface WallLight extends OnWall { power?: number }

/** Painted straight onto the wall: the bricks keep showing through. */
export const PAINTED: readonly WallArt[] = [
  { on: 'bank-street-bank', side: 'south', height: 6.05, art: 'ad-safe' },
  { on: 'market-shop', side: 'east', height: 2.05, art: 'ad-trust' },
  // The loading yard.
  { on: 'loading-warehouse', side: 'south', height: 4.15, art: 'ad-logistics' },
  { on: 'loading-warehouse', side: 'south', along: 5.2, height: 2.2, art: 'stencil-dock' },
  { on: 'perimeter-2', side: 'south', along: -12.4, height: 2.3, art: 'ad-harbor' },
  { on: 'perimeter-2', side: 'south', along: 11.4, height: 1.8, art: 'tag-cops', scale: 1.05 },
  { on: 'loading-container', side: 'south', along: .7, height: 1.2, art: 'tag-loves', scale: 1.2 },
  { on: 'blue-side-screen', side: 'east', height: 1.2, art: 'tag-kings', scale: 1.2 },
  // Bank Street, on the yard's front.
  { on: 'blue-court-gate-1', side: 'south', height: 1.5, art: 'stencil-keepout', scale: 1.2 },
  { on: 'blue-yard-front-0', side: 'south', along: -.3, height: 1.4, art: 'tag-loves', scale: 1.2 },
  { on: 'blue-yard-front-2', side: 'south', along: .8, height: 1.3, art: 'tag-cash', scale: .9 },
  { on: 'blue-yard-front-3', side: 'south', height: 1.3, art: 'ad-smoke', scale: .94 },
  // The top of Mercer Street, and the pawn shop's corner.
  { on: 'perimeter-3', side: 'east', along: .4, height: 1.7, art: 'tag-kings', scale: 1.4 },
  { on: 'perimeter-6', side: 'south', along: -6, height: 1.8, art: 'tag-kings', scale: 1.4 },
  // Hotel Row.
  { on: 'perimeter-13', side: 'east', along: -11.6, height: 1.85, art: 'ad-smoke' },
  { on: 'perimeter-13', side: 'east', along: -16, height: 1.9, art: 'stencil-keepout' },
  { on: 'perimeter-13', side: 'east', along: 15.7, height: 1.8, art: 'tag-loves', scale: 1.2 },
  { on: 'market-container', side: 'east', along: 1.8, height: 1.35, art: 'stencil-dock', scale: .8 },
  { on: 'market-container', side: 'east', along: -1.4, height: 1.2, art: 'tag-kings' },
  // The blue court, the service yard and the red court.
  { on: 'perimeter-15', side: 'east', along: 7.6, height: 1.75, art: 'tag-cops' },
  { on: 'blue-courtyard-screen', side: 'south', along: .3, height: 1.15, art: 'tag-kings', scale: 1.2 },
  { on: 'red-yard-front-1', side: 'south', along: -1.4, height: 1.35, art: 'tag-cops', scale: .9 },
  { on: 'red-yard-front-3', side: 'south', along: .6, height: 1.4, art: 'stencil-parking', scale: 1.1 },
  { on: 'red-yard-side-1', side: 'east', height: 1.3, art: 'stencil-dock' },
  { on: 'service-container', side: 'south', along: .8, height: 1.3, art: 'tag-loves' },
  { on: 'red-courtyard-screen', side: 'south', height: 1.2, art: 'tag-cops', scale: .78 },
  { on: 'red-side-screen', side: 'east', height: 1.3, art: 'stencil-keepout' },
  { on: 'red-court-side-1', side: 'east', height: 1.35, art: 'tag-kings', scale: 1.2 },
  // Leaks and rust below gutters, ledges and brackets.
  { on: 'bank-street-bank', side: 'south', along: 3.2, height: 7.4, art: 'run-lime' },
  { on: 'market-shop', side: 'east', along: -3.1, height: 2.3, art: 'run-damp' },
  { on: 'market-shop', side: 'east', along: 3.1, height: 2.6, art: 'run-rust' },
  { on: 'market-shop', side: 'south', along: 4.2, height: 2.1, art: 'run-damp', scale: .9 },
  { on: 'north-tenement', side: 'south', along: -1.1, height: 5.6, art: 'run-lime' },
  { on: 'service-tenement', side: 'east', along: -3, height: 2, art: 'run-damp' },
  { on: 'row-tenement', side: 'east', along: 3, height: 2, art: 'run-damp' },
  { on: 'row-tenement', side: 'south', along: 1.1, height: 5.9, art: 'run-damp' },
  { on: 'loading-warehouse', side: 'south', along: 1.2, height: 2.9, art: 'run-rust', scale: 1.4 },
  { on: 'loading-warehouse', side: 'south', along: -5.6, height: 3.6, art: 'run-rust', scale: 1.6 },
  { on: 'perimeter-2', side: 'south', along: -8.6, height: 1.9, art: 'run-damp' },
  { on: 'perimeter-13', side: 'east', along: -7, height: 1.9, art: 'run-damp' },
  { on: 'perimeter-15', side: 'east', along: 11.4, height: 1.9, art: 'run-lime' },
];

/** Paper pasted on walls, in rows of `count`, slightly crooked and overlapping. */
export const POSTERS: readonly (OnWall & { count: number; first: number })[] = [
  { on: 'north-tenement', side: 'south', along: 1.1, height: 1.45, count: 1, first: 2 },
  { on: 'north-tenement', side: 'south', along: -1.1, height: 1.5, count: 1, first: 0 },
  { on: 'service-tenement', side: 'east', along: 1.2, height: 1.45, count: 1, first: 4 },
  { on: 'service-tenement', side: 'east', along: -1.2, height: 1.5, count: 1, first: 3 },
  { on: 'row-tenement', side: 'east', along: -1.2, height: 1.5, count: 1, first: 1 },
  { on: 'perimeter-13', side: 'east', along: 4.8, height: 1.55, count: 2, first: 5 },
  { on: 'blue-yard-front-1', side: 'south', along: -.6, height: 1.45, count: 5, first: 0 },
  { on: 'blue-yard-side-1', side: 'east', along: .1, height: 1.45, count: 2, first: 3 },
  { on: 'red-yard-front-2', side: 'south', along: -1.2, height: 1.45, count: 4, first: 2 },
  { on: 'red-court-gate-1', side: 'south', along: .2, height: 1.45, count: 2, first: 4 },
];

export const SIGNS: readonly WallSign[] = [
  { on: 'service-tenement', side: 'east', along: 1.2, height: 5.1, width: .78, art: 'neon-hotel' },
  { on: 'north-tenement', side: 'south', along: 1.1, height: 3.35, width: .74, art: 'neon-bar' },
  { on: 'pawn-corner', side: 'south', along: .8, height: 9, width: 4.6, off: -.3, art: 'neon-guns' },
  { on: 'market-shop', side: 'south', height: 3.43, width: 3.5, off: .3, art: 'neon-market' },
];

export const WALL_LIGHTS: readonly WallLight[] = [
  { on: 'market-shop', side: 'east', along: -1.9, height: 3.62 },
  { on: 'market-shop', side: 'east', along: 1.9, height: 3.62 },
  { on: 'bank-street-bank', side: 'south', along: -1.8, height: 8.55, power: 130 },
  { on: 'bank-street-bank', side: 'south', along: 1.8, height: 8.55, power: 130 },
  { on: 'loading-warehouse', side: 'south', along: -2.6, height: 5.15, power: 130 },
  { on: 'loading-warehouse', side: 'south', along: 2.6, height: 5.15, power: 130 },
  { on: 'perimeter-2', side: 'south', along: -12.4, height: 3.3 },
  { on: 'perimeter-2', side: 'south', along: 11.4, height: 3.3 },
  { on: 'perimeter-6', side: 'south', along: -6, height: 3.3 },
  { on: 'perimeter-13', side: 'east', along: -11.6, height: 3.3 },
  { on: 'perimeter-13', side: 'east', along: 4.8, height: 3.3 },
  { on: 'perimeter-15', side: 'east', along: 7.6, height: 3.3 },
  { on: 'row-tenement', side: 'east', along: 1.2, height: 3.3 },
  // Red's yard and court have only low walls facing the camera.
  { on: 'red-yard-front-1', side: 'south', along: -1.4, height: 2.42, power: 60 },
  { on: 'red-yard-front-2', side: 'south', along: -1.2, height: 2.42, power: 60 },
  { on: 'red-yard-side-1', side: 'east', height: 2.42, power: 60 },
  { on: 'red-court-gate-1', side: 'south', along: .2, height: 2.42, power: 60 },
  { on: 'red-court-side-1', side: 'east', height: 2.42, power: 60 },
  // Beyond the walls, so the dark has some depth.
  { on: 'backdrop-quay', side: 'south', along: -3, height: 5.2, power: 130 },
];

type Spot = readonly [x: number, z: number, turn: number];
export interface StreetFixture {
  art: StreetArt;
  /** Darkens the picture, or tints it: all of it is wet. */
  tone: number | readonly [number, number, number];
  /** Stretches the picture across and along. */
  scale?: readonly [number, number];
  at: readonly Spot[];
}

/** The streets are laid out alike on both sides of the square. */
const opposite = (spots: readonly Spot[]): Spot[] => [...spots, ...spots.map(([x, z, turn]): Spot => [-x, -z, turn + Math.PI])];
const evenly = (count: number, spot: (i: number) => Spot): Spot[] => Array.from({ length: count }, (_, i) => spot(i));
const ALONG_X = Math.PI / 2, ALONG_Z = 0;
/** Worn stripes are strips of the bar that crossings are made of. */
const STRIPE = .2, YELLOW = [.78, .56, .16] as const;

/** Things set into or painted on the street. */
export const STREET_FIXTURES: readonly StreetFixture[] = [
  // Crossings, where the kerbs go down: bars along the road, side by side across it.
  { art: 'crossing', tone: .62, at: opposite([
    ...evenly(6, i => [-6.5, -14.2 + i * 1.28, ALONG_X]),
    ...evenly(6, i => [11.8 + i * 1.28, -2.5, ALONG_Z]),
  ]) },
  // Where cars wait for them, on the right-hand side of the road.
  { art: 'crossing', tone: .55, scale: [.6, 1.08], at: opposite([[-9.2, -9.1, ALONG_Z], [-3.8, -12.9, ALONG_Z], [13.1, -5.2, ALONG_X], [16.9, .2, ALONG_X]]) },
  // Down the middle of the road.
  { art: 'crossing', tone: YELLOW, scale: [STRIPE, .95], at: opposite([
    ...[-28.6, -24.2, -19.8, -15.4, -11, -1.6, 2.8, 7.2].map((x): Spot => [x, -11, ALONG_X]),
    ...[-25.6, -21.2, -16.8, 1.9].map((z): Spot => [15, z, ALONG_Z]),
  ]) },
  // No stopping in front of the bank or the pawn shop.
  { art: 'crossing', tone: YELLOW, scale: [STRIPE * .8, 1.02], at: opposite([
    ...evenly(2, (i): Spot => [-30.38, -12.6 + i * 3.2, ALONG_Z]),
    ...evenly(3, (i): Spot => [-28.4 + i * 3.2, -14.38, ALONG_X]),
  ]) },
  { art: 'manhole', tone: .42, at: [
    [-16.4, -9.4, .3], [-26.4, -10, .5], [2.4, -13.2, 1.1], [15.6, -13, .7], [13.4, -23, 2], [-20.6, -22.4, 0], [-1, -20.4, .9],
    [15.8, 10.2, 1.4], [26.6, 12.4, .2], [-2.8, 13.2, .5], [-15.9, 9.6, .1], [-13.6, 17.4, 1.9], [21.4, 21, .6], [.6, 21, 2.4],
  ] },
  // Set in the gutter, against the kerb.
  { art: 'drain', tone: .4, at: opposite([
    [-14.6, -14.69, 0], [5.4, -14.69, 0], [3.2, -7.31, 0], [-20.4, -7.31, 0],
    [11.31, -19.4, Math.PI / 2], [11.31, 3.4, Math.PI / 2], [18.69, -12.8, Math.PI / 2], [18.69, -26.2, Math.PI / 2],
  ]) },
  // The bank and the pawn shop are where money gets dropped.
  { art: 'litter-notes', tone: .9, at: [[-33, -8.6, .4], [31.6, 7.4, 2.1]] },
];
