import * as THREE from "three";
import type { AimPlayer } from "./aim";
import { addCharacterVisual, updateCharacterVisual, removeCharacterVisual, setCharacterDead, setCharacterTeam, settleCharacter } from "./CharacterVisual";
import type { NetworkClient } from "../net/NetworkClient";
import type { Replication, ReplicatedPlayer, ReplicatedWorld } from "../net/Replication";
import type { HUD } from "./HUD";
import { WeaponSystem } from "./Weapon";
import {
  GAME_EVENTS,
  type Team,
  type Vec3,
  type PlayerPose,
  type PlayerStatus,
  type WeaponId,
} from "@threejs-shooter/shared";
import type { CollisionDetector } from "./CollisionInterface";
import { PlayerCollider, PLAYER_DIMENSIONS } from "./PlayerCollider";
import { PlayerUtils } from "./PlayerController";
import { PlayerNameplates } from "./PlayerNameplates";
import { sfx } from "../audio/sfx";
import { PLAYER_MAX_HP } from "@threejs-shooter/shared";

interface RemotePlayer {
  id: string;
  mesh: THREE.Mesh;
  currentHealth: number;
  isDead: boolean;
  weaponSystem: WeaponSystem;
  pose?: PlayerPose;
  /** Null until the first snapshot or join event names it. */
  team: Team | null;
  /** Eager event status awaiting confirmation from the snapshot stream. */
  pendingStatus: PlayerStatus | null;
  /** The server tells us where they are; if not, the mesh stands where we last knew them. */
  located: boolean;
  /** Drawn: a teammate, or an enemy in our own line of sight. */
  shown: boolean;
  /** When we last had them in view, `performance.now()` ms. */
  seenAt: number;
}

/** Someone who slips behind a corner is drawn this much longer, so an edge does not make them flicker, ms. */
const LINGER_MS = 150;

/**
 * Presentation of other players. Continuous state (position, rotation) is
 * read from `Replication` every frame; discrete changes (join, leave, death,
 * respawn, weapon switch, shots) arrive as events.
 */
export class RemotePlayerManager {
  private players: Map<string, RemotePlayer> = new Map();
  private scene: THREE.Scene;
  private hud: HUD;
  private net: NetworkClient;
  private replication: Replication;
  /** What remote players' cosmetic bullets stop on. */
  private readonly bulletStops: CollisionDetector;
  /** Floating name + health bar above every other player. */
  private concealed: (position: THREE.Vector3) => boolean = () => false;
  public setConcealmentTest(test: (position: THREE.Vector3) => boolean): void { this.concealed = test; }
  /** Whether the local player has a clear view of a place. */
  private canSee: (position: THREE.Vector3) => boolean = () => true;
  public setSight(canSee: (position: THREE.Vector3) => boolean): void { this.canSee = canSee; }
  private readonly nameplates: PlayerNameplates;

  constructor(
    scene: THREE.Scene,
    hud: HUD,
    net: NetworkClient,
    replication: Replication,
    bulletStops: CollisionDetector
  ) {
    this.scene = scene;
    this.hud = hud;
    this.net = net;
    this.replication = replication;
    this.bulletStops = bulletStops;
    this.nameplates = new PlayerNameplates(scene);
    this.setupNetworkListeners();
  }

