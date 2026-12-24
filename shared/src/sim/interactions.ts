import { isDynamicProp, propBoxes, type PropSpec } from './props';
import type { Vec3 } from '../types';
import type { Team } from './teams';
import { aabbIntersects, aabbFromCenterSize, type AABB } from './aabb';

/** An alarm notices people this close, metres. */
export const ALARM_RANGE = 3;
/** How long it rings, shows whoever set it off and holds its gates shut, seconds. */
export const ALARM_SECONDS = 5;
/** From one time it goes off to the next, seconds. */
const ALARM_COOLDOWN = 12;
/** A gate is worked and smoke released from this far; the switch of an alarm is on the box itself. Metres. */
const REACH = 3, SWITCH_REACH = 1.6;

export interface InteractionState {
    id: string;
    hp: number;
    open: number;
    targetOpen: boolean;
    /** Seconds left of the smoke, of the ringing, or of a gate being held shut by an alarm. */
    active: number;
    cooldown: number;
    /** Alarms only: whom it works for. It goes off for the other team; working for nobody, it is off. */
    team?: Team;
}
/** Smoke conceals labels too; CSS nameplates otherwise draw through the cloud. */
export function smokeObscures(from: Vec3, to: Vec3, prop: PropSpec, state: InteractionState): boolean {
    if (state.active <= .75 || !['smoke-zone', 'explosive-barrel'].includes(prop.type)) return false;
    const dx = to.x - from.x, dy = to.y - from.y, dz = to.z - from.z;
    const cx = prop.position.x - from.x;
    const cy = prop.position.y + 1.5 * prop.scale - from.y;
    const cz = prop.position.z - from.z;
    const lengthSquared = dx * dx + dy * dy + dz * dz;
    const t = lengthSquared > 0 ? Math.max(0, Math.min(1, (cx * dx + cy * dy + cz * dz) / lengthSquared)) : 0;
    return Math.hypot(cx - t * dx, cy - t * dy, cz - t * dz) < 2.8 * prop.scale;
}
export const interactionHp = (type: string): number => type === 'explosive-barrel' ? 45 : type === 'tire-stack' ? 120 : type === 'cover-panel' ? 80 : 1;
export function initialInteractions(props: readonly PropSpec[]): InteractionState[] {
    return props.filter(p => isDynamicProp(p.type)).map(p => ({ id: p.id, hp: interactionHp(p.type), open: 0, targetOpen: false, active: 0, cooldown: 0, ...(p.team ? { team: p.team } : {}) }));
}
/** The posts a gate runs along; they stay where they are. */
export const gatePosts = (prop: PropSpec): AABB[] => [-2.02, 2.02].map(x => {
    const c = Math.cos(prop.rotation), sin = Math.sin(prop.rotation), k = prop.scale;
    return aabbFromCenterSize({ x: prop.position.x + x * c * k, y: prop.position.y + 2.75 * k, z: prop.position.z - x * sin * k }, { x: .26 * k, y: 5.5 * k, z: .3 * k });
});
/** The part of a gate that goes up and down. */
export const gatePanel = (prop: PropSpec, state: InteractionState): AABB[] =>
    propBoxes({ ...prop, position: { ...prop.position, y: prop.position.y + state.open * 3 * prop.scale } });
export function interactionBoxes(prop: PropSpec, state: InteractionState): AABB[] {
    if (state.hp <= 0)
        return [];
    return prop.type === 'fence-gate' ? [...gatePosts(prop), ...gatePanel(prop, state)] : propBoxes(prop);
}
export const interactionDistance = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.z - b.z);
/** How close one has to be to use a prop, metres. */
export const interactionReach = (prop: Pick<PropSpec, 'type' | 'scale'>): number => (prop.type === 'alarm-zone' ? SWITCH_REACH : REACH) * prop.scale;
export const alarmRange = (prop: Pick<PropSpec, 'scale'>): number => ALARM_RANGE * prop.scale;
export interface InteractionPlayer {
    id?: string;
    team?: Team;
    position?: Vec3;
    status: string;
    pose?: { crouched: boolean };
}
const near = (p: PropSpec, position: Vec3, metres: number): boolean =>
    interactionDistance(p.position, position) <= metres && Math.abs(position.y - p.position.y) <= 3;
