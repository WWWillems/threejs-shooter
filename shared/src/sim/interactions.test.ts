import { describe, expect, it } from 'vitest';
import { ALARM_SECONDS, InteractiveWorld, interactionBoxes, smokeObscures } from './interactions';
import { aabbContains } from './aabb';
import type { PropSpec, PropType } from './props';
const prop = (type: PropType, id: string = type, x = 0): PropSpec => ({ id, type, position: { x, y: 0, z: 0 }, rotation: 0, scale: 1 });
const alive = (x = 0, z = 2) => ({ status: 'alive', position: { x, y: 1, z } });
describe('interactive yard rules', () => {
    it('rejects missing, distant and dead users; smoke has a finite lifetime and cooldown', () => {
        const w = new InteractiveWorld([prop('smoke-zone')]);
        expect(w.interact('missing', alive(), [])).toBe(false);
        expect(w.interact('smoke-zone', alive(20), [])).toBe(false);
        expect(w.interact('smoke-zone', { ...alive(), status: 'dead' }, [])).toBe(false);
        expect(w.interact('smoke-zone', alive(), [])).toBe(true);
        expect(w.interact('smoke-zone', alive(), [])).toBe(false);
        w.tick(8, []);
        expect(w.snapshot()[0].active).toBe(0);
        expect(w.interact('smoke-zone', alive(), [])).toBe(false);
        w.tick(14, []);
        expect(w.interact('smoke-zone', alive(), [])).toBe(true);
    });
    it('lifts gates clear of the passage, leaves guide posts, and rejects closing onto players', () => {
        const p = prop('fence-gate'), w = new InteractiveWorld([p]);
        const blocks = () => interactionBoxes(p, w.snapshot()[0]).some(b => aabbContains(b, { x: 0, y: 1, z: 0 }));
        expect(blocks()).toBe(true);
        w.interact(p.id, alive(), []);
        w.tick(1, []);
        expect(blocks()).toBe(false);
        expect(interactionBoxes(p, w.snapshot()[0]).some(b => aabbContains(b, { x: 2.02, y: 1, z: 0 }))).toBe(true);
        expect(w.interact(p.id, alive(), [alive(0, 0)])).toBe(false);
        expect(w.interact(p.id, alive(), [])).toBe(true);
        w.tick(.1, [alive(0, 0)]);
        expect(w.snapshot()[0].targetOpen).toBe(true);
    });
    it('cover destruction removes collision, barrel destruction emits once, reset restores all state', () => {
        const tire = prop('tire-stack'), barrel = prop('explosive-barrel');
        const w = new InteractiveWorld([tire, barrel]);
        w.damage(tire.id, NaN);
        expect(w.states.get(tire.id)!.hp).toBe(120);
        w.damage(tire.id, 120);
        expect(interactionBoxes(tire, w.states.get(tire.id)!)).toHaveLength(0);
        expect(w.damage(barrel.id, 45)).toBe(true);
        expect(w.damage(barrel.id, 45)).toBe(false);
        expect(w.states.get(barrel.id)!.active).toBe(8);
        const snapshot = w.snapshot();
        snapshot[0].hp = 999;
        expect(w.states.get(tire.id)!.hp).toBe(0);
        w.reset();
        expect(w.states.get(tire.id)!.hp).toBe(120);
        expect(w.states.get(barrel.id)!.active).toBe(0);
    });
});

it('conceals nameplates through active smoke and reveals them once the cloud expires', () => {
    const p=prop('smoke-zone'),w=new InteractiveWorld([p]);
    w.interact(p.id,alive(),[]);const state=w.snapshot()[0];
    expect(smokeObscures({x:0,y:8,z:10},{x:0,y:1,z:0},p,state)).toBe(true);
    expect(smokeObscures({x:10,y:8,z:10},{x:10,y:1,z:0},p,state)).toBe(false);
    expect(smokeObscures({x:0,y:8,z:10},{x:0,y:1,z:0},p,{...state,active:0})).toBe(false);
});

