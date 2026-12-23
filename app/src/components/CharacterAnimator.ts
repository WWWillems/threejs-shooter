import * as THREE from 'three';

export interface CharacterMotion {
  speed: number;
  forward: number;
  strafe: number;
  verticalSpeed: number;
  grounded: boolean;
  crouched: boolean;
  dead: boolean;
  reload: number;
  /** Tucked in a dodge roll; `CharacterVisual` turns the whole body over. */
  rolling?: boolean;
}

const FADE = .14;
const DEATH_FADE = .1;
/** Ground speed the feet cover at time scale 1, measured from the authored clips. */
const CLIP_PACE: Record<string, number> = { Walk: 3, Run: 6.3, CrouchWalk: 2.2 };
/** Walk becomes a run between these speeds; the gap stops it flickering at the edge. */
const RUN_ABOVE = 4.4, WALK_BELOW = 3.8;
/** Beyond this the hips stop following the feet; past sideways the legs run backwards instead. */
const MAX_HIP_TURN = 1.2;
const BACKPEDAL_ABOVE = 1.9, BACKPEDAL_BELOW = 1.25;
const UP = new THREE.Vector3(0, 1, 0), RIGHT = new THREE.Vector3(1, 0, 0);
const modelTurn = new THREE.Quaternion(), parentTurn = new THREE.Quaternion(), turn = new THREE.Quaternion();
const axis = new THREE.Vector3();

/** Per-instance skeleton/mixer; animation never moves the gameplay hitbox. */
export class CharacterAnimator {
  readonly mixer: THREE.AnimationMixer;
  readonly socket: THREE.Object3D | undefined;
  private actions = new Map<string, THREE.AnimationAction>();
  private weights = new Map<THREE.AnimationAction, number>();
  private current?: THREE.AnimationAction;
  private landedFor = 0;
  private wasGrounded = true;
  private recoil = 0;
  private flinch = 0;
  private flinchSide = 1;
  private hipTurn = 0;
  private lean = 0;
  private backpedal = false;
  private stride = 0;
  private spine?: THREE.Object3D;
  private leftArm?: THREE.Object3D;
  private hips?: THREE.Object3D;
  /**
   * Bones posed on top of the clips, with the clip's own rotation. The mixer
   * only writes a bone when its animated value changes, so without putting this
   * back first the extra rotation would pile up on bones a clip holds still.
   */
  private readonly layered: { bone: THREE.Object3D; authored: THREE.Quaternion }[] = [];
  state = 'Idle';
  /** True for the one update in which a foot lands. */
  stepped = false;

  constructor(readonly model: THREE.Object3D, clips: THREE.AnimationClip[]) {
    this.mixer = new THREE.AnimationMixer(model);
    for (const clip of clips) {
      const action = this.mixer.clipAction(clip);
      if (['Death', 'Land'].includes(clip.name)) {
        action.setLoop(THREE.LoopOnce, 1);
        action.clampWhenFinished = true;
      }
      this.actions.set(clip.name, action);
    }
    this.socket = model.getObjectByName('WeaponSocket');
    this.spine = model.getObjectByName('Spine');
    this.leftArm = model.getObjectByName('UpperArmL');
    this.hips = model.getObjectByName('Hips');
    for (const name of ['Hips', 'Spine', 'UpperArmL', 'ForearmL']) {
      const bone = model.getObjectByName(name);
      if (bone) this.layered.push({ bone, authored: bone.quaternion.clone() });
    }
  }

