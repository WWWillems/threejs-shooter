import { LocalLights } from './LocalLights';
import { addNightSky } from '../environment/NightSky';
import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { GradedOutputPass } from "./GradedOutputPass";
import type { SightHorizon } from "./sightHorizon";

// Lighting-neutral albedos, warm practical keys and restrained cool sky fill.
// PBR light intensities are candela; exposure is applied once in GradedOutputPass.
// AgX rather than ACES: bright lamps roll off to pale amber instead of
// saturated orange, which is what made the pools of light look harsh.
export const TONE_MAPPING = THREE.AgXToneMapping;
export const EXPOSURE = 1.75;
export const NIGHT_SKY_COLOR = 0x7c8794;
// Warm from below: lamplight bounced off the street, not a blue night.
export const NIGHT_GROUND_COLOR = 0x5a4026;
export const SKY_FILL_INTENSITY = .46;
export const MOON_COLOR = 0x8fa6c4;
export const MOON_INTENSITY = .2;
export const MOON_DIRECTION = new THREE.Vector3(-18, 28, -12);
export const NIGHT_HORIZON_COLOR = 0x0e0f11;
/** A long lens: near-parallel verticals, so poles and walls stand up straight. */
export const CAMERA_FOV = 24;
/** Fog starts just in front of the player, who is ~49 m from the camera. */
export const FOG_NEAR = 46;
export const FOG_FAR = 135;
export const LAMP_COLOR = 0xffc182;
export const LAMP_INTENSITY = 300;
export const LAMP_ANGLE = 1.12;
export const LAMP_PENUMBRA = 1;
export const LAMP_DISTANCE = 26;
export const LAMP_SHADOW_MAP_SIZE = 1024;
export const HEADLIGHT_COLOR = 0xffd39a;
export const HEADLIGHT_INTENSITY = 85;
export const HEADLIGHT_ANGLE = Math.PI / 6;
export const HEADLIGHT_DISTANCE = 20;
export const BRAKE_LIGHT_COLOR = 0xff2a1a;
export const BRAKE_LIGHT_INTENSITY = .65;
export const BRAKE_LIGHT_DISTANCE = 3;
export const PICKUP_FLASH_INTENSITY = 1.2;
export const PICKUP_FLASH_DISTANCE = 4;
/** MSAA samples for the frame. */
const ANTIALIAS_SAMPLES = 4;

export class GameScene {
  public scene: THREE.Scene;
  public camera: THREE.PerspectiveCamera;
  public renderer: THREE.WebGLRenderer;
  private composer: EffectComposer;
  private localLights: LocalLights;
  private readonly output = new GradedOutputPass();

  constructor() {
    // Initialize the scene
    this.scene = new THREE.Scene();
    addNightSky(this.scene);
    this.localLights = new LocalLights(this.scene);
    this.scene.background = new THREE.Color(NIGHT_HORIZON_COLOR);

    // Fog in the same colour as the horizon so distance fades to night rather
    // than to grey. Linear, because the camera is far from everything: an
    // exponential fog would already cover the player.
    this.scene.fog = new THREE.Fog(NIGHT_HORIZON_COLOR, FOG_NEAR, FOG_FAR);

    // Setup the camera
    this.camera = new THREE.PerspectiveCamera(
      CAMERA_FOV,
      window.innerWidth / window.innerHeight,
      1,
      1000
    );

    // Setup the renderer
    // The canvas only ever receives a full-screen quad; the scene is
    // antialiased in the composer's own buffers below.
    this.renderer = new THREE.WebGLRenderer({ antialias: false });
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.25));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    // Filmic tone mapping; output colour space stays the default sRGB.
    this.renderer.toneMapping = TONE_MAPPING;
    this.renderer.toneMappingExposure = EXPOSURE;

    // A dim reflection environment gives wet metal shape even away from lamps.
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const room = new RoomEnvironment();
    this.scene.environment = pmrem.fromScene(room, .04).texture;
    this.scene.environmentIntensity = .07;
    room.dispose();
    pmrem.dispose();

    this.composer = new EffectComposer(this.renderer);
    // The composer's buffers are not multisampled by default, whatever the
    // renderer's `antialias` says. Passes swap them, so set both.
    this.composer.renderTarget1.samples = ANTIALIAS_SAMPLES;
    this.composer.renderTarget2.samples = ANTIALIAS_SAMPLES;
    // The scene is drawn into the read buffer; the output pass needs its depth to know what lies where.
    this.composer.readBuffer.depthTexture = new THREE.DepthTexture(1, 1);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.composer.addPass(new UnrealBloomPass(
      new THREE.Vector2(window.innerWidth, window.innerHeight), .2, .85, .9
    ));
    this.composer.addPass(this.output);

    // Append renderer to DOM
    const appElement = document.getElementById("app");
    if (appElement) {
      appElement.appendChild(this.renderer.domElement);
    }

    // Handle window resize
    window.addEventListener("resize", this.onWindowResize.bind(this));
  }

  /** Draw a frame. What lies past `horizon` is dimmed by `dimming`, 0..1. */
  public render(horizon: SightHorizon, dimming: number): void {
    this.localLights.update(this.camera, performance.now());
    this.output.setSight(this.camera, horizon, dimming);
    this.composer.render();
  }

  private onWindowResize(): void {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.composer.setSize(window.innerWidth, window.innerHeight);
  }

  // Base rig: cold sky fill + weak moon. The street lamps (StreetLight.ts)
  // are the key lights and are placed by the map.
  public addLights(): void {
    const skyFill = new THREE.HemisphereLight(
      NIGHT_SKY_COLOR,
      NIGHT_GROUND_COLOR,
      SKY_FILL_INTENSITY
    );
    this.scene.add(skyFill);

    const moon = new THREE.DirectionalLight(MOON_COLOR, MOON_INTENSITY);
    moon.position.copy(MOON_DIRECTION);
    // The weak moon is fill; nearby practicals provide contact shadows.
    moon.castShadow = false;

    // Configure shadow properties
    moon.shadow.mapSize.width = 2048;
    moon.shadow.mapSize.height = 2048;
    moon.shadow.camera.near = 0.5;
    moon.shadow.camera.far = 100;
    moon.shadow.bias = -0.00015;
    moon.shadow.normalBias = .035;

    // Set the light's shadow camera bounds
    const d = 45;
    moon.shadow.camera.left = -d;
    moon.shadow.camera.right = d;
    moon.shadow.camera.top = d;
    moon.shadow.camera.bottom = -d;
    this.scene.add(moon);
  }
}
