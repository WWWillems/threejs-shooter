import * as THREE from "three";
import { setCharacterCrouch, setCharacterDead } from "./CharacterVisual";
import type { InputManager } from "./InputManager";
import type { CollisionDetector } from "./CollisionInterface";
import { GUN_HEIGHT, resolveAim, type AimPlayer, type AimResult } from "./aim";
import { Locomotion, type LocomotionInput, type PlanarVector } from "./locomotion";
import type { WorldColliders } from "../environment/WorldColliders";
import { PlayerCollider } from "./PlayerCollider";
import type { CameraController } from "./CameraController";
import type { WeaponSystem } from "./Weapon";
import { WeaponType } from "./Weapon";
import type { Weapon } from "./Weapon";
import {
  GAME_EVENTS,
  GRENADE,
  GRENADE_KINDS,
  GRENADE_LOADOUT,
  type GrenadeKind,
  type PlayerPose,
  type Vec3,
} from "@threejs-shooter/shared";
import type { NetworkClient } from "../net/NetworkClient";
import { lerpAngle } from "../net/Replication";
import { sfx } from "../audio/sfx";

/**
 * Utility class for handling common player behaviors
 */
export class PlayerUtils {
  /**
   * Apply death animation to a player mesh
   * @param playerMesh The player mesh to animate
   */
  public static handlePlayerDeath(playerMesh: THREE.Object3D): void {
    setCharacterDead(playerMesh, true);
  }
}

/**
 * Player dimensions
 */
interface PlayerDimensions {
  normalHeight: number;
  crouchHeight: number;
}

/** What the HUD's throwable slot shows: the selected kind, how many are left and the throw cooldown. */
export interface GrenadeInfo {
  kind: GrenadeKind;
  /** Throwables of `kind` still carried. */
  count: number;
  cooldownRemaining: number;
  cooldownDuration: number;
  /** Off cooldown and at least one left to throw. */
  isReady: boolean;
}

/** The spawn loadout, as a fresh mutable count per kind. */
const startingThrowables = (): Record<GrenadeKind, number> =>
  Object.fromEntries(GRENADE_KINDS.map((kind) => [kind, GRENADE_LOADOUT[kind].start])) as Record<
    GrenadeKind,
    number
  >;

/** Armor cap, mirroring the server's clamp in `GameRoom.ts` (`Math.min(50, ...)`). */
const MAX_ARMOR = 50;

/** A dodge pressed this long before it is possible still happens. */
const DODGE_BUFFER_MS = 120;
/** How quickly the body comes round to the aim, per second. */
const TURN_RATE = 28;

/**
 * Controls player character state and movement
 */
export class PlayerController {
  private isCrouching = false;
  private readonly locomotion = new Locomotion();
  /** A dodge pressed this recently (local clock, ms) still happens once it is possible. */
  private dodgeBufferedUntil = -Infinity;
  private prevTime = performance.now();

  // Health system
  private maxHealth = 100;
  private currentHealth = 100;
  private armor = 0;
  public getArmor(): number { return this.armor; }
  public getMaxArmor(): number { return MAX_ARMOR; }
  public applyServerArmor(value: number): void { this.armor = Math.max(0, Math.min(MAX_ARMOR, value)); }
  private isDead = false;
  private combatAllowed = true;

  // Player dimensions
  private normalHeight: number;
  private crouchHeight: number;

  private readonly raycaster = new THREE.Raycaster();
  /** What the crosshair is on; null before the first update. */
  private aim: AimResult | null = null;
  /** Local clock (ms) of the last grenade throw, for the client-side cooldown. */
  private lastGrenadeThrowAt = -Infinity;
  /** Which throwable F throws next; X cycles through the kinds we carry. */
  private grenadeKind: GrenadeKind = "frag";
  /** How many of each kind we carry. Client-trusted, like ammo; crates drop more. */
  private throwables: Record<GrenadeKind, number> = startingThrowables();

  constructor(
    private player: THREE.Mesh,
    private scene: THREE.Scene,
    private inputManager: InputManager,
    private readonly world: WorldColliders,
    /** What cosmetic bullets stop on: the world plus other players. */
    private readonly bulletStops: CollisionDetector,
    private cameraController: CameraController,
    private weaponSystem: WeaponSystem,
    private net: NetworkClient,
    /** Everyone else the crosshair can be on. */
    private readonly aimPlayers: () => Iterable<AimPlayer>,
    dimensions?: Partial<PlayerDimensions>
  ) {
    // Set player dimensions with defaults
    this.normalHeight = dimensions?.normalHeight || 2;
    this.crouchHeight = dimensions?.crouchHeight || 1;

    // Store reference to this controller in player's userData
    this.player.userData.controller = this;

    // Setup input callbacks
    this.setupInputCallbacks();
    this.setupNetworkListeners();
  }

