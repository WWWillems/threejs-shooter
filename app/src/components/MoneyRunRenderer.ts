import * as THREE from "three";
import {
  GAME_EVENTS,
  MONEY_BAG_HEIGHT,
  TEAMS,
  isWithinBagReach,
  type BankZone,
  type MoneyBagSnapshot,
  type MoneyRunLayout,
  type Team,
  type Vec3,
} from "@threejs-shooter/shared";
import type { NetworkClient } from "../net/NetworkClient";
import type { PlayerController } from "./PlayerController";
import type { HUD } from "./HUD";
import { sfx } from "../audio/sfx";

/** Don't re-send a claim for the same bag more often than this (ms). */
const CLAIM_RETRY_MS = 500;
/** Where a carried bag floats relative to its carrier's feet. */
const CARRY_OFFSET = new THREE.Vector3(0, 2.6, 0);
/** How far a loose bag bobs, and how fast. */
const BOB_HEIGHT = 0.12;
const BOB_SPEED = 2.4;

const TEAM_COLOR: Record<Team, number> = { blue: 0x3b82f6, red: 0xef4444 };
const BAG_COLOR = 0xd4a017;

/**
 * Renders Money Run: the bank zones, every bag on the ground or above its
 * carrier, and sends `money:claim` when the local player stands on a loose
 * bag. Placeholder art (a gold sack) until a modelled bag lands. All state
 * comes from the server; this never decides anything.
 */
