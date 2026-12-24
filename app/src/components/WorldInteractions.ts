import * as THREE from 'three';
import { ALARM_RANGE, GAME_EVENTS, alarmRange, initialInteractions, interactionDistance, interactionReach, smokeObscures, type InteractionState, type MapLayout, type PropSpec, type Team } from '@threejs-shooter/shared';
import { sfx } from '../audio/sfx';
import type { NetworkClient } from '../net/NetworkClient';
import type { EnvironmentBuilder } from '../environment/EnvironmentBuilder';
import type { WorldColliders } from '../environment/WorldColliders';
import type { MinimapFixtures } from './Minimap';
import { createSmokeMaterial, type SmokeMaterial } from './smokeShader';

const TEAM_LIGHT: Record<Team, THREE.Color> = { blue: new THREE.Color(0x4d9be0), red: new THREE.Color(0xe8492f) };
const SWITCHED_OFF = new THREE.Color(0x6d7278);
/** The lamps on the posts of a gate: shut, up, or held shut by an alarm. */
const GATE_LAMP = { shut: 0xffb14a, open: 0x6fd08a, held: 0xff3b26 };
/** Start telling how to get past an alarm this far outside its ring, metres. */
const WARN_EARLY = 2.5;

/** What the player hears about what happened around them. */
export interface InteractionNews {
    title: string;
    message: string;
    /** Good or bad for us. */
    good: boolean;
}