  /**
   * HP, death and respawn are owned by the server; we apply what it tells us.
   */
  private setupNetworkListeners(): void {
    this.net.on(GAME_EVENTS.COMBAT.HIT, ({ targetId, hp, armor }) => {
      if (targetId !== this.net.selfId) return;
      this.applyServerArmor(armor ?? 0);
      this.applyServerHit(hp);
    });

    this.net.on(GAME_EVENTS.PLAYER.RESPAWN, ({ playerId, position, rotation, hp }) => {
      if (playerId !== this.net.selfId) return;
      this.applyServerRespawn(position, rotation, hp);
    });
  }

  /**
   * Setup event listeners for input controls
   */
  private setupInputCallbacks(): void {
    // Weapon controls
    this.inputManager.onShoot(() => {
      const weapon = this.weaponSystem.getCurrentWeapon();
      if (
        weapon.id !== null &&
        !weapon.isReloading &&
        weapon.bulletsInMagazine === 0
      ) {
        sfx.play("empty");
      }
      // The mouse may have moved since the last frame; shoot where it is now.
      this.updateAim();
      this.weaponSystem.pullTrigger(this.scene);
    });
    this.weaponSystem.onShot = (direction, kick) =>
      this.cameraController.addKick(direction, kick);

    this.inputManager.onDodge(() => {
      this.dodgeBufferedUntil = performance.now() + DODGE_BUFFER_MS;
    });

    // Track mouse state for automatic weapons
    this.inputManager.onMouseDown(() => {
      this.weaponSystem.setMouseDown(true);
    });

    this.inputManager.onMouseUp(() => {
      this.weaponSystem.setMouseDown(false);
    });

    this.inputManager.onReload(() => {
      this.weaponSystem.reload();
    });

    this.inputManager.onThrowGrenade(() => {
      this.throwGrenade();
    });

    this.inputManager.onCycleGrenade(() => {
      this.cycleGrenadeKind();
    });

    this.inputManager.onWeaponSwitch((index) => {
      if (index >= 0) {
        this.weaponSystem.switchToWeapon(index);
      } else if (index === -1) {
        this.weaponSystem.previousWeapon();
      } else if (index === -2) {
        this.weaponSystem.nextWeapon();
      }
    });
  }

  /**
   * Update player state and position
   * @param active False while input is taken away (chat, countdown): the player
   *   stands still, but the camera, bullets and reload carry on.
   */
  public update(active = true): void {
    const time = performance.now();
    const delta = Math.min((time - this.prevTime) / 1000, 0.05);
    this.prevTime = time;

    if (active && !this.isDead) this.updateMovement(delta, time);

    // Check if reloading is complete
    if (this.weaponSystem.isReloading() && this.weaponSystem.checkReloadProgress(time)) {
      this.weaponSystem.completeReload();
    }

    this.cameraController.update(delta, this.cameraFocusY(), this.inputManager.getMousePosition());

    // Aim after the camera moves so a stationary crosshair remains accurate
    // while the player is moving.
    if (active && !this.isDead) {
      this.updateAim();
      this.turnTowardsAim(delta);
      this.weaponSystem.setStance(this.locomotion.speed, this.isCrouching);
    }

    this.weaponSystem.updateBullets(delta, this.bulletStops);
  }

  private updateMovement(delta: number, time: number): void {
    const { inputManager, locomotion } = this;

    const wasCrouching = this.isCrouching;
    this.isCrouching = inputManager.isKeyPressed("KeyC") && !locomotion.isRolling;
    if (wasCrouching !== this.isCrouching) {
      if (this.isCrouching) {
        this.crouch();
      } else {
        this.standUp();
      }
    }

    const facing = {
      x: -Math.sin(this.player.rotation.y),
      z: -Math.cos(this.player.rotation.y),
    };
    const input: LocomotionInput = {
      move: this.wantedDirection(),
      facing,
      sprint: inputManager.isKeyPressed("ShiftLeft") || inputManager.isKeyPressed("ShiftRight"),
      crouch: this.isCrouching,
      firing: this.weaponSystem.isFiring(),
    };

    // Roll where we are heading, or where we look when standing still
    const rollDirection = input.move.x || input.move.z ? input.move : facing;
    if (time < this.dodgeBufferedUntil && !this.isCrouching && locomotion.tryRoll(rollDirection)) {
      this.dodgeBufferedUntil = -Infinity;
      sfx.play("dodge");
    }

    const velocity = locomotion.step(delta, input);
    this.weaponSystem.setRolling(locomotion.isRolling);
    this.moveAlong("x", velocity.x * delta);
    this.moveAlong("z", velocity.z * delta);
  }