describe('alarms', () => {
    const alarm = { ...prop('alarm-zone', 'alarm'), team: 'blue' as const, gates: ['gate'] };
    const gate = prop('fence-gate', 'gate', 20);
    const player = (id: string, team: 'blue' | 'red', z = 2, crouched = false) => ({ id, team, status: 'alive', position: { x: 0, y: 1, z }, pose: { crouched } });
    const state = (w: InteractiveWorld, id = 'alarm') => w.states.get(id)!;

    it('goes off for the other team only, gives them away for a while, and needs a rest', () => {
        const w = new InteractiveWorld([alarm, gate]);
        w.tick(.1, [player('ann', 'blue')]);
        w.tick(.1, [player('rob', 'red', 3.2)]);
        w.tick(.1, [player('rob', 'red')], false);
        expect(state(w).active).toBe(0);
        w.tick(.1, [player('ann', 'blue'), player('rob', 'red')]);
        expect(state(w).active).toBe(ALARM_SECONDS);
        expect([...w.caught]).toEqual(['rob']);
        // Out of its reach the player is still shown until the time is up.
        w.tick(ALARM_SECONDS - .1, [player('rob', 'red', 9)]);
        expect([...w.caught]).toEqual(['rob']);
        w.tick(.2, [player('rob', 'red')]);
        expect(w.caught.size).toBe(0);
        expect(state(w).active).toBe(0);
        w.tick(8, [player('rob', 'red')]);
        expect(state(w).active).toBe(ALARM_SECONDS);
    });
    it('does not notice who creeps past, unless they get up', () => {
        const w = new InteractiveWorld([alarm, gate]);
        w.tick(.1, [player('rob', 'red', 1, true)]);
        expect(state(w).active).toBe(0);
        w.tick(.1, [player('rob', 'red', 1)]);
        expect(state(w).active).toBe(ALARM_SECONDS);
    });
    it('gives away whoever else walks in while it rings, and forgets the dead', () => {
        const w = new InteractiveWorld([alarm, gate]);
        w.tick(.1, [player('rob', 'red')]);
        w.tick(.1, [player('rob', 'red'), player('ray', 'red')]);
        expect([...w.caught]).toEqual(['rob', 'ray']);
        w.tick(.1, [{ ...player('rob', 'red'), status: 'dead' }, player('ray', 'red')]);
        expect([...w.caught]).toEqual(['ray']);
        w.reset();
        expect(w.caught.size).toBe(0);
    });
    it('drops its gates and holds them shut while it rings', () => {
        const w = new InteractiveWorld([alarm, gate]), atGate = { status: 'alive', position: { x: 20, y: 1, z: 2 } };
        w.interact('gate', atGate, []);
        w.tick(1, []);
        expect(state(w, 'gate').open).toBe(1);
        w.tick(.1, [player('rob', 'red')]);
        w.tick(1, []);
        expect(state(w, 'gate').open).toBe(0);
        expect(w.interact('gate', atGate, [])).toBe(false);
        w.tick(ALARM_SECONDS, []);
        expect(w.interact('gate', atGate, [])).toBe(true);
    });
    it('never drops a gate on somebody', () => {
        const w = new InteractiveWorld([alarm, gate]), under = { status: 'alive', position: { x: 20, y: 1, z: 0 } };
        w.interact('gate', under, []);
        w.tick(1, []);
        w.tick(.1, [player('rob', 'red')]);
        for (let i = 0; i < 20; i++) w.tick(.1, [under]);
        expect(state(w, 'gate').open).toBeGreaterThan(.8);
    });
    it('is switched over on the box itself, which silences it, and works for whoever did it', () => {
        const w = new InteractiveWorld([alarm, gate]);
        w.tick(.1, [player('rob', 'red')]);
        expect(w.interact('alarm', player('rob', 'red', 2), [])).toBe(false);
        expect(w.interact('alarm', player('ann', 'blue', 1), [])).toBe(false);
        expect(w.interact('alarm', player('rob', 'red', 1), [])).toBe(true);
        expect(state(w)).toMatchObject({ team: 'red', active: 0 });
        w.tick(2, [player('rob', 'red')]);
        expect(state(w).active).toBe(0);
        w.tick(.1, [player('ann', 'blue')]);
        expect(state(w).active).toBe(ALARM_SECONDS);
        w.reset();
        expect(state(w)).toMatchObject({ team: 'blue', active: 0 });
    });
    it('is off until somebody switches it on when it works for nobody', () => {
        const w = new InteractiveWorld([prop('alarm-zone', 'alarm')]);
        w.tick(.1, [player('ann', 'blue'), player('rob', 'red')]);
        expect(state(w).active).toBe(0);
        expect(w.interact('alarm', player('ann', 'blue', 1), [])).toBe(true);
        w.tick(1, [player('rob', 'red')]);
        expect(state(w).active).toBe(ALARM_SECONDS);
    });
});