export class MoneyRunRenderer {
  private readonly root = new THREE.Group();
  private readonly bagGeometry = new THREE.SphereGeometry(0.32, 12, 10);
  private readonly bagMaterial = new THREE.MeshStandardMaterial({
    color: BAG_COLOR,
    emissive: BAG_COLOR,
    emissiveIntensity: 0.25,
    roughness: 0.55,
  });
  private readonly bags = new Map<string, { snapshot: MoneyBagSnapshot; mesh: THREE.Mesh }>();
  private readonly zones: THREE.Object3D[] = [];
  /** Claims in flight: bag id -> time sent (ms). */
  private readonly pendingClaims = new Map<string, number>();
  private layout: MoneyRunLayout | null = null;
  private time = 0;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly net: NetworkClient,
    private readonly player: THREE.Object3D,
    private readonly playerController: PlayerController,
    /** Every rendered player mesh by id, the local player included. */
    private readonly players: () => Map<string, THREE.Object3D>,
    private readonly hud: HUD | null = null
  ) {
    this.root.name = "Money Run";
    this.bagGeometry.scale(1, 1.25, 1);
    scene.add(this.root);
    this.listen();
  }

  private listen(): void {
    const { net } = this;

    // Full sync on (re)join and every round reset: what the server has is what exists.
    net.on(GAME_EVENTS.GAME.STATE, ({ money }) => {
      this.clear();
      if (!money) return;
      this.layout = money.layout;
      this.buildZones(money.layout);
      for (const bag of money.bags) this.upsert(bag);
    });

    net.on(GAME_EVENTS.MONEY.SPAWNED, ({ bag }) => {
      this.upsert(bag);
      if (bag.state.kind === "loose") sfx.play("pickup:spawn", toVector(bag.state.position));
      this.hud?.showMoneySpawned(bag.value);
    });

    net.on(GAME_EVENTS.MONEY.TAKEN, ({ bagId, playerId, value }) => {
      const entry = this.bags.get(bagId);
      if (!entry) return;
      sfx.play("pickup:ammo", entry.mesh.position);
      this.upsert({ id: bagId, value, state: { kind: "carried", carrierId: playerId } });
      this.pendingClaims.delete(bagId);
      if (playerId === net.selfId) this.hud?.showMoneyTaken(value);
    });

    net.on(GAME_EVENTS.MONEY.DROPPED, ({ bagId, position }) => {
      const entry = this.bags.get(bagId);
      if (!entry) return;
      this.upsert({ id: bagId, value: entry.snapshot.value, state: { kind: "loose", position, expiresAt: null } });
    });

    net.on(GAME_EVENTS.MONEY.BANKED, ({ bagId, playerId, team, value, banked }) => {
      // At the bank rather than at the banker, whom we may not see.
      if (this.layout) sfx.play("pickup:health", toVector(this.layout.bankZones[team].position));
      this.remove(bagId);
      this.hud?.showMoneyBanked(playerId, team, value, banked);
    });

    net.on(GAME_EVENTS.MONEY.EXPIRED, ({ bagId }) => this.remove(bagId));
  }

  /** The value of the bag the local player carries, or `null`. */
  carrying(): number | null {
    for (const { snapshot } of this.bags.values()) {
      if (snapshot.state.kind === "carried" && snapshot.state.carrierId === this.net.selfId) return snapshot.value;
    }
    return null;
  }

  /** Where the bags on the ground and the banks are. */
  places(): { bags: Vec3[]; banks: readonly BankZone[] } {
    return {
      bags: [...this.bags.values()].flatMap(({ snapshot: { state } }) => (state.kind === "loose" ? [state.position] : [])),
      banks: this.layout ? TEAMS.map((team) => this.layout!.bankZones[team]) : [],
    };
  }

  /** Whether a player walks around with a bag. */
  carries(playerId: string): boolean {
    return [...this.bags.values()].some(({ snapshot: { state } }) => state.kind === "carried" && state.carrierId === playerId);
  }

  /** Ask the server to put our bag down here. Nothing happens if we carry none. */
  drop(): void {
    if (this.carrying() === null) return;
    this.net.send(GAME_EVENTS.MONEY.DROP, {});
  }

  /** Per frame: follow carriers, bob loose bags, claim the one we stand on. */
  update(dt: number): void {
    this.time += dt;
    const meshes = this.bags.size > 0 ? this.players() : null;
    for (const { snapshot, mesh } of this.bags.values()) {
      switch (snapshot.state.kind) {
        case "loose": {
          const { position } = snapshot.state;
          mesh.position.set(position.x, position.y + Math.sin(this.time * BOB_SPEED) * BOB_HEIGHT, position.z);
          mesh.rotation.y += dt * 0.8;
          mesh.visible = true;
          break;
        }
        case "carried": {
          const carrier = meshes?.get(snapshot.state.carrierId);
          mesh.visible = !!carrier?.visible;
          if (carrier) mesh.position.copy(carrier.position).add(CARRY_OFFSET);
          break;
        }
        default: {
          const unhandled: never = snapshot.state;
          throw new Error(`Unhandled bag state: ${String(unhandled)}`);
        }
      }
    }
    for (const zone of this.zones) zone.rotation.y += dt * 0.3;
    this.claimNearbyBag();
  }

  private claimNearbyBag(): void {
    if (!this.layout || this.playerController.getHealth().isDead || this.carrying() !== null) return;
    const now = performance.now();
    for (const [id, { snapshot }] of this.bags) {
      if (snapshot.state.kind !== "loose") continue;
      if (!isWithinBagReach(this.player.position, snapshot.state.position)) continue;
      const lastSent = this.pendingClaims.get(id);
      if (lastSent !== undefined && now - lastSent < CLAIM_RETRY_MS) continue;
      this.pendingClaims.set(id, now);
      this.net.send(GAME_EVENTS.MONEY.CLAIM, { bagId: id });
    }
  }

  private upsert(snapshot: MoneyBagSnapshot): void {
    const existing = this.bags.get(snapshot.id);
    if (existing) {
      existing.snapshot = snapshot;
      return;
    }
    const mesh = new THREE.Mesh(this.bagGeometry, this.bagMaterial);
    mesh.name = `Money bag ${snapshot.id}`;
    mesh.castShadow = true;
    if (snapshot.state.kind === "loose") mesh.position.copy(toVector(snapshot.state.position));
    this.root.add(mesh);
    this.bags.set(snapshot.id, { snapshot, mesh });
  }

  private remove(bagId: string): void {
    const entry = this.bags.get(bagId);
    if (!entry) return;
    this.root.remove(entry.mesh);
    this.bags.delete(bagId);
    this.pendingClaims.delete(bagId);
  }

  private buildZones(layout: MoneyRunLayout): void {
    for (const team of TEAMS) this.zones.push(this.buildZone(layout.bankZones[team]));
  }

  private buildZone(zone: BankZone): THREE.Object3D {
    const group = new THREE.Group();
    group.name = `Bank zone ${zone.team}`;
    // The place is where the bag hangs; the ring lies on the ground under it.
    group.position.set(zone.position.x, zone.position.y - MONEY_BAG_HEIGHT + 0.03, zone.position.z);
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(zone.radius - 0.25, zone.radius, 48),
      new THREE.MeshBasicMaterial({ color: TEAM_COLOR[zone.team], transparent: true, opacity: 0.85, side: THREE.DoubleSide })
    );
    ring.rotation.x = -Math.PI / 2;
    const fill = new THREE.Mesh(
      new THREE.CircleGeometry(zone.radius - 0.25, 48),
      new THREE.MeshBasicMaterial({ color: TEAM_COLOR[zone.team], transparent: true, opacity: 0.15, depthWrite: false })
    );
    fill.rotation.x = -Math.PI / 2;
    group.add(ring, fill);
    this.root.add(group);
    return group;
  }

  private clear(): void {
    for (const id of [...this.bags.keys()]) this.remove(id);
    for (const zone of this.zones) {
      zone.traverse((object) => {
        if (object instanceof THREE.Mesh) {
          object.geometry.dispose();
          (object.material as THREE.Material).dispose();
        }
      });
      this.root.remove(zone);
    }
    this.zones.length = 0;
    this.layout = null;
    this.pendingClaims.clear();
  }

  dispose(): void {
    this.clear();
    this.scene.remove(this.root);
    this.bagGeometry.dispose();
    this.bagMaterial.dispose();
  }
}

const toVector = (v: Vec3): THREE.Vector3 => new THREE.Vector3(v.x, v.y, v.z);
