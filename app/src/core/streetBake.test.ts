import { describe, expect, it } from 'vitest';
import { layPavement, type AABB } from '@threejs-shooter/shared';
import { bakeKerbDistance, bakeStreet, KERB_REACH, type BakeLamp, type StreetBake } from './streetBake';

const SIZE = 40;
const wall: AABB = { min: { x: -.3, y: 0, z: -10 }, max: { x: .3, y: 4, z: 10 } };
const lamp: BakeLamp = { position: { x: 5, y: 6, z: 0 }, power: [300, 180, 90], angle: 1.1, penumbra: 1, distance: 26 };

const contactAt = ({ contact, size }: StreetBake, x: number, z: number): number => {
  const cell = (metres: number) => Math.floor((metres + size / 2) / size * contact.resolution);
  return contact.data[cell(z) * contact.resolution + cell(x)];
};
const redAt = (bake: StreetBake, map: Float32Array, x: number, z: number): number => {
  const cell = (metres: number) => Math.floor((metres + bake.size / 2) / bake.size * bake.resolution);
  return map[(cell(z) * bake.resolution + cell(x)) * 3];
};

describe('bakeStreet', () => {
  it('darkens the street towards a wall and leaves the open street alone', () => {
    const bake = bakeStreet([wall], [], [], SIZE);
    const [near, further, open] = [contactAt(bake, .5, 0), contactAt(bake, 2, 0), contactAt(bake, 15, 0)];
    expect(near).toBeLessThan(.65);
    expect(further).toBeGreaterThan(near);
    expect(open).toBe(1);
    expect(contactAt(bake, -.6, 0)).toBeCloseTo(contactAt(bake, .6, 0), 1);
  });

  it('spreads lamplight across the street but not through a wall', () => {
    const open = bakeStreet([], [lamp], [], SIZE), walled = bakeStreet([wall], [lamp], [], SIZE);
    expect(redAt(open, open.bounce, 5, 0)).toBeGreaterThan(redAt(open, open.bounce, 14, 0));
    expect(redAt(open, open.bounce, -1, 0)).toBeGreaterThan(.05);
    expect(redAt(walled, walled.bounce, -1, 0)).toBeLessThan(redAt(open, open.bounce, -1, 0) * .1);
    // Keeps the lamp's colour.
    const green = walled.bounce[walled.bounce.indexOf(redAt(walled, walled.bounce, 5, 0)) + 1];
    expect(green / redAt(walled, walled.bounce, 5, 0)).toBeCloseTo(.6);
  });

  it('spills window light only onto the side it faces', () => {
    const bake = bakeStreet([], [], [{ position: { x: 0, y: 1.4, z: 0 }, facing: { x: 1, z: 0 }, glow: [1, .6, .3], area: 3 }], SIZE);
    expect(redAt(bake, bake.spill, 1.5, 0)).toBeGreaterThan(.2);
    expect(redAt(bake, bake.spill, -1.5, 0)).toBe(0);
  });

  it('throws a headlight ahead rather than to the side', () => {
    const light = (beam?: number) => bakeStreet([], [], [{ position: { x: 0, y: .8, z: 0 }, facing: { x: 1, z: 0 }, glow: [1, .6, .3], area: 1, beam }], SIZE);
    const plain = light(), narrow = light(6);
    const share = (bake: StreetBake) => redAt(bake, bake.spill, 1.2, 4) / redAt(bake, bake.spill, 4.2, 0);
    expect(share(narrow)).toBeLessThan(share(plain) * .1);
  });

  it('is neutral at its edges, which cover everything outside the map', () => {
    const { contact, bounce, resolution } = bakeStreet([{ min: { x: 18, y: 0, z: -20 }, max: { x: 20, y: 5, z: 20 } }], [], [], SIZE);
    for (let i = 0; i < contact.resolution; i++) expect(contact.data[i * contact.resolution + contact.resolution - 1]).toBe(1);
    for (let i = 0; i < resolution; i++) expect(bounce[(i * resolution + resolution - 1) * 3]).toBe(0);
  });
});

describe('bakeKerbDistance', () => {
  it('measures from the kerb into the street, round corners too', () => {
    // An L: outer corners all round and one inner corner at (4, 4).
    const pavement = layPavement([{ id: 'a', minX: -8, maxX: 4, minZ: -8, maxZ: 12 }, { id: 'b', minX: 4, maxX: 14, minZ: -8, maxZ: 4 }]);
    const data = bakeKerbDistance(pavement, SIZE), resolution = Math.sqrt(data.length);
    const at = (x: number, z: number) => data[Math.floor((z + SIZE / 2) / SIZE * resolution) * resolution + Math.floor((x + SIZE / 2) / SIZE * resolution)];
    expect(at(-9, 0)).toBeCloseTo(1, 0);
    expect(at(-8.3, 0)).toBeCloseTo(.3, 0);
    expect(at(0, 0)).toBe(KERB_REACH);
    expect(at(18, 18)).toBe(KERB_REACH);
    // Half a metre out from the middle of the rounded corner at (-8, -8).
    const out = 2 - (2 + .5) / Math.SQRT2;
    expect(Math.abs(at(-8 + out, -8 + out) - .5)).toBeLessThan(.25); // a texel or so
    // The street ends further from the point of an inner corner than from its sides.
    expect(at(4.5, 9)).toBeGreaterThan(.3);
    expect(at(4.5, 9)).toBeLessThan(.7);
  });
});