  /** The direction the movement keys ask for, relative to the camera; unit length or zero. */
  private wantedDirection(): PlanarVector {
    const { inputManager } = this;
    const held = (code: string): number => (inputManager.isKeyPressed(code) ? 1 : 0);
    const right = held("KeyD") - held("KeyA");
    const up = held("KeyW") - held("KeyS");
    if (right === 0 && up === 0) return { x: 0, z: 0 };

    // Screen up is (-1, -1) and screen right is (1, -1) on the ground, for the camera's 45 degrees
    const x = right - up;
    const z = -right - up;
    const length = Math.hypot(x, z);
    return { x: x / length, z: z / length };
  }

  /** Move along one axis as far as the world allows; the other axis still slides. */
  private moveAlong(axis: "x" | "z", distance: number): void {
    if (distance === 0) return;
    const { position } = this.player;
    const start = position[axis];
    const height = this.getPlayerHeight();
    const probe = position.clone();

    probe[axis] = start + distance;
    if (!this.blockedAt(probe, height)) {
      position[axis] = probe[axis];
      return;
    }

    // Close the gap to whatever is in the way instead of stopping short of it
    let clear = 0;
    let blocked = 1;
    for (let i = 0; i < 5; i++) {
      const middle = (clear + blocked) / 2;
      probe[axis] = start + distance * middle;
      if (this.blockedAt(probe, height)) blocked = middle;
      else clear = middle;
    }
    position[axis] = start + distance * clear;
    this.locomotion.blocked(axis);
  }

  /** Height the camera centres on; does not dip when the player crouches. */
  private cameraFocusY(): number {
    return (
      this.player.position.y +
      (this.isCrouching ? (this.normalHeight - this.crouchHeight) / 2 : 0)
    );
  }

  /**
   * Work out what the crosshair is on. Uses the camera without shake and recoil,
   * so neither moves the player's aim.
   */
  private updateAim(): void {
    this.raycaster.setFromCamera(
      this.inputManager.getMousePosition(),
      this.cameraController.aimCamera
    );
    const { origin, direction } = this.raycaster.ray;
    const aim = resolveAim({
      origin,
      direction,
      gunHeight: this.isCrouching ? GUN_HEIGHT.crouched : GUN_HEIGHT.standing,
      players: this.aimPlayers(),
      obstacles: this.world.colliders(),
    });
    if (!aim) return;
    this.aim = aim;
    this.weaponSystem.setAim(aim);
  }

  /** Bring the body round to the aim: fast enough to feel immediate, but not a snap. */
  private turnTowardsAim(delta: number): void {
    if (!this.aim) return;
    const x = this.aim.point.x - this.player.position.x;
    const z = this.aim.point.z - this.player.position.z;
    // Skip while the crosshair is right on top of the player
    if (Math.hypot(x, z) < 0.3) return;

    const target = Math.atan2(-x, -z);
    const { rotation } = this.player;
    rotation.y = lerpAngle(rotation.y, target, 1 - Math.exp(-delta * TURN_RATE));
  }

  /**
   * Change player to crouching position
   */
  private crouch(): void {
    setCharacterCrouch(this.player, true);
    this.player.userData.crouched = true;
    if (this.player.geometry instanceof THREE.BoxGeometry) {
      this.player.geometry.dispose();
      const newGeometry = new THREE.BoxGeometry(1, this.crouchHeight, 1);
      this.player.geometry = newGeometry;
    }

    this.player.position.y -= (this.normalHeight - this.crouchHeight) / 2;

    // Update weapon position when crouching
    this.weaponSystem.updateWeaponPosition(true);
  }

  /**
   * Change player to standing position
   */
  private standUp(): void {
    setCharacterCrouch(this.player, false);
    this.player.userData.crouched = false;
    if (this.player.geometry instanceof THREE.BoxGeometry) {
      this.player.geometry.dispose();
      const newGeometry = new THREE.BoxGeometry(1, this.normalHeight, 1);
      this.player.geometry = newGeometry;
    }

    this.player.position.y += (this.normalHeight - this.crouchHeight) / 2;

    // Update weapon position when standing up
    this.weaponSystem.updateWeaponPosition(false);
  }

