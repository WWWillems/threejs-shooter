import type { Vec3 } from "../types";
import { type AABB, aabbFromCenterSize, rotatedAabbContains } from "./aabb";
import type { Collider } from "./projectile";
import { PLAYER_SIZE } from "./spawnPoints";

/**
 * How tall a crouched player is. Lower than a standing player's muzzle, so
 * level fire passes over someone crouched behind low cover.
 */
export const CROUCH_HITBOX_HEIGHT = 1.25;
/** Height of a crouched player's `position` above the feet (standing: half of `PLAYER_SIZE.y`). */
export const CROUCH_CENTER_HEIGHT = 0.5;

/**
 * The one definition of a player's hitbox: a `PLAYER_SIZE` box centred on the
 * player's position and turned with the player (`yaw` = the mesh's
 * `rotation.y`). The server sweeps bullets against it, the client stops
 * cosmetic bullets on it, and the debug overlay draws exactly this. Crouching
 * keeps the feet where they are and lowers the top to `CROUCH_HITBOX_HEIGHT`.
 */
export interface PlayerHitbox {
  /** Box in the player's own frame (unrotated). */
  box: AABB;
  /** Rotation about Y through the box centre, radians. */
  yaw: number;
}

export const playerHitbox = (
  position: Vec3,
  yaw: number,
  crouched = false
): PlayerHitbox => ({
  box: crouched
    ? aabbFromCenterSize(
        {
          x: position.x,
          y: position.y - CROUCH_CENTER_HEIGHT + CROUCH_HITBOX_HEIGHT / 2,
          z: position.z,
        },
        { x: PLAYER_SIZE.x, y: CROUCH_HITBOX_HEIGHT, z: PLAYER_SIZE.z }
      )
    : aabbFromCenterSize(position, PLAYER_SIZE),
  yaw,
});

export const playerHitboxContains = (hitbox: PlayerHitbox, p: Vec3): boolean =>
  rotatedAabbContains(hitbox.box, hitbox.yaw, p);

export const playerCollider = <Tag>(
  position: Vec3,
  yaw: number,
  tag: Tag,
  crouched = false
): Collider<Tag> => ({ ...playerHitbox(position, yaw, crouched), tag });
