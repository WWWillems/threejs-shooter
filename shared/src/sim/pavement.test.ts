import { describe, expect, it } from 'vitest';
import { DROPPED_KERB_HEIGHT, KERB_HEIGHT, layPavement, RAMP_DEPTH, type PavementSpec } from './pavement';

let count = 0;
const piece = (minX: number, minZ: number, maxX: number, maxZ: number): PavementSpec => ({ id: `piece-${count++}`, minX, minZ, maxX, maxZ });
/** Total length of kerb, corners included. */
const kerbLength = (pieces: PavementSpec[]): number => layPavement(pieces).loops.reduce((sum, { edges, corners }) => sum
  + edges.reduce((length, { from, to }) => length + Math.hypot(to.x - from.x, to.z - from.z), 0)
  + corners.reduce((length, { radius }) => length + radius * Math.PI / 2, 0), 0);

describe('pavements', () => {
  it('joins pieces that touch into one, without a kerb between them', () => {
    const whole = layPavement([piece(0, 0, 20, 4)]);
    const parts = layPavement([piece(0, 0, 8, 4), piece(8, 0, 12, 4), piece(12, 0, 20, 4)]);
    expect(parts.loops).toEqual(whole.loops);
    for (let x = 1; x < 20; x += .25) expect(parts.heightAt(x, 2)).toBe(KERB_HEIGHT);
  });

  it('joins pieces that overlap, and pieces a hair apart', () => {
    expect(layPavement([piece(0, 0, 12, 4), piece(8, 0, 20, 4)]).loops).toEqual(layPavement([piece(0, 0, 20, 4)]).loops);
    expect(layPavement([piece(0, 0, 8, 4), piece(8.03, 0, 20, 4)]).loops).toHaveLength(1);
    expect(layPavement([piece(0, 0, 8, 4), piece(9, 0, 20, 4)]).loops).toHaveLength(2);
  });

  it('gives a T-junction two inner corners and leaves the crossbar whole', () => {
    const [{ corners }, ...rest] = layPavement([piece(0, 0, 20, 4), piece(8, 4, 12, 14)]).loops;
    expect(rest).toEqual([]);
    expect(corners).toHaveLength(8);
    expect(corners.filter(corner => !corner.outer)).toHaveLength(2);
  });

  it('runs a kerb round a yard that is closed in by pavement', () => {
    const { loops, heightAt } = layPavement([piece(0, 0, 20, 4), piece(0, 16, 20, 20), piece(0, 4, 4, 16), piece(16, 4, 20, 16)]);
    expect(loops).toHaveLength(2);
    expect(heightAt(10, 10)).toBe(0);
    expect(loops.map(({ corners }) => corners.filter(corner => corner.outer).length).sort()).toEqual([0, 4]);
  });

  it('closes every kerb: each corner starts where one edge ends and stops where the next begins', () => {
    const { loops } = layPavement([piece(0, 0, 20, 4), piece(8, 2, 12, 14), piece(12, 10, 30, 12), piece(40, 0, 41, 1), piece(20, 4, 24, 8)]);
    for (const { edges, corners } of loops) corners.forEach(({ centre, radius }, i) => {
      for (const { x, z } of [edges[i].to, edges[(i + 1) % edges.length].from]) {
        expect(Math.hypot(x - centre.x, z - centre.z)).toBeCloseTo(radius);
      }
    });
  });

  it('keeps pieces that only meet at a point apart', () => {
    expect(layPavement([piece(0, 0, 4, 4), piece(4, 4, 8, 8)]).loops).toHaveLength(2);
  });

  it('cuts street corners off round, and fills inner corners', () => {
    const { heightAt } = layPavement([piece(0, 0, 20, 4), piece(0, 4, 4, 20)]);
    expect(heightAt(.1, .1)).toBe(0);
    expect(heightAt(1, 1)).toBe(KERB_HEIGHT);
    expect(heightAt(4.1, 4.1)).toBe(KERB_HEIGHT);
    expect(heightAt(5, 5)).toBe(0);
    expect(kerbLength([piece(0, 0, 20, 20)])).toBeLessThan(80);
  });

  it('drops the nearest kerb and slopes up from it', () => {
    const { loops, unplaced, heightAt } = layPavement([piece(0, 0, 20, 4)], [{ id: 'crossing', x: 10, z: 4.6, width: 3 }]);
    expect(unplaced).toEqual([]);
    expect(loops[0].edges.flatMap(edge => edge.ramps)).toHaveLength(1);
    expect(heightAt(10, 3.95)).toBeCloseTo(DROPPED_KERB_HEIGHT);
    expect(heightAt(10, 4 - RAMP_DEPTH)).toBeCloseTo(KERB_HEIGHT);
    expect(heightAt(6, 3.95)).toBe(KERB_HEIGHT);
    let previous = heightAt(10, 3.95);
    for (let z = 3.9; z > 2; z -= .1) {
      expect(heightAt(10, z)).toBeGreaterThanOrEqual(previous);
      expect(heightAt(10, z) - previous).toBeLessThan(.03);
      previous = heightAt(10, z);
    }
  });

  it('reports a dropped kerb with no kerb near it, or too little pavement behind it', () => {
    const pieces = [piece(0, 0, 20, 4), piece(0, 10, 20, 11)];
    expect(layPavement(pieces, [{ id: 'lost', x: 10, z: 7, width: 3 }]).unplaced).toEqual(['lost']);
    expect(layPavement(pieces, [{ id: 'shallow', x: 10, z: 11, width: 3 }]).unplaced).toEqual(['shallow']);
  });
});