  /**
   * Get current weapon ammo info for HUD
   */
  public getAmmoInfo() {
    return this.weaponSystem.getAmmoInfo();
  }

  /**
   * Get the selected grenade kind and throw cooldown state for the HUD's throwables slot.
   */
  public getGrenadeInfo(): GrenadeInfo {
    const elapsed = (performance.now() - this.lastGrenadeThrowAt) / 1000;
    const cooldownDuration = GRENADE.throwCooldown;
    const cooldownRemaining = Math.max(0, cooldownDuration - elapsed);
    const count = this.throwables[this.grenadeKind];
    return {
      kind: this.grenadeKind,
      count,
      cooldownRemaining,
      cooldownDuration,
      isReady: cooldownRemaining <= 0 && count > 0,
    };
  }

  /**
   * Select the next grenade kind we still carry, in `GRENADE_KINDS` order.
   * With nothing left of any kind the selection stays put.
   */
  private cycleGrenadeKind(): void {
    if (this.isDead) return;
    const start = GRENADE_KINDS.indexOf(this.grenadeKind);
    for (let step = 1; step <= GRENADE_KINDS.length; step++) {
      const kind = GRENADE_KINDS[(start + step) % GRENADE_KINDS.length];
      if (this.throwables[kind] <= 0) continue;
      if (kind !== this.grenadeKind) {
        this.grenadeKind = kind;
        sfx.play("switch");
      }
      return;
    }
  }

  /**
   * Gain `amount` throwables of `kind` (a crate drop). If the selected kind
   * had run out, switch to what we just picked up so F does something.
   */
  public addThrowables(kind: GrenadeKind, amount: number): void {
    this.throwables[kind] += amount;
    if (this.throwables[this.grenadeKind] <= 0) this.grenadeKind = kind;
  }

  /** Throwables carried, per kind. */
  public getThrowables(): Readonly<Record<GrenadeKind, number>> {
    return this.throwables;
  }

  /**
   * Get weapon inventory for HUD
   */
  public getInventory() {
    return this.weaponSystem.getInventory();
  }

  /**
   * Get current weapon index for HUD
   */
  public getCurrentWeaponIndex(): number {
    return this.weaponSystem.getCurrentWeaponIndex();
  }

  /** What other clients need to know to pose this player. */
  public getPresentationPose(): PlayerPose {
    return {
      crouched: this.isCrouching,
      grounded: true,
      reload: this.weaponSystem.getReloadFraction(),
      roll: this.locomotion.rollProgress,
    };
  }

  /** Input was taken away: stop where we are and let go of the trigger. */
  public halt(): void {
    this.locomotion.halt();
    this.dodgeBufferedUntil = -Infinity;
    this.weaponSystem.setRolling(false);
    this.weaponSystem.setMouseDown(false);
  }

  /**
   * Get current player height
   */
  public getPlayerHeight(): number {
    return this.isCrouching ? this.crouchHeight : this.normalHeight;
  }

  /**
   * Apply a server-resolved hit on the local player.
   */
  private applyServerHit(hp: number): void {
    this.currentHealth = hp;
    sfx.play("hit:taken");

    if (hp <= 0 && !this.isDead) {
      sfx.play("death:self");
      this.isDead = true;
      this.weaponSystem.setDead(true);

      // Force player to stop moving
      this.halt();

      // Apply death animation
      PlayerUtils.handlePlayerDeath(this.player);

      // Dispatch death event (HUD shows the overlay)
      const deathEvent = new CustomEvent("player-death");
      document.dispatchEvent(deathEvent);

      // Disable input
      this.inputManager.disableKeyboardInput();
      this.inputManager.disableMouseInput();
    }
  }

  /**
   * Get the player's current health
   */
  public getHealth(): { current: number; max: number; isDead: boolean } {
    return {
      current: this.currentHealth,
      max: this.maxHealth,
      isDead: this.isDead,
    };
  }

  /**
   * Whether shooting and throwing do anything right now. Off between rounds
   * (round end, countdown); the server rejects those intents regardless.
   */
  public setCombatAllowed(allowed: boolean): void {
    this.combatAllowed = allowed;
    this.weaponSystem.setCombatAllowed(allowed);
  }

  /** Adopt an HP value the server reported (e.g. after a health pickup). */
  public applyServerHp(hp: number): void {
    if (this.isDead) return;
    this.currentHealth = Math.min(this.maxHealth, Math.max(0, hp));
  }