  private setupNetworkListeners(): void {
    const { net } = this;

    // Players already in the game when we joined. Our own entry is in here
    // too; the local player is rendered by PlayerController, not by us.
    net.on(GAME_EVENTS.GAME.STATE, ({ selfId, players }) => {
      // A re-join after a reconnect may have moved us to the other team, so
      // every teammate tag is re-evaluated against the fresh selfTeam.
      for (const player of this.players.values()) {
        if (player.team) this.nameplates.setTeam(player.id, player.team, this.isTeammate(player.team));
      }
      for (const snapshot of players) {
        if (snapshot.id === selfId) continue;
        const player = this.ensurePlayer(snapshot.id);
        this.place(player, snapshot.position ?? null, snapshot.rotation);
        this.nameplates.setName(snapshot.id, snapshot.name);
        this.nameplates.setBot(snapshot.id, snapshot.bot);
        this.nameplates.setHealth(snapshot.id, snapshot.hp, PLAYER_MAX_HP);
        this.setTeam(player, snapshot.team);
        if (snapshot.status === "dead") {
          this.markDead(player);
        } else {
          this.standUp(player, snapshot.position ?? null, snapshot.rotation, snapshot.hp);
        }
        player.pendingStatus = snapshot.status;
      }
    });

    net.on(GAME_EVENTS.USER.JOINED, ({ userId, name, team, position, rotation }) => {
      const player = this.ensurePlayer(userId);
      this.place(player, position ?? null, rotation);
      this.nameplates.setName(userId, name);
      this.setTeam(player, team);

      this.hud.showNotification(
        "user joined",
        "User connected",
        `${name} joined ${team === this.net.selfTeam ? "your team" : team}`,
        "👋"
      );
    });

    net.on(GAME_EVENTS.USER.DISCONNECTED, ({ message, userId }) => {
      this.removePlayer(userId);

      this.hud.showNotification(
        "user disconnected",
        "User disconnected",
        message,
        "👋"
      );
    });

    // Server-resolved outcomes. The local player's own hits/respawns are
    // handled by PlayerController; we only mirror other players here.
    net.on(GAME_EVENTS.COMBAT.HIT, (event) => {
      if (event.targetId === net.selfId) return;

      sfx.play(
        "hit:other",
        new THREE.Vector3(
          event.position.x,
          event.position.y,
          event.position.z
        )
      );

      const { targetId, hp } = event;
      const player = this.players.get(targetId);
      if (!player) return;
      player.currentHealth = hp;
      this.nameplates.setHealth(targetId, hp, PLAYER_MAX_HP);
      if (hp <= 0 && !player.isDead) {
        sfx.play("death:other", new THREE.Vector3(event.position.x, event.position.y, event.position.z));
        this.handleRemoteDeath(targetId);
      }
    });

    net.on(GAME_EVENTS.PLAYER.RESPAWN, ({ playerId, position, rotation, hp }) => {
      if (playerId === net.selfId) return;
      this.handleRemoteRespawn(playerId, position ?? null, rotation, hp);
    });

    // Enemies out of sight still have feet.
    net.on(GAME_EVENTS.WORLD.SNAPSHOT, ({ footsteps }) => {
      for (const { x, z, loudness } of footsteps ?? []) sfx.play("footstep", new THREE.Vector3(x, 1, z), loudness);
    });

    net.on(GAME_EVENTS.WEAPON.SWITCH, ({ userId, weaponType }) => {
      const player = this.players.get(userId);
      player?.weaponSystem.equipById(weaponType);
    });

    net.on(GAME_EVENTS.WEAPON.SHOOT, ({ userId, weaponType, data }) => {
      const player = this.players.get(userId);
      if (!player || !data?.position || !data?.direction) {
        console.warn("Invalid remote shoot data:", { player, data });
        return;
      }

      const position = new THREE.Vector3(
        data.position.x,
        data.position.y,
        data.position.z
      );
      const direction = new THREE.Vector3(
        data.direction.x,
        data.direction.y,
        data.direction.z
      );
      // Cosmetic bullet at the remote player's barrel
      player.weaponSystem.equipById(weaponType);
      player.weaponSystem.shootRemote(this.scene, position, direction);
    });
  }

  /** Get the remote player, creating its mesh if this is the first we hear of it. */
  private ensurePlayer(userId: string): RemotePlayer {
    const existing = this.players.get(userId);
    if (existing) return existing;

    const playerGeometry = new THREE.BoxGeometry(
      PLAYER_DIMENSIONS.width,
      PLAYER_DIMENSIONS.height,
      PLAYER_DIMENSIONS.depth
    );
    // The box is a collision proxy hidden behind the character visual; the
    // nameplate carries the team colour.
    const playerMaterial = new THREE.MeshStandardMaterial({ color: 0x808080 });

    const playerMesh = new THREE.Mesh(playerGeometry, playerMaterial);
    playerMesh.userData.height = 1;
    playerMesh.position.set(0, 1, 0);
    playerMesh.castShadow = true;
    playerMesh.receiveShadow = true;
    this.scene.add(playerMesh);
    addCharacterVisual(playerMesh);
    this.nameplates.add(userId, playerMesh, "");

    // Remote weapon systems have no network client: they mirror server events
    // and never echo them back.
    const weaponSystem = new WeaponSystem(this.scene, playerMesh, null);
    weaponSystem.switchToWeapon(0);
    weaponSystem.updateWeaponPosition(false);

    const player: RemotePlayer = {
      id: userId,
      mesh: playerMesh,
      currentHealth: 100,
      isDead: false,
      weaponSystem,
      team: null,
      pendingStatus: null,
      located: false,
      shown: false,
      seenAt: -Infinity,
    };
    this.players.set(userId, player);
    return player;
  }

  private isTeammate(team: Team): boolean {
    return this.net.selfTeam === team;
  }

  private setTeam(player: RemotePlayer, team: Team): void {
    player.team = team;
    setCharacterTeam(player.mesh,team);
    this.nameplates.setTeam(player.id, team, this.isTeammate(team));
  }

  private removePlayer(userId: string): void {
    const player = this.players.get(userId);
    if (!player) return;

    this.scene.remove(player.mesh);
    removeCharacterVisual(player.mesh);
    player.weaponSystem.dispose();
    this.nameplates.remove(userId);
    this.players.delete(userId);
  }

  private markDead(player: RemotePlayer): void {
    PlayerUtils.handlePlayerDeath(player.mesh);
    player.isDead = true;
    player.weaponSystem.setDead(true);
    this.nameplates.setVisible(player.id, false);
  }

  private handleRemoteDeath(userId: string): void {
    const player = this.players.get(userId);
    if (!player || player.isDead) return;

    this.markDead(player);
    player.pendingStatus = "dead";
  }

