import * as THREE from 'three';
import { loadColorTexture } from '../core/textures';
import atlas from './street-atlas.json';

/** Pictures painted by `scripts/textures/paint-street-atlas.py`. */
export type StreetArt = keyof typeof atlas.street;
export type WindowArt = keyof typeof atlas.windows;

/** Where a picture sits in the atlas, and its real size in metres. */
export const streetArt = (name: StreetArt): { uv: readonly number[]; size: readonly number[] } => atlas.street[name];
export const windowArt = (name: WindowArt): { uv: readonly number[]; aspect: number } => atlas.windows[name];

let street: THREE.Texture | undefined, windows: THREE.Texture | undefined;

const load = (file: string): THREE.Texture => {
  const texture = loadColorTexture(`/textures/street-dressing/${file}.webp`);
  // The ground is seen at a slant; without this its litter blurs into the street.
  texture.anisotropy = 8;
  return texture;
};
export const streetTexture = (): THREE.Texture => street ??= load('street');
export const windowTexture = (): THREE.Texture => windows ??= load('windows');
