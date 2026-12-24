import type { Vec3 } from '../types';
import { aabbFromRotatedBox, type AABB } from './aabb';
import type { Team } from './teams';

export const PROP_TYPES = ['pawn-store', 'bank', 'stairs', 'shipping-container', 'sedan', 'minivan', 'minibus', 'signpost', 'tarp-crates', 'roadblock', 'concrete-wall', 'graffiti-wall', 'pallet', 'trash-bag', 'oil-barrel', 'forklift', 'fence', 'fence-gate', 'tire-stack', 'fire-barrel', 'explosive-barrel', 'smoke-zone', 'alarm-zone', 'warning-light', 'cover-panel', 'stash'] as const;
export type PropType = typeof PROP_TYPES[number];
/** A placed yard prop; `generateMap` owns placement, this module owns collision. */
export interface PropSpec {
  id: string;
  type: PropType;
  /** Ground-based origin, matching the Blender model. */
  position: Vec3;
  rotation: number;
  scale: number;
  /** Alarms only: whom it works for when a round starts, and the ids of the gates it drops. */
  team?: Team;
  gates?: readonly string[];
}

interface PropPart { center: Vec3; size: Vec3 }
/** The mast/body and lowered forks have separate collision heights. */
const PARTS: Record<PropType, readonly PropPart[]> = {
  'pawn-store': [{ center: {x:0,y:4.0,z:0}, size: {x:10,y:8,z:7} }],
  'bank': [{ center: {x:0,y:4.5,z:0}, size: {x:12,y:9,z:8} }],
  'stairs': Array.from({length:6}, (_,i) => ({center:{x:0,y:(i+1)*.1,z:1.25-i*.5},size:{x:2.4,y:(i+1)*.2,z:.5}})),
  'shipping-container': [{ center: {x:0,y:1.3,z:0}, size: {x:6,y:2.6,z:2.5} }],
  'sedan': [{ center: {x:0,y:0.75,z:0}, size: {x:1.9,y:1.5,z:4.4} }],
  'minivan': [{ center: {x:0,y:1.05,z:0}, size: {x:2,y:2.1,z:4.6} }],
  'minibus': [{ center: {x:0,y:1.3,z:0}, size: {x:2.3,y:2.6,z:6} }],
  'signpost': [{ center: {x:0,y:1.5,z:0}, size: {x:0.25,y:3,z:0.25} }],
  'tarp-crates': [{ center: {x:0,y:0.8,z:0}, size: {x:2.4,y:1.6,z:1.7} }],
  'roadblock': [{ center: {x:0,y:0.55,z:0}, size: {x:3,y:1.1,z:0.7} }],
  'concrete-wall': [{ center: {x:0,y:1.2,z:0}, size: {x:4,y:2.4,z:0.35} }],
  'graffiti-wall': [{ center: {x:0,y:1.2,z:0}, size: {x:4,y:2.4,z:0.35} }],
  'pallet': [{ center: {x:0,y:0.1,z:0}, size: {x:1.2,y:0.2,z:1} }],
  'trash-bag': [{ center: { x: 0, y: .47, z: 0 }, size: { x: .78, y: .94, z: .64 } }],
  'oil-barrel': [{ center: { x: 0, y: .46, z: 0 }, size: { x: .66, y: .92, z: .66 } }],
  fence: [{ center: { x: 0, y: 1.34, z: 0 }, size: { x: 4.18, y: 2.68, z: .18 } }],
  'fence-gate': [{ center: { x: 0, y: 1.34, z: 0 }, size: { x: 4.18, y: 2.68, z: .24 } }],
  'tire-stack': [{ center: {x:0,y:.6,z:0}, size: {x:1.15,y:1.2,z:1.15} }],
  'cover-panel': [{ center: {x:0,y:.75,z:0}, size: {x:2.4,y:1.5,z:.55} }],
  'fire-barrel': [{ center: {x:0,y:.46,z:0}, size: {x:.66,y:.92,z:.66} }],
  'explosive-barrel': [{ center: {x:0,y:.46,z:0}, size: {x:.66,y:.92,z:.66} }],
  stash: [{ center: {x:0,y:.23,z:0}, size: {x:1.3,y:.46,z:.7} }],
  'smoke-zone': [], 'alarm-zone': [], 'warning-light': [],
  forklift: [
    { center: { x: 0, y: 1.25, z: .04 }, size: { x: 1.76, y: 2.5, z: 2.55 } },
    { center: { x: 0, y: .15, z: -1.98 }, size: { x: 1.06, y: .3, z: 1.46 } },
  ],
};

/** Chain-link is traversable by projectiles; a closed gate blocks walking. */
export const isMovementOnlyProp = (type: PropType): boolean =>
  type === 'trash-bag' || type === 'fence' || type === 'fence-gate';

export const isDynamicProp = (type: PropType): boolean =>
  ['fence-gate','tire-stack','explosive-barrel','cover-panel','smoke-zone','alarm-zone'].includes(type);

export function propBoxes(prop: PropSpec): AABB[] {
  const c = Math.cos(prop.rotation), s = Math.sin(prop.rotation), k = prop.scale;
  return PARTS[prop.type].map(({ center, size }) => aabbFromRotatedBox({
    x: prop.position.x + k * (center.x * c + center.z * s),
    y: prop.position.y + k * center.y,
    z: prop.position.z + k * (-center.x * s + center.z * c),
  }, { x: size.x * k, y: size.y * k, z: size.z * k }, prop.rotation));
}