  /**
   * Send a grenade throw intent towards the crosshair. The grenade itself is
   * simulated by the server and shows up in world snapshots.
   */
  private throwGrenade(): void {
    if (this.isDead || !this.combatAllowed || this.locomotion.isRolling) return;
    if (this.throwables[this.grenadeKind] <= 0) return;
    const now = performance.now();
    if (now - this.lastGrenadeThrowAt < GRENADE.throwCooldown * 1000) return;
    this.lastGrenadeThrowAt = now;
    this.throwables[this.grenadeKind] -= 1;

    // Release from chest height, just in front of the player
    const origin = this.player.position.clone();
    origin.y += 0.5;
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(
      this.player.quaternion
    );
    origin.addScaledVector(forward, 0.8);
    sfx.play("grenade:throw", origin);

    const direction = this.aim
      ? new THREE.Vector3(this.aim.point.x - origin.x, 0, this.aim.point.z - origin.z)
      : forward;
    if (direction.lengthSq() < 1e-6) direction.copy(forward);
    direction.normalize();

    this.net.send(GAME_EVENTS.GRENADE.THROW, {
      kind: this.grenadeKind,
      position: { x: origin.x, y: origin.y, z: origin.z },
      direction: { x: direction.x, y: direction.y, z: direction.z },
    });

    // That was the last one: move on to something we can still throw.
    if (this.throwables[this.grenadeKind] <= 0) this.cycleGrenadeKind();
  }

  /**
   * Ask the server to bring us back. The actual respawn lands via
   * PLAYER.RESPAWN with the server-chosen spawn point.
   */
  public requestRespawn(): void {
    if (!this.isDead) return;
    this.net.send(GAME_EVENTS.PLAYER.RESPAWN, {});
  }

  /**
   * Put the local player where the server spawned them (initial join or a
   * re-join after a reconnect), alive with `hp`. Same path as a respawn.
   */
  public spawnAt(position: Vec3, rotation: number, hp: number): void {
    this.applyServerRespawn(position, rotation, hp);
  }

  private applyServerRespawn(position: Vec3, rotation: number, hp: number): void {
    this.armor = 0;
    this.currentHealth = hp;
    this.isDead = false;
    this.isCrouching = false;
    this.player.userData.crouched = false;
    this.prevTime = performance.now();
    this.player.geometry.dispose();
    this.player.geometry = new THREE.BoxGeometry(1, this.normalHeight, 1);
    setCharacterDead(this.player, false);
    setCharacterCrouch(this.player, false);
    this.weaponSystem.setDead(false);

    // Top throwables back up to the spawn loadout; loot picked up earlier is kept.
    for (const kind of GRENADE_KINDS) {
      this.throwables[kind] = Math.max(this.throwables[kind], GRENADE_LOADOUT[kind].start);
    }
    if (this.throwables[this.grenadeKind] <= 0) this.cycleGrenadeKind();

    // Re-enable input
    this.inputManager.enableKeyboardInput();
    this.inputManager.enableMouseInput();

    // Stand up at the server-chosen spawn point
    this.player.position.set(position.x, position.y, position.z);
    this.player.quaternion.identity();
    this.player.rotation.set(0, rotation, 0);
    this.player.updateMatrix();
    this.halt();
    this.cameraController.snap(this.cameraFocusY());

    document.dispatchEvent(new CustomEvent("player-respawn"));
  }

  /**
   * Add ammo to a specific weapon type
   * @param weaponType The type of weapon to add ammo to
   * @param amount The amount of ammo to add
   */
  public addAmmo(weaponType: WeaponType, amount: number): void {
    this.weaponSystem.addAmmoById(weaponType,amount);
  }

  /**
   * Add a weapon to the player's inventory
   * @param weapon The weapon to add
   * @returns True if weapon was added successfully, false otherwise
   */
  public addWeapon(weapon: Weapon): boolean {
    // Delegate to the weapon system to add the weapon to inventory
    return this.weaponSystem.addWeapon(weapon);
  }

  /**
   * Select a weapon by index
   * @param index The index of the weapon to select
   */
  public selectWeapon(index: number): void {
    this.weaponSystem.switchToWeapon(index);
  }

  /** Would standing at `position` (feet-to-head `playerHeight`) overlap the world? */
  private blockedAt(position: THREE.Vector3, playerHeight: number): boolean {
    return this.world.blocksMovement(
      PlayerCollider.movementBox(position, playerHeight)
    );
  }

  /**
   * Get the player's weapon system
   * @returns The weapon system
   */
  public getWeaponSystem() {
    return this.weaponSystem;
  }
}