  private handleRemoteRespawn(
    userId: string,
    position: Vec3 | null,
    rotation: number,
    hp: number
  ): void {
    const player = this.ensurePlayer(userId);
    this.standUp(player, position, rotation, hp);
    player.pendingStatus = "alive";
  }

  /** Put a player where the server says they are; `null` when it does not say. */
  private place(player: RemotePlayer, position: Vec3 | null, rotation: number): void {
    if (position) {
      player.mesh.position.set(position.x, position.y, position.z);
      player.mesh.rotation.y = rotation;
      if (!player.located) settleCharacter(player.mesh);
    }
    player.located = position !== null;
  }

  private standUp(
    player: RemotePlayer,
    position: Vec3 | null,
    rotation: number,
    hp: number
  ): void {
    player.isDead = false;
    player.pose = undefined;
    player.mesh.userData.crouched = false;
    setCharacterDead(player.mesh, false);
    player.weaponSystem.setDead(false);
    player.currentHealth = hp;
    this.nameplates.setHealth(player.id, hp, PLAYER_MAX_HP);

    // Stand back up
    player.mesh.quaternion.identity();
    this.place(player, position, rotation);
    player.mesh.updateMatrix();
  }

  /**
   * Per-frame: place every remote player where the replicated world says it
   * is, then advance cosmetic bullets and render nameplates.
   */
  public update(delta: number, camera: THREE.Camera): ReplicatedWorld {
    const now = performance.now();
    const world = this.replication.sampleWorld(now);
    const { players: states } = world;
    const selfId = this.net.selfId;

    for (const state of states.values()) {
      if (state.id === selfId) continue; // we own our own movement
      this.applyState(state);
    }

    for (const player of this.players.values()) {
      this.updateShown(player, now);
      if (player.located) {
        const pose = player.pose ?? { crouched: player.mesh.position.y < .8,
          grounded: player.mesh.position.y <= 1.03, reload: 0 };
        updateCharacterVisual(player.mesh, delta, pose);
        player.weaponSystem.setRemoteReload(pose.reload);
        player.weaponSystem.setRolling((pose.roll ?? 0) > 0);
        player.weaponSystem.updatePresentation(delta, pose.crouched);
      } else player.weaponSystem.updatePresentation(delta, false);
      player.weaponSystem.updateBullets(delta, this.bulletStops);
      this.nameplates.setVisible(player.id, player.shown && !player.isDead && !this.concealed(player.mesh.position));
    }
    this.nameplates.render(camera);
    return world;
  }

  /** Teammates always show; enemies only while we have them in view ourselves. */
  private updateShown(player: RemotePlayer, now: number): void {
    const friend = player.team !== null && this.isTeammate(player.team);
    if (player.located && (friend || this.canSee(player.mesh.position))) player.seenAt = now;
    player.shown = player.located && now - player.seenAt <= LINGER_MS;
    player.mesh.visible = player.shown;
    player.weaponSystem.setHidden(!player.shown);
  }

  private applyState(state: ReplicatedPlayer): void {
    const player = this.ensurePlayer(state.id);
    if (player.pendingStatus !== null) {
      if (state.status !== player.pendingStatus) return;
      player.pendingStatus = null;
    }

    if (state.status === 'dead') {
      if (!player.isDead) this.markDead(player);
      // The death pose is owned by the status event; a body found later lies where it fell.
      if (!player.located || !state.position) this.place(player, state.position, state.rotation);
      return;
    }
    if (player.isDead) {
      this.standUp(player, state.position, state.rotation, state.hp);
    }
    player.pose = state.pose;
    player.mesh.userData.crouched = state.pose?.crouched === true;

    this.place(player, state.position, state.rotation);

    this.nameplates.setName(state.id, state.name);
    this.nameplates.setBot(state.id, state.bot);
    this.nameplates.setHealth(state.id, state.hp, PLAYER_MAX_HP);
    if (player.team !== state.team) this.setTeam(player, state.team);
  }

  /** Living players the crosshair can be on: not the ones we cannot see. */
  public *aimPlayers(): Iterable<AimPlayer> {
    for (const { mesh, isDead, shown } of this.players.values()) {
      if (isDead || !shown) continue;
      yield {
        position: mesh.position,
        yaw: mesh.rotation.y,
        crouched: mesh.userData.crouched === true,
      };
    }
  }

  /** The mesh of a player whose whereabouts we know, in view or not. */
  public locate(id: string): THREE.Mesh | undefined {
    const player = this.players.get(id);
    return player?.located ? player.mesh : undefined;
  }

  public getPlayers(): Map<string, RemotePlayer> {
    return this.players;
  }

  public clear(): void {
    for (const playerId of [...this.players.keys()]) {
      this.removePlayer(playerId);
    }
  }

  /**
   * Whether a point is inside any living remote player on screen. Used to stop
   * cosmetic bullets, which must not give away someone out of sight; damage is
   * the server's call.
   */
  public containsPoint(point: THREE.Vector3): boolean {
    for (const player of this.players.values()) {
      if (player.isDead || !player.shown) continue;
      if (PlayerCollider.containsPoint(player.mesh, point)) return true;
    }
    return false;
  }
}
