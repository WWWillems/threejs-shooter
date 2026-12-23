import * as THREE from "three";

/**
 * Camera settings interface
 */
interface CameraSettings {
  cameraHeight: number;
  cameraDistance: number;
  angle: number; // Camera angle in radians (default: CAMERA_ANGLE)
}

/**
 * Where the camera sits from its focus, metres. Far away because the lens is
 * long (`CAMERA_FOV`): the two together set how much of the yard is in view, so
 * change them together.
 */
const CAMERA_HEIGHT = 29.2;
const CAMERA_DISTANCE = 39;
/** Turn of the view about the vertical: up on the screen is north-west. */
export const CAMERA_ANGLE = Math.PI / 4;
/** How quickly the camera catches up with the player, per second. */
const FOLLOW_RATE = 11;
/** How quickly the view leans towards the crosshair, per second. */
const LOOK_RATE = 5;
/** Furthest the view leans towards the crosshair, metres on the ground. */
const LOOK_AHEAD = { x: 2.6, y: 2.2 };
/** A jump further than this is a spawn, not movement. */
const SNAP_DISTANCE = 6;
/** Seconds for full trauma to wear off. */
const SHAKE_DURATION = 0.65;
/** Camera displacement at full trauma, metres. */
const SHAKE_AMPLITUDE = 0.55;
const KICK_RECOVERY = 16;
const MAX_KICK = 0.6;

/**
 * Follows the player with a little lag, leans towards the crosshair, and adds
 * recoil and shake on top.
 *
 * `camera` is what gets rendered. `aimCamera` is the same view without recoil
 * and shake: anything that turns the mouse into a world position must use it,
 * otherwise the player's aim jitters with every shot.
 */
export class CameraController {
  // Make camera public so it can be accessed by other components
  public camera: THREE.PerspectiveCamera;
  public readonly aimCamera: THREE.PerspectiveCamera;
  private player: THREE.Object3D;

  // Camera settings
  private cameraHeight: number;
  private cameraDistance: number;
  private angle: number;

  private readonly focus = new THREE.Vector3();
  private readonly look = new THREE.Vector2();
  private readonly kick = new THREE.Vector3();
  private trauma = 0;
  private time = 0;
  /** Shake and recoil move the whole screen; skip them for players who asked for less motion. */
  private readonly reducedMotion =
    typeof matchMedia === "function" &&
    matchMedia("(prefers-reduced-motion: reduce)").matches;

  constructor(
    camera: THREE.PerspectiveCamera,
    player: THREE.Object3D,
    settings?: Partial<CameraSettings>
  ) {
    this.camera = camera;
    this.aimCamera = camera.clone();
    this.player = player;

    // Default settings
    this.cameraHeight = settings?.cameraHeight || CAMERA_HEIGHT;
    this.cameraDistance = settings?.cameraDistance || CAMERA_DISTANCE;
    this.angle = settings?.angle || CAMERA_ANGLE;

    this.snap(player.position.y);
  }

  /** Jump straight to the player (spawn), dropping any lag, lean, recoil and shake. */
  public snap(focusY: number): void {
    this.focus.set(this.player.position.x, focusY, this.player.position.z);
    this.look.set(0, 0);
    this.kick.set(0, 0, 0);
    this.trauma = 0;
    this.place();
  }

  /**
   * Advance the camera.
   * @param focusY Height to keep centred, constant while the player crouches
   * @param mouse Crosshair in normalized device coordinates
   */
  public update(dt: number, focusY: number, mouse: THREE.Vector2): void {
    const { x, z } = this.player.position;
    if (Math.hypot(x - this.focus.x, z - this.focus.z) > SNAP_DISTANCE) {
      this.snap(focusY);
    }

    this.focus.x = THREE.MathUtils.damp(this.focus.x, x, FOLLOW_RATE, dt);
    this.focus.y = THREE.MathUtils.damp(this.focus.y, focusY, FOLLOW_RATE, dt);
    this.focus.z = THREE.MathUtils.damp(this.focus.z, z, FOLLOW_RATE, dt);
    // Driven by the crosshair's place on screen, not in the world: the world
    // point moves with the camera and would feed back into itself.
    this.look.x = THREE.MathUtils.damp(this.look.x, mouse.x * LOOK_AHEAD.x, LOOK_RATE, dt);
    this.look.y = THREE.MathUtils.damp(this.look.y, mouse.y * LOOK_AHEAD.y, LOOK_RATE, dt);

    this.time += dt;
    this.trauma = Math.max(0, this.trauma - dt / SHAKE_DURATION);
    this.kick.multiplyScalar(Math.exp(-dt * KICK_RECOVERY));
    this.place();
  }

  /** Shove the view against the direction of a shot. */
  public addKick(shotDirection: THREE.Vector3, distance: number): void {
    if (this.reducedMotion) return;
    this.kick.addScaledVector(shotDirection, -distance);
    this.kick.y = 0;
    this.kick.clampLength(0, MAX_KICK);
  }

  /** Shake the view; `amount` 0..1 stacks and is felt quadratically. */
  public addTrauma(amount: number): void {
    if (this.reducedMotion || !(amount > 0)) return;
    this.trauma = Math.min(1, this.trauma + amount);
  }

  private place(): void {
    const sin = Math.sin(this.angle);
    const cos = Math.cos(this.angle);
    // Screen right is (cos, -sin) on the ground, screen up is (-sin, -cos).
    const x = this.focus.x + this.look.x * cos - this.look.y * sin;
    const z = this.focus.z - this.look.x * sin - this.look.y * cos;

    this.aimCamera.position.set(
      x + this.cameraDistance * sin,
      this.focus.y + this.cameraHeight,
      z + this.cameraDistance * cos
    );
    this.aimCamera.lookAt(x, this.focus.y, z);
    this.aimCamera.projectionMatrix.copy(this.camera.projectionMatrix);
    this.aimCamera.projectionMatrixInverse.copy(this.camera.projectionMatrixInverse);
    this.aimCamera.updateMatrixWorld();

    this.camera.position.copy(this.aimCamera.position).add(this.kick);
    this.camera.quaternion.copy(this.aimCamera.quaternion);
    if (this.trauma > 0) {
      const shake = this.trauma ** 2 * SHAKE_AMPLITUDE;
      this.camera.translateX(shake * wobble(this.time, 0));
      this.camera.translateY(shake * wobble(this.time, 1));
      this.camera.rotateZ(shake * 0.03 * wobble(this.time, 2));
    }
    this.camera.updateMatrixWorld();
  }

  /**
   * Update camera settings
   */
  public updateSettings(settings: Partial<CameraSettings>): void {
    if (settings.cameraHeight !== undefined) {
      this.cameraHeight = settings.cameraHeight;
    }

    if (settings.cameraDistance !== undefined) {
      this.cameraDistance = settings.cameraDistance;
    }

    if (settings.angle !== undefined) {
      this.angle = settings.angle;
    }
  }
}

/** Smooth pseudo-random signal in about [-1, 1]; frame-rate independent, unlike per-frame noise. */
function wobble(time: number, channel: number): number {
  const phase = channel * 12.9;
  return 0.6 * Math.sin(time * 71 + phase) + 0.4 * Math.sin(time * 113 + phase * 2.3);
}
