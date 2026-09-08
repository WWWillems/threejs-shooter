import { setCharacterTeam } from './components/CharacterVisual';
import "./style.css";
import * as THREE from "three";
import { IsometricControls } from "./components/IsometricControls";
import { HUD } from "./components/HUD";
import { PickupManager } from "./components/PickupManager";
import { CrateSync } from "./components/CrateSync";
import { FlashOverlay } from "./components/FlashOverlay";
import { GrenadeClouds } from "./components/GrenadeClouds";
import { GrenadeRenderer } from "./components/GrenadeRenderer";
import { MainMenu } from "./components/MainMenu";
import { MatchPhaseUi } from "./components/MatchPhaseUi";
import { PauseMenu } from "./components/PauseMenu";
import { RemotePlayerManager } from "./components/RemotePlayerManager";
import { PlayerCollider } from "./components/PlayerCollider";
import type { CollisionDetector } from "./components/CollisionInterface";
import { GAME_EVENTS, TICK_RATE, type Team } from "@threejs-shooter/shared";
import { GameScene } from "./core/Scene";
import { CityAtmosphere } from "./environment/CityAtmosphere";
import { Ground } from "./core/Ground";
import { Player } from "./core/Player";
import { WorldInteractions } from "./components/WorldInteractions";
import { EnvironmentBuilder } from "./environment/EnvironmentBuilder";
import { WorldColliders } from "./environment/WorldColliders";
import { GameLoop } from "./core/GameLoop";
import { NetworkClient } from "./net/NetworkClient";
import { Replication } from "./net/Replication";
import { loadClientLevel } from "./levelLoader";
import { sfx } from "./audio/sfx";

// Connect to the game server
const net = NetworkClient.connect(
  import.meta.env.VITE_SERVER_URL || "http://localhost:3000"
);

// Buffer the server's snapshot stream for smooth interpolated rendering
const replication = new Replication();
net.on(GAME_EVENTS.WORLD.SNAPSHOT, (snapshot) => {
  replication.push(snapshot, performance.now());
});

// Initialize the core game systems
const gameScene = new GameScene();
const scene = gameScene.scene;
const camera = gameScene.camera;
const renderer = gameScene.renderer;

// Add lighting to the scene
gameScene.addLights();

// Create the ground
const ground = new Ground(scene);

// Create the player without adding to scene initially
const playerSystem = new Player(scene, false);
const player = playerSystem.getMesh();

// The shared map: the server simulates exactly this world. Colliders come
// from it directly, never from meshes.
const map = loadClientLevel();
const world = new WorldColliders(map);

// The local player has no position of its own until the server assigns a team
// and a spawn (see the GAME.STATE handler below).

// Cosmetic bullets stop on the world and on any player. Evaluated per frame,
// after `remotePlayerManager` (declared below) exists.
const bulletStops: CollisionDetector = {
  checkForBulletCollision: (point) =>
    world.stopsBullet(point) ||
    // Only while the server has us in the world: our mesh keeps its last
    // position after we quit to the lobby, and nothing should stop there.
    (inWorld && PlayerCollider.containsPoint(player, point)) ||
    remotePlayerManager.containsPoint(point),
};

// Initialize controls
const controls = new IsometricControls(
  camera,
  renderer.domElement,
  player,
  net,
  scene,
  {
    world,
    bulletStops,
    remotePlayerMeshes: (): THREE.Object3D[] =>
      [...remotePlayerManager.getPlayers().values()].map((p) => p.mesh),
  }
);

// Disable player input initially
controls.disableControls();

// Initialize HUD
const hud = new HUD(document.body, controls, net);

// Store HUD reference in scene.userData
scene.userData.hud = hud;

// Initialize RemotePlayerManager
const remotePlayerManager = new RemotePlayerManager(
  scene,
  hud,
  net,
  replication,
  bulletStops
);

// Pickups are server-owned; this renders them and sends claim intents
const pickupManager = new PickupManager(
  scene,
  player,
  controls.getPlayerController(),
  net,
  hud
);

// Set pickup manager in controls (dropped weapons)
controls.setPickupManager(pickupManager);

// Render the shared map, then mirror crate HP and destruction from the server
const environmentBuilder = new EnvironmentBuilder(scene, map);
environmentBuilder.buildEnvironment();
const cityAtmosphere=new CityAtmosphere(scene,map,player);
new CrateSync(net, world, environmentBuilder, map);

// Grenades are server-simulated; this draws them from the snapshot stream,
// the clouds smoke and gas leave behind, and the white-out when we are flashed.
const flashOverlay = new FlashOverlay(document.body);
const grenadeRenderer = new GrenadeRenderer(scene, net, replication, flashOverlay);
const grenadeClouds = new GrenadeClouds(scene, replication, camera);

// MatchPhaseUi updates this alongside the server's phase. World interactions
// must use the same combat gate as weapons and grenades, including round-end.
let combatAllowed = false;
const interactions = new WorldInteractions(map, environmentBuilder, world, net, player, camera,
  () => inWorld && combatAllowed && !controls.getPlayerController().getHealth().isDead);
controls.getInputManager().onInteract(()=>interactions.interact());
remotePlayerManager.setConcealmentTest(position=>interactions.obscuresNameplate(position) || grenadeClouds.obscures(position));

// Initialize the game loop
const gameLoop = new GameLoop(
  scene,
  camera,
  renderer,
  controls,
  hud,
  pickupManager,
  remotePlayerManager,
  grenadeRenderer,
  player,
  () => gameScene.render(),
  dt => {
    cityAtmosphere.update(dt);
    interactions.update(dt);
    grenadeClouds.update(dt);
    flashOverlay.update(dt);
    reportPosition(dt);
  }
);