interface Effect {
    root: THREE.Group;
    light?: THREE.PointLight;
    flames: THREE.Mesh[];
    smoke: THREE.Mesh<THREE.PlaneGeometry, SmokeMaterial>[];
    beacon?: THREE.Mesh;
    ring?: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
    floor?: THREE.Mesh<THREE.CircleGeometry, THREE.MeshBasicMaterial>;
    lamps?: THREE.MeshBasicMaterial;
}
/** Cosmetic effects consume server state; only the server decides damage, timers and gate travel. */
export class WorldInteractions {
    private states = new Map<string, InteractionState>();
    private readonly effects = new Map<string, Effect>();
    private readonly hint = document.createElement('div');
    private near?: PropSpec;
    private time = 0;
    private readonly nextAlarm = new Map<string, number>();
    private readonly orientation = new THREE.Quaternion();
    constructor(private readonly map: MapLayout, private readonly environment: EnvironmentBuilder, private readonly world: WorldColliders, private readonly net: NetworkClient, private readonly player: THREE.Object3D, private readonly camera: THREE.Camera, private readonly canInteract: () => boolean, private readonly isCrouched: () => boolean, private readonly tell: (news: InteractionNews) => void) {
        this.hint.style.cssText = 'position:fixed;left:50%;bottom:190px;transform:translateX(-50%);padding:7px 12px;border:1px solid #b89b64;background:#161b20e8;color:#e9d5aa;font:12px monospace;pointer-events:none;display:none;z-index:15';
        document.body.append(this.hint);
        for (const p of map.props) {
            const visual = environment.propVisuals.get(p.id);
            if (!visual)
                continue;
            const root = new THREE.Group();
            visual.add(root);
            const effect: Effect = { root, flames: [], smoke: [] };
            this.effects.set(p.id, effect);
            if (p.type === 'fire-barrel') {
                for (let i = 0; i < 5; i++) {
                    const flame = new THREE.Mesh(new THREE.ConeGeometry(.13, .7, 7), new THREE.MeshBasicMaterial({ color: i % 2 ? 0xffa830 : 0xff5e13, transparent: true, opacity: .72, depthWrite: false, blending: THREE.AdditiveBlending }));
                    flame.position.set(Math.sin(i * 2.4) * .13, 1.05, Math.cos(i * 2.4) * .13);
                    root.add(flame);
                    effect.flames.push(flame);
                }
                effect.light = new THREE.PointLight(0xff913f, 5, 5, 2);
                effect.light.position.y = 1.3;
                root.add(effect.light);
            }
            if (['smoke-zone', 'explosive-barrel', 'fire-barrel'].includes(p.type)) {
                const count = p.type === 'fire-barrel' ? 3 : 9;
                for (let i = 0; i < count; i++) {
                    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), createSmokeMaterial());
                    root.add(mesh);
                    effect.smoke.push(mesh);
                }
            }
            if (p.type === 'warning-light') {
                const beacon = new THREE.Mesh(new THREE.SphereGeometry(.14, 12, 8), new THREE.MeshBasicMaterial({ color: 0xffb94d }));
                beacon.position.y = 1.66;
                root.add(beacon);
                effect.beacon = beacon;
                effect.light = new THREE.PointLight(0xffac45, 0, 5, 2);
                effect.light.position.y = 1.7;
                root.add(effect.light);
            }
            if (p.type === 'alarm-zone') {
                effect.light = new THREE.PointLight(0xffffff, 0, 7, 2);
                effect.light.position.y = 1.7;
                root.add(effect.light);
                const paint = () => new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false });
                effect.ring = new THREE.Mesh(new THREE.RingGeometry(ALARM_RANGE - .07, ALARM_RANGE, 64), paint());
                effect.floor = new THREE.Mesh(new THREE.CircleGeometry(ALARM_RANGE - .07, 48), paint());
                for (const mesh of [effect.ring, effect.floor]) {
                    mesh.rotation.x = -Math.PI / 2;
                    mesh.position.y = .025;
                    root.add(mesh);
                }
            }
            if (p.type === 'fence-gate') {
                effect.lamps = new THREE.MeshBasicMaterial();
                for (const x of [-2.02, 2.02]) {
                    const lamp = new THREE.Mesh(new THREE.BoxGeometry(.1, .16, .4), effect.lamps);
                    lamp.position.set(x, 1.75, 0);
                    root.add(lamp);
                }
            }
        }
        this.sync(initialInteractions(map.props));
        net.on(GAME_EVENTS.GAME.STATE, s => this.sync(s.interactions ?? initialInteractions(map.props)));
        net.on(GAME_EVENTS.WORLD.SNAPSHOT, s => { if (s.interactions)
            this.sync(s.interactions, true); });
    }
    private sync(states: InteractionState[], feedback = false) {
        if (feedback)
            for (const state of states) {
                const before = this.states.get(state.id), p = this.map.props.find(p => p.id === state.id);
                if (!before || !p)
                    continue;
                const at = new THREE.Vector3(p.position.x, p.position.y, p.position.z);
                if (state.hp < before.hp)
                    sfx.play(state.hp === 0 ? 'crate:break' : 'crate:hit', at);
                if (state.targetOpen !== before.targetOpen)
                    sfx.play('world:gate', at);
                if (p.type === 'alarm-zone')
                    this.report(p, before, state, at);
                if (p.type === 'smoke-zone' && state.active > before.active + .5)
                    sfx.play('world:smoke', at);
            }
        else
            this.nextAlarm.clear();
        this.states = new Map(states.map(s => [s.id, { ...s }]));
        this.world.syncInteractions(states);
    }
    /** Tell the player about an alarm that concerns them: theirs went off, they set one off, or one changed hands. */
    private report(p: PropSpec, before: InteractionState, state: InteractionState, at: THREE.Vector3) {
        const us = this.net.selfTeam;
        const here = interactionDistance(this.player.position, p.position) < alarmRange(p) + 1;
        if (state.team !== before.team) {
            sfx.play('world:switch', at);
            if (state.team === us && here) this.tell({ title: 'Alarm switched over', message: 'From now on it goes off for them.', good: true });
            else if (before.team === us) this.tell({ title: 'They took over an alarm of yours', message: 'It goes off for your team now.', good: false });
        } else if (state.active > 0 && before.active === 0) {
            if (state.team === us) this.tell({ title: 'Your alarm went off', message: 'Whoever it was is on your map.', good: true });
            else if (here && !this.isCrouched()) this.tell({ title: 'You set off an alarm', message: p.gates?.length ? 'The gates drop, and you are on their map.' : 'You are on their map.', good: false });
        }
    }
    /** The gates and alarms for the minimap. */
    fixtures(): Pick<MinimapFixtures, 'gates' | 'alarms'> {
        const gates: MinimapFixtures['gates'][number][] = [], alarms: MinimapFixtures['alarms'][number][] = [];
        for (const { id, type, position: { x, z }, rotation, scale } of this.map.props) {
            const s = this.states.get(id);
            if (!s) continue;
            if (type === 'fence-gate') gates.push({ x, z, rotation, half: 2 * scale, open: s.open > .6, held: s.active > 0 });
            if (type === 'alarm-zone') alarms.push({ x, z, team: s.team ?? null, range: ALARM_RANGE * scale, ringing: s.active > 0 });
        }
        return { gates, alarms };
    }
    obscuresNameplate(position: THREE.Vector3): boolean {
        return this.map.props.some(p=>{const state=this.states.get(p.id);return state ? smokeObscures(this.camera.position,position,p,state) : false;});
    }
    interact() { if (this.near && this.canInteract())
        this.net.send(GAME_EVENTS.WORLD.INTERACT, { id: this.near.id }); }
    update(dt: number) {
        this.time += dt;
        this.near = undefined;
        let nearest = Infinity, warn = false;
        for (const p of this.map.props) {
            const visual = this.environment.propVisuals.get(p.id), effect = this.effects.get(p.id), s = this.states.get(p.id);
            if (!visual || !effect)
                continue;
            if (s) {
                s.active = Math.max(0, s.active - dt);
                s.cooldown = Math.max(0, s.cooldown - dt);
            }
            // Keep effects alive after destruction; hide only the asynchronously loaded model.
            for (const child of visual.children)
                if (child !== effect.root && child.name !== 'GateFrame')
                    child.visible = !s || s.hp > 0;
            if (p.type === 'fence-gate') {
                const panel = visual.getObjectByName('MovingGate');
                if (panel)
                    panel.position.y = (s?.open ?? 0) * 3;
            }
            const theirs = p.type === 'alarm-zone' && s?.team !== this.net.selfTeam;
            if ((p.type === 'fence-gate' || p.type === 'smoke-zone' || theirs) && this.canInteract() && Math.abs(this.player.position.y - p.position.y) < 3) {
                const distance = interactionDistance(this.player.position, p.position);
                if (distance < Math.min(nearest, interactionReach(p))) {
                    nearest = distance;
                    this.near = p;
                }
                warn ||= theirs && !!s?.team && s.active === 0 && distance < alarmRange(p) + WARN_EARLY && !this.isCrouched();
            }
            if (effect.lamps && s) {
                const held = s.active > 0;
                effect.lamps.color.set(held ? GATE_LAMP.held : s.targetOpen ? GATE_LAMP.open : GATE_LAMP.shut);
                if (held && this.time * 3 % 1 < .4) effect.lamps.color.multiplyScalar(.25);
            }
            effect.flames.forEach((flame, i) => {
                const pulse = .75 + .25 * Math.sin(this.time * 9 + i * 2) + .1 * Math.sin(this.time * 17 + i);
                flame.scale.set(.85 + pulse * .12, pulse, 1);
                flame.rotation.z = .13 * Math.sin(this.time * 5 + i);
                flame.position.y = .84 + .35 * pulse;
            });
            if (p.type === 'fire-barrel' && effect.light)
                effect.light.intensity = 4 + .8 * Math.sin(this.time * 11) + .4 * Math.sin(this.time * 19);
            if (p.type === 'alarm-zone' && (s?.active ?? 0) > 0 && this.time >= (this.nextAlarm.get(p.id) ?? 0)) {
                sfx.play('world:alarm', new THREE.Vector3(p.position.x, p.position.y, p.position.z));
                this.nextAlarm.set(p.id, this.time + 1);
            }
            if (p.type === 'warning-light' && effect.beacon && effect.light) {
                const pulse = Math.pow(.5 + .5 * Math.sin(this.time * Math.PI * 2), 4);
                effect.light.intensity = pulse * 5;
                effect.beacon.visible = pulse > .15;
            }
            if (effect.ring && effect.floor && effect.light) {
                const color = s?.team ? TEAM_LIGHT[s.team] : SWITCHED_OFF, ringing = (s?.active ?? 0) > 0;
                const pulse = ringing ? .5 + .5 * Math.sin(this.time * Math.PI * 4) : 0;
                for (const { material } of [effect.ring, effect.floor]) material.color.copy(color);
                const lamp = visual.userData.lamp as THREE.MeshStandardMaterial | undefined;
                lamp?.emissive.copy(color);
                if (lamp) lamp.emissiveIntensity = !s?.team ? .1 : ringing ? 1 + 5 * pulse : 1.1;
                effect.light.color.copy(color);
                effect.light.intensity = !s?.team ? 0 : ringing ? 4 + 14 * pulse : 1.2;
                // Theirs is the one to look out for.
                effect.ring.material.opacity = !s?.team ? .1 : ringing ? .5 + .5 * pulse : theirs ? .45 : .2;
                effect.floor.material.opacity = ringing ? .03 + .08 * pulse : 0;
            }
            const ambient = p.type === 'fire-barrel', remaining = s?.active ?? 0;
            effect.smoke.forEach((mesh, i) => {
                const phase = (this.time * .12 + i * .137) % 1;
                const angle = i * 2.399 + this.time * .05;
                const radius = ambient ? .12 : 1.6;
                mesh.position.set(Math.cos(angle) * radius, .8 + phase * (ambient ? 2.5 : 1.7), Math.sin(angle) * radius);
                mesh.scale.setScalar(ambient ? (.6 + phase) : 3.6 + phase);
                // Account for prop rotation when facing the camera.
                mesh.quaternion.copy(visual.getWorldQuaternion(this.orientation).invert()).multiply(this.camera.quaternion);
                mesh.material.uniforms.time.value = this.time + i;
                mesh.material.uniforms.opacity.value = ambient ? .18 * Math.sin(phase * Math.PI) : Math.min(1, remaining / 1.5) * .8;
                mesh.visible = ambient || remaining > 0;
            });
        }
        const hint = this.near ? this.use(this.near) : warn ? 'Hold C to creep past the alarm' : '';
        this.hint.style.display = hint ? 'block' : 'none';
        this.hint.textContent = hint;
    }
    /** What V does with a prop, or why it does nothing for now. */
    private use({ id, type }: PropSpec): string {
        const s = this.states.get(id);
        if (type === 'alarm-zone') return s?.team ? 'V — Switch the alarm to your side' : 'V — Switch the alarm on';
        if (type === 'smoke-zone') return (s?.cooldown ?? 0) > 0 ? `Smoke recharging · ${Math.ceil(s!.cooldown)}s` : 'V — Release smoke';
        if ((s?.active ?? 0) > 0) return `Held shut by the alarm · ${Math.ceil(s!.active)}s`;
        return `V — ${s?.targetOpen ? 'Close' : 'Open'} gate`;
    }
}