  shoot(strength = 1): void { this.recoil = Math.min(.22, this.recoil + strength * .1); }
  /** Jolt the upper body: this character was just hit. */
  hit(strength = 1): void {
    this.flinch = Math.min(.5, this.flinch + strength * .32);
    this.flinchSide = Math.random() < .5 ? -1 : 1;
  }
  reset(): void {
    this.mixer.stopAllAction();
    for (const { bone, authored } of this.layered) authored.copy(bone.quaternion);
    this.weights.clear();
    this.current = undefined;
    this.recoil = this.landedFor = this.flinch = this.hipTurn = this.lean = 0;
    this.backpedal = false;
    this.wasGrounded = true;
  }
  update(dt: number, motion: CharacterMotion): void {
    dt = Math.min(Math.max(dt, 0), .05);
    if (motion.grounded && !this.wasGrounded) this.landedFor = .18;
    this.wasGrounded = motion.grounded;
    this.landedFor = Math.max(0, this.landedFor - dt);
    const running = motion.speed > (this.state === 'Run' ? WALK_BELOW : RUN_ABOVE);
    const next = motion.dead ? 'Death'
      : motion.rolling ? 'CrouchIdle'
      : !motion.grounded ? (motion.verticalSpeed > .15 ? 'Jump' : 'Fall')
      : this.landedFor > 0 && !motion.crouched ? 'Land'
      : motion.crouched ? (motion.speed > .25 ? 'CrouchWalk' : 'CrouchIdle')
      : running ? 'Run' : motion.speed > .25 ? 'Walk' : 'Idle';
    this.state = next;
    this.play(next);
    this.fade(dt, next === 'Death' ? DEATH_FADE : FADE);

    const locomotion = CLIP_PACE[next] !== undefined;
    this.turnLegs(dt, motion, locomotion);
    if (this.current && locomotion) {
      this.current.timeScale = THREE.MathUtils.clamp(motion.speed / CLIP_PACE[next], .5, 1.6) * (this.backpedal ? -1 : 1);
    }

    for (const { bone, authored } of this.layered) bone.quaternion.copy(authored);
    this.mixer.update(dt);
    for (const { bone, authored } of this.layered) authored.copy(bone.quaternion);
    this.trackStride(locomotion);

    this.recoil *= Math.exp(-dt * 19);
    this.flinch *= Math.exp(-dt * 11);
    if (!motion.dead) {
      // Legs follow the feet's direction while the shoulders stay on the aim.
      if (this.hips) this.turnBone(this.hips, UP, this.hipTurn);
      if (this.spine) {
        this.turnBone(this.spine, UP, -this.hipTurn + this.flinch * .6 * this.flinchSide);
        this.turnBone(this.spine, RIGHT, this.flinch - this.lean);
        this.spine.rotateX(this.recoil);
      }
      // The support hand reaches down and returns during reload; the right hand holds the gun.
      const reloadReach = motion.reload > 0 ? Math.sin(motion.reload * Math.PI) : 0;
      this.leftArm?.rotateX(reloadReach * -.8);
    }
    this.model.updateMatrixWorld(true);
  }

  private play(name: string): void {
    const action = this.actions.get(name);
    if (!action || action === this.current) return;
    if (!this.weights.has(action)) {
      action.reset().play();
      this.weights.set(action, this.current ? 0 : 1);
      // Keep the same foot forward when changing gait.
      const from = this.current;
      if (from && CLIP_PACE[name] && CLIP_PACE[from.getClip().name]) {
        action.time = from.time / from.getClip().duration * action.getClip().duration;
      }
    } else if (action.loop === THREE.LoopOnce) action.reset().play();
    this.current = action;
  }

  /** Blend towards the current action from wherever the weights are, so an interrupted blend never pops. */
  private fade(dt: number, duration: number): void {
    let total = 0;
    for (const [action, weight] of this.weights) {
      const step = dt / duration;
      const target = action === this.current ? Math.min(1, weight + step) : Math.max(0, weight - step);
      if (target <= 0 && action !== this.current) {
        action.stop();
        this.weights.delete(action);
        continue;
      }
      this.weights.set(action, target);
      total += target;
    }
    for (const [action, weight] of this.weights) action.setEffectiveWeight(total > 0 ? weight / total : 1);
  }

  private turnLegs(dt: number, motion: CharacterMotion, locomotion: boolean): void {
    let target = 0;
    if (locomotion) {
      // Angle from facing to travel; positive is to the character's left.
      const travel = Math.atan2(-motion.strafe, motion.forward);
      this.backpedal = Math.abs(travel) > (this.backpedal ? BACKPEDAL_BELOW : BACKPEDAL_ABOVE);
      target = this.backpedal ? travel - Math.sign(travel) * Math.PI : travel;
    } else this.backpedal = false;
    this.hipTurn = THREE.MathUtils.damp(this.hipTurn, THREE.MathUtils.clamp(target, -MAX_HIP_TURN, MAX_HIP_TURN), 13, dt);
    // Curl up in a roll, lean into a sprint, and away from a retreat.
    const lean = motion.rolling ? .7 : locomotion && !motion.crouched ? THREE.MathUtils.clamp(motion.forward * .014, -.05, .14) : 0;
    this.lean = THREE.MathUtils.damp(this.lean, lean, motion.rolling ? 18 : 9, dt);
  }

  /** Both walk cycles pass a foot under the body, on the ground, at phase 0 and 0.5. */
  private trackStride(locomotion: boolean): void {
    this.stepped = false;
    if (!locomotion || !this.current) { this.stride = -1; return; }
    const half = Math.floor(this.current.time / this.current.getClip().duration * 2) % 2;
    this.stepped = this.stride !== -1 && half !== this.stride;
    this.stride = half;
  }

  /** Rotate a bone about one of the model's own axes, whatever pose its parents are in. */
  private turnBone(bone: THREE.Object3D, modelAxis: THREE.Vector3, angle: number): void {
    if (Math.abs(angle) < 1e-4 || !bone.parent) return;
    this.model.getWorldQuaternion(modelTurn);
    bone.parent.getWorldQuaternion(parentTurn).invert();
    axis.copy(modelAxis).applyQuaternion(modelTurn).applyQuaternion(parentTurn);
    bone.quaternion.premultiply(turn.setFromAxisAngle(axis, angle));
  }
  dispose(): void { this.mixer.stopAllAction(); this.mixer.uncacheRoot(this.model); }
}
