import * as THREE from "three";
import { GAME_EVENTS, type Vec3 } from "@threejs-shooter/shared";
import type { NetworkClient } from "../net/NetworkClient";
import type { CameraController } from "./CameraController";
import { pulseCharacterHit } from "./CharacterVisual";

/** Damage that counts as a full-strength hit. */
const HEAVY_DAMAGE = 60;
/** A blast is felt out to this many metres. */
const BLAST_REACH = 22;
/** Ground distance up the screen looks this much shorter than across it (sine of the camera's pitch). */
const VIEW_FORESHORTENING = 0.6;
const VIGNETTE_FADE = 0.55;
const DIRECTION_LIFETIME = 1.1;

interface DamageDirection {
  element: HTMLElement;
  /** Where the shot came from, fixed at the moment of the hit. */
  source: THREE.Vector3;
  age: number;
}

/**
 * How being in a fight reads on screen: hit characters flinch, the view shakes
 * with blasts and damage, the edges redden, and an arc around the player points
 * at whoever just shot them. Presentation only, driven by server outcomes.
 */
export class CombatFeedback {
  private readonly vignette = document.createElement("div");
  private vignetteStrength = 0;
  /** One arc per attacker, so sustained fire refreshes it instead of piling up. */
  private readonly directions = new Map<string, DamageDirection>();

  constructor(
    private readonly container: HTMLElement,
    net: NetworkClient,
    private readonly player: THREE.Object3D,
    private readonly camera: THREE.Camera,
    private readonly cameraController: CameraController,
    /** The character of another player, if we know it. */
    remotePlayer: (id: string) => THREE.Object3D | undefined
  ) {
    this.vignette.className = "damage-vignette";
    this.vignette.setAttribute("aria-hidden", "true");
    container.append(this.vignette);

    net.on(GAME_EVENTS.COMBAT.HIT, ({ shooterId, targetId, damage }) => {
      const strength = Math.min(1, Math.max(0, damage / HEAVY_DAMAGE));
      if (targetId !== net.selfId) {
        const target = remotePlayer(targetId);
        if (target) pulseCharacterHit(target, 0.35 + strength);
        return;
      }

      pulseCharacterHit(player, strength);
      cameraController.addTrauma(0.1 + strength * 0.5);
      this.vignetteStrength = Math.min(1, Math.max(this.vignetteStrength, 0.3 + strength));
      // Fire, gas and cars have no shooter to point at; nor do our own mistakes.
      const shooter = shooterId === net.selfId ? undefined : remotePlayer(shooterId);
      if (shooter) this.pointAt(shooterId, shooter.position);
    });

    net.on(GAME_EVENTS.WORLD.BLAST, ({ position }) => this.blast(position));
    net.on(GAME_EVENTS.GRENADE.EXPLODED, ({ kind, position }) => {
      if (kind === "frag") this.blast(position);
    });
  }

  update(dt: number): void {
    if (this.vignetteStrength > 0) {
      this.vignetteStrength = Math.max(0, this.vignetteStrength - dt / VIGNETTE_FADE);
      this.vignette.style.opacity = this.vignetteStrength.toFixed(3);
    }

    if (this.directions.size === 0) return;
    const centre = this.toScreen(this.player.position);
    for (const [id, direction] of this.directions) {
      direction.age += dt;
      if (direction.age >= DIRECTION_LIFETIME) {
        direction.element.remove();
        this.directions.delete(id);
        continue;
      }
      // Measured on the ground relative to the fixed view, not between projected
      // points: a shooter behind the camera would project to nonsense.
      const { x, z } = direction.source.clone().sub(this.player.position);
      const angle = Math.atan2(x - z, (-x - z) * VIEW_FORESHORTENING);
      direction.element.style.transform = `translate(${centre.x}px, ${centre.y}px) rotate(${angle}rad)`;
      direction.element.style.opacity = (1 - (direction.age / DIRECTION_LIFETIME) ** 2).toFixed(3);
    }
  }

  private pointAt(shooterId: string, position: THREE.Vector3): void {
    const existing = this.directions.get(shooterId);
    if (existing) {
      existing.source.copy(position);
      existing.age = 0;
      return;
    }
    const element = document.createElement("div");
    element.className = "damage-direction";
    element.setAttribute("aria-hidden", "true");
    element.style.opacity = "0";
    this.container.append(element);
    this.directions.set(shooterId, { element, source: position.clone(), age: 0 });
  }

  private blast(position: Vec3): void {
    const distance = this.player.position.distanceTo(new THREE.Vector3(position.x, position.y, position.z));
    const felt = 1 - distance / BLAST_REACH;
    if (felt > 0) this.cameraController.addTrauma(felt * 0.95);
  }

  private toScreen(position: THREE.Vector3): { x: number; y: number } {
    const ndc = position.clone().project(this.camera);
    return { x: ((ndc.x + 1) / 2) * window.innerWidth, y: ((1 - ndc.y) / 2) * window.innerHeight };
  }
}