/** Gates, alarms, smoke and breakable cover: a deterministic state machine shared by tests and the authoritative room. */
export class InteractiveWorld {
    readonly specs: Map<string, PropSpec>;
    readonly states = new Map<string, InteractionState>();
    private readonly shownFor = new Map<string, number>();
    constructor(props: readonly PropSpec[]) {
        this.specs = new Map(props.filter(p => isDynamicProp(p.type)).map(p => [p.id, p]));
        this.reset();
    }
    reset() {
        this.states.clear();
        this.shownFor.clear();
        for (const s of initialInteractions([...this.specs.values()])) this.states.set(s.id, s);
    }
    /** Ids of the players an alarm is giving away to the other team right now. */
    get caught(): ReadonlySet<string> { return new Set(this.shownFor.keys()); }
    snapshot() { return [...this.states.values()].map(s => ({ ...s })); }
    interact(id: string, player: InteractionPlayer, players: readonly InteractionPlayer[]): boolean {
        const p = this.specs.get(id), s = this.states.get(id);
        if (!p || !s || !player.position || player.status !== 'alive' || s.hp <= 0 || !near(p, player.position, interactionReach(p)))
            return false;
        // The switch of an alarm always works: that is how to silence one.
        if (p.type === 'alarm-zone') {
            if (!player.team || s.team === player.team)
                return false;
            s.team = player.team;
            s.active = 0;
            s.cooldown = 1;
            return true;
        }
        if (s.cooldown > 0)
            return false;
        if (p.type === 'fence-gate') {
            if (s.active > 0 || (s.targetOpen && this.occupied(p, players)))
                return false;
            s.targetOpen = !s.targetOpen;
            s.cooldown = 1;
            return true;
        }
        if (p.type === 'smoke-zone') {
            s.active = 7;
            s.cooldown = 22;
            return true;
        }
        return false;
    }
    private occupied(p: PropSpec, players: readonly InteractionPlayer[]) {
        return players.some(player => player.status === 'alive' && player.position && propBoxes(p).some(b => aabbIntersects(b, aabbFromCenterSize(player.position!, { x: 1.4, y: 2, z: 1.4 }))));
    }
    tick(dt: number, players: readonly InteractionPlayer[], enabled = true) {
        for (const [id, seconds] of this.shownFor) {
            if (seconds <= dt || !players.some(v => v.id === id && v.status === 'alive')) this.shownFor.delete(id);
            else this.shownFor.set(id, seconds - dt);
        }
        for (const [id, s] of this.states) {
            const p = this.specs.get(id)!;
            s.active = Math.max(0, s.active - dt);
            s.cooldown = Math.max(0, s.cooldown - dt);
            if (p.type === 'fence-gate') {
                if (s.active > 0) s.targetOpen = false;
                if (!s.targetOpen && s.open > 0 && this.occupied(p, players))
                    s.targetOpen = true;
                s.open = Math.max(0, Math.min(1, s.open + (s.targetOpen ? 1 : -1) * dt));
            }
            if (enabled && p.type === 'alarm-zone') this.watch(p, s, players);
        }
    }
    /** An alarm goes off for the other team, unless they creep past. While it rings it gives away everybody it notices. */
    private watch(p: PropSpec, s: InteractionState, players: readonly InteractionPlayer[]) {
        if (!s.team || (s.active === 0 && s.cooldown > 0)) return;
        const noticed = players.filter(v => v.status === 'alive' && v.position && v.team && v.team !== s.team && !v.pose?.crouched && near(p, v.position, alarmRange(p)));
        if (noticed.length === 0) return;
        if (s.active === 0) {
            s.active = ALARM_SECONDS;
            s.cooldown = ALARM_COOLDOWN;
            for (const id of p.gates ?? []) {
                const gate = this.states.get(id);
                if (gate) gate.active = ALARM_SECONDS;
            }
        }
        for (const { id } of noticed) if (id) this.shownFor.set(id, ALARM_SECONDS);
    }
    /** Returns true only for the first destruction of an explosive barrel. */
    damage(id: string, damage: number): boolean {
        const s = this.states.get(id), p = this.specs.get(id);
        if (!s || !p || !['tire-stack', 'cover-panel', 'explosive-barrel'].includes(p.type) || s.hp <= 0 || !Number.isFinite(damage) || damage <= 0)
            return false;
        s.hp = Math.max(0, s.hp - damage);
        if (s.hp === 0 && p.type === 'explosive-barrel') {
            s.active = 8;
            return true;
        }
        return false;
    }
}