const playerPosition = () => ({
  x: player.position.x,
  y: player.position.y,
  z: player.position.z,
});

// True once the server has placed us in the world (see the GAME.STATE handler).
let inWorld = false;
// True during the round countdown: everyone stands still at spawn.
let frozen = false;
// True while the Escape menu is up. Presentation only: the match runs on.
let paused = false;
// The team the server last put us on, to notice a re-join that switched sides.
let currentTeam: Team | null = null;

// Controls run only once we are in the world, with the match unfrozen and the
// pause menu down.
const applyControlsState = () => {
  if (inWorld && !frozen && !paused) controls.enableControls();
  else controls.disableControls();
};

// Round clock, countdown and round-end board; drives the freeze and combat gate.
const matchPhaseUi = new MatchPhaseUi(document.body, net, {
  setFrozen: (value) => {
    frozen = value;
    applyControlsState();
  },
  setCombatAllowed: (allowed) => {
    combatAllowed = allowed;
    controls.getPlayerController().setCombatAllowed(allowed);
  },
  hideDeathOverlay: () => hud.hideDeathOverlay(),
});

// The HUD and the match pacing UI belong to a player who is in a match: they
// stay hidden while the main menu is up, and come back if a join is rejected.
const setGameUiVisible = (visible: boolean) => {
  hud.setVisible(visible);
  matchPhaseUi.setVisible(visible);
};
setGameUiVisible(false);

// Report our position to the server from the render loop, on the first frame
// after half a tick has passed (30-40 Hz at 60 fps) while alive. Reporting
// faster than the server ticks guarantees every
// snapshot carries a fresh report for us: a free-running timer at exactly the
// tick rate would beat against the server's clock and leave some ticks with
// no new report (see Replication). The server keeps the newest report per
// tick and stamps it with our `timestamp`, so the position sent is the one
// just rendered, at a known time.
const POSITION_REPORT_INTERVAL_S = 1 / (TICK_RATE * 2);
let sincePositionReport = Infinity;
function reportPosition(dt: number): void {
  sincePositionReport += dt;
  if (sincePositionReport < POSITION_REPORT_INTERVAL_S) return;
  const playerController = controls.getPlayerController();
  if (!inWorld || playerController.getHealth().isDead) return;
  sincePositionReport = 0;
  net.send(GAME_EVENTS.PLAYER.POSITION, {
    position: playerPosition(),
    rotation: player.rotation.y,
    pose: playerController.getPresentationPose(),
  });
}

// Create the main menu. Start Game sends the join intent; the player only
// enters the world once the server has answered with a team and a spawn.
const mainMenu = new MainMenu(document.body, (nickname) => {
  sfx.unlock();
  sfx.setListener(camera, player);
  setGameUiVisible(true);

  playerSystem.setNickname(nickname);
  hud.updateNickname(nickname);

  // NetworkClient re-joins automatically after a reconnect
  net.join(nickname);
});

/**
 * Quit the match and go back to the title screen. The server is told to drop
 * us (the socket stays open, so the world keeps rendering behind the menu)
 * and the client returns to the state it was in before Start Game: no local
 * player in the scene, no HUD, no position reports. Joining again is a fresh
 * join, with a new spawn and a possibly different team.
 */
const returnToLobby = () => {
  net.leave();
  inWorld = false;
  currentTeam = null;
  pauseMenu.close();
  playerSystem.removeFromScene(scene);
  applyControlsState();
  setGameUiVisible(false);
  mainMenu.show();
};

// Escape brings up the in-match menu: resume, the controls reference, or back
// to the lobby.
const pauseMenu = new PauseMenu(document.body, {
  canPause: () => inWorld,
  onPausedChange: (value) => {
    paused = value;
    applyControlsState();
  },
  onLeaveMatch: returnToLobby,
});

net.on(GAME_EVENTS.GAME.STATE, ({ selfId, players }) => {
  const self = players.find((p) => p.id === selfId);
  if (!self?.position) return;

  // Stand where the server put us: on our team's spawn street. On a re-join
  // after a reconnect this is a fresh spawn, possibly on the other team.
  controls.getPlayerController().spawnAt(self.position, self.rotation, self.hp);
  controls.getPlayerController().applyServerArmor(self.armor ?? 0);
  flashOverlay.clear();
  const firstSync = !inWorld;
  if (firstSync) {
    inWorld = true;
    playerSystem.addToScene(scene);
  }
  applyControlsState();
  // The same message also arrives on every round reset; the toast is for
  // joins (and re-joins that landed us on the other team) only.
  if (firstSync || self.team !== currentTeam) hud.showTeamAssigned(self.team);
  currentTeam = self.team;
  setCharacterTeam(player,self.team);
});

// A respawn hands the controls back inside PlayerController, which knows
// nothing about the pause menu or the countdown; have the last word.
net.on(GAME_EVENTS.PLAYER.RESPAWN, ({ playerId }) => {
  if (playerId === net.selfId) applyControlsState();
});

net.on(GAME_EVENTS.USER.JOIN_REJECTED, ({ reason }) => {
  switch (reason) {
    case "room-full":
      mainMenu.showError("Server full (5 v 5). Try again in a moment.");
      break;
    default: {
      const unhandled: never = reason;
      mainMenu.showError(`Could not join: ${String(unhandled)}`);
    }
  }
  // A refused re-join after a reconnect leaves us in the world as far as the
  // client is concerned; the server disagrees, so fall all the way back to
  // the title screen.
  returnToLobby();
});

// Start the game loop immediately
gameLoop.start();
