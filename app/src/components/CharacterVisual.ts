import * as THREE from 'three';
import type { PlayerPose, Team } from '@threejs-shooter/shared';
import { sfx } from '../audio/sfx';
import { attachModel } from '../core/models';
import { CharacterAnimator, type CharacterMotion } from './CharacterAnimator';

interface VisualState {
  animator?: CharacterAnimator;
  previous: THREE.Vector3;
  crouched: boolean;
  dead: boolean;
  initialized: boolean;
  speed: number;
  /** Travel direction in the character's own frame, held from the start of a roll. */
  rollDirection: THREE.Vector3 | null;
  removed: boolean;
  team: Team;
  generation: number;
}
const visuals = new WeakMap<THREE.Object3D, VisualState>();
const CHARACTER_MODEL_BY_TEAM: Record<Team, string> = {
  blue: 'noir-character-team-a',
  red: 'noir-character-team-b',
};

export function characterModelForTeam(team: Team): string {
  return CHARACTER_MODEL_BY_TEAM[team];
}

export function addCharacterVisual(player: THREE.Mesh): void {
  const state: VisualState = { previous: player.position.clone(), crouched: false,
    dead: false, initialized: false, speed: 0, rollDirection: null, removed: false, team:'blue', generation:0 };
  visuals.set(player,state);loadTeamModel(player,state);
}
function loadTeamModel(player:THREE.Mesh,state:VisualState):void {
  const generation=++state.generation;
  attachModel(player,characterModelForTeam(state.team),model=>{
    if(state.removed||state.generation!==generation){player.remove(model);return;}
    const previous=state.animator;
    previous?.dispose();if(previous)player.remove(previous.model);
    for(const material of Array.isArray(player.material)?player.material:[player.material])material.visible=false;
    player.castShadow=false;
    model.traverse(o=>{if(/^WeaponSocket[._]?\d+$/.test(o.name))o.name='WeaponSocket';});
    model.position.y=state.crouched?-.5:-1;
    state.animator=new CharacterAnimator(model,model.animations);
    state.initialized=false;
  });
}
export function setCharacterTeam(player:THREE.Mesh,team:Team):void {
  const state=visuals.get(player);if(!state||state.team===team)return;
  state.team=team;loadTeamModel(player,state);
}
export function setCharacterCrouch(player: THREE.Object3D, crouched: boolean): void {
  const state = visuals.get(player);
  if (state) state.crouched = crouched;
}
export function setCharacterDead(player: THREE.Object3D, dead: boolean): void {
  const state = visuals.get(player);
  if (!state) return;
  if (state.dead && !dead) {
    state.animator?.reset(); state.initialized = false; state.crouched = false;
  }
  state.dead = dead;
}
/** The character was moved, not walked, to where it is now. */
export function settleCharacter(player: THREE.Object3D): void {
  const state = visuals.get(player);
  if (state) state.initialized = false;
}
export function pulseCharacterShot(player: THREE.Object3D, strength: number): void {
  visuals.get(player)?.animator?.shoot(strength);
}
/** Jolt the upper body of a character that was just hit. */
export function pulseCharacterHit(player: THREE.Object3D, strength: number): void {
  visuals.get(player)?.animator?.hit(strength);
}
export function characterSocket(player: THREE.Object3D): THREE.Object3D | undefined {
  return visuals.get(player)?.animator?.socket ?? player.getObjectByName('WeaponSocket');
}
export function updateCharacterVisual(player: THREE.Object3D, dt: number,
  pose?: PlayerPose): void {
  const state = visuals.get(player);
  if (!state) return;
  if (pose) state.crouched = pose.crouched;
  const delta = Math.max(dt, .001);
  const velocity = player.position.clone().sub(state.previous).divideScalar(delta);
  if (!state.initialized || velocity.length() > 45) velocity.set(0, 0, 0);
  state.previous.copy(player.position); state.initialized = true;
  const speed = Math.hypot(velocity.x, velocity.z);
  state.speed = THREE.MathUtils.damp(state.speed, speed, 18, Math.min(dt, .05));
  const c = Math.cos(player.rotation.y), s = Math.sin(player.rotation.y);
  const roll = state.dead ? 0 : pose?.roll ?? 0;
  const motion: CharacterMotion = {
    speed: state.speed, forward: velocity.x * -s + velocity.z * -c,
    strafe: velocity.x * c - velocity.z * s, verticalSpeed: velocity.y,
    grounded: pose?.grounded ?? player.position.y <= (state.crouched ? .53 : 1.03),
    crouched: state.crouched, dead: state.dead, reload: pose?.reload ?? 0, rolling: roll > 0,
  };
  if (state.animator) {
    const { model } = state.animator;
    model.position.set(0, state.crouched ? -.5 : -1, 0);
    model.quaternion.identity();
    if (roll > 0) {
      // Fixed when the roll starts: turning to aim mid-roll must not swing the body round.
      const travel = new THREE.Vector3(motion.strafe, 0, -motion.forward).applyAxisAngle(UP, player.rotation.y);
      if (!state.rollDirection && travel.lengthSq() > 1) state.rollDirection = travel.normalize();
      if (state.rollDirection) tumble(model, state.rollDirection.clone().applyAxisAngle(UP, -player.rotation.y), roll);
    } else state.rollDirection = null;
    state.animator.update(dt, motion);
    if (state.animator.stepped && roll === 0) {
      // Crouch-walking is quiet: the reason to do it when someone is near.
      sfx.play('footstep', player.position, state.crouched ? .2 : state.speed > 7.5 ? 1 : .65);
    }
  }
}
const UP = new THREE.Vector3(0, 1, 0);
/** Height of a tucked body's centre above the feet. */
const TUCK_HEIGHT = .55;
/** Extra height when upside down, so the head clears the ground. */
const ROLL_LIFT = .2;
/** Turn the body head over heels along `direction` (own frame), once over the course of the roll. */
function tumble(model: THREE.Object3D, direction: THREE.Vector3, progress: number): void {
  const eased = progress * progress * (3 - 2 * progress);
  model.quaternion.setFromAxisAngle(new THREE.Vector3().crossVectors(UP, direction), eased * Math.PI * 2);
  const pivot = new THREE.Vector3(0, TUCK_HEIGHT, 0);
  model.position.add(pivot).sub(pivot.clone().applyQuaternion(model.quaternion));
  model.position.y += ROLL_LIFT * Math.sin(eased * Math.PI);
}
export function removeCharacterVisual(player: THREE.Object3D): void {
  const state = visuals.get(player);
  if (state) { state.removed = true; state.animator?.dispose(); }
  visuals.delete(player);
}
