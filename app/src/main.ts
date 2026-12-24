import { BloodEffects } from './components/BloodEffects';
import { setCharacterTeam } from './components/CharacterVisual';
import "./style.css";
import * as THREE from "three";
import { IsometricControls } from "./components/IsometricControls";
import { HUD } from "./components/HUD";
import { PickupManager } from "./components/PickupManager";
import { MoneyRunRenderer } from "./components/MoneyRunRenderer";
import { CrateSync } from "./components/CrateSync";
import type { AimPlayer } from "./components/aim";
import { CombatFeedback } from "./components/CombatFeedback";
import { ContactShadows } from "./components/ContactShadows";
import { FlashOverlay } from "./components/FlashOverlay";
import { GrenadeClouds } from "./components/GrenadeClouds";
import { GrenadeRenderer } from "./components/GrenadeRenderer";
import { MainMenu, type GameMode } from "./components/MainMenu";
import { MatchPhaseUi } from "./components/MatchPhaseUi";
import { Minimap, type MinimapPlayer } from "./components/Minimap";
import { PauseMenu } from "./components/PauseMenu";
import { RemotePlayerManager } from "./components/RemotePlayerManager";
import { PlayerCollider } from "./components/PlayerCollider";
import { PlayerSight } from "./components/PlayerSight";
import type { CollisionDetector } from "./components/CollisionInterface";
import { GAME_EVENTS, MATCH_MODES, TICK_RATE, type MatchMode, type RoomSummary, type Team } from "@threejs-shooter/shared";
import { BOT_FILL_PER_TEAM, type BotDifficulty } from "@threejs-shooter/shared/bots";
import { matchModeTitle } from "./components/scoreFormat";
import { GameScene } from "./core/Scene";
import { CityAtmosphere } from "./environment/CityAtmosphere";
import { addStreetDressing, dressingLight } from "./environment/StreetDressing";
import { Ground } from "./core/Ground";
import { installBakedLight } from "./core/bakedLight";
import { Player } from "./core/Player";
import { WorldInteractions } from "./components/WorldInteractions";
import { EnvironmentBuilder } from "./environment/EnvironmentBuilder";
import { WorldColliders } from "./environment/WorldColliders";
import { GameLoop } from "./core/GameLoop";
import { NetworkClient } from "./net/NetworkClient";
import { Replication } from "./net/Replication";
import { loadClientLevel } from "./levelLoader";
import { sfx } from "./audio/sfx";
import { LOCAL_ROOM_ID, LocalMatch } from "./singlePlayer/LocalMatch";

// The one client every component holds. It has no backend until Start Game
// picks one: the remote server (multiplayer) or a room in this tab (single
// player); see `startMatch`.
const net = new NetworkClient(
  null,
  import.meta.env.VITE_SERVER_URL || "http://localhost:3000"
);
// The offline room while a single player match is running.
let localMatch: LocalMatch | null = null;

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

// The shared map: the server simulates exactly this world. Colliders come
// from it directly, never from meshes.
const map = loadClientLevel();
installBakedLight(map, renderer, dressingLight(map));
const world = new WorldColliders(map);

new Ground(scene, renderer, map);

// Create the player without adding to scene initially
const playerSystem = new Player(scene, false);
const player = playerSystem.getMesh();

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
    aimPlayers: (): Iterable<AimPlayer> => remotePlayerManager.aimPlayers(),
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

// Enemies are drawn only while we could see them from where we stand, and what
// we have no view of is dimmed.
const sight = new PlayerSight(map, world, replication, player);
remotePlayerManager.setSight((position) => sight.canSee(position));
let dimming = 0;

// Shows hits, blasts and where damage came from
const combatFeedback = new CombatFeedback(
  document.body,
  net,
  player,
  camera,
  controls.getCameraController(),
  (id) => remotePlayerManager.locate(id)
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
addStreetDressing(scene, map);
const cityAtmosphere=new CityAtmosphere(scene,map,player);
new CrateSync(net, world, environmentBuilder, map);

// Grenades are server-simulated; this draws them from the snapshot stream,
// the clouds smoke and gas leave behind, and the white-out when we are flashed.
const flashOverlay = new FlashOverlay(document.body);
const grenadeRenderer = new GrenadeRenderer(scene, net, replication, flashOverlay, world.groundAt);
const grenadeClouds = new GrenadeClouds(scene, replication, camera);

// MatchPhaseUi updates this alongside the server's phase. World interactions
// must use the same combat gate as weapons and grenades, including round-end.
let combatAllowed = false;
const interactions = new WorldInteractions(map, environmentBuilder, world, net, player, camera,
  () => inWorld && combatAllowed && !controls.getPlayerController().getHealth().isDead,
  () => controls.getPlayerController().getPresentationPose().crouched,
  ({ title, message, good }) => hud.showNotification(good ? "alarm" : "alarm bad", title, message, "🚨", 4000));
controls.getInputManager().onInteract(()=>interactions.interact());
remotePlayerManager.setConcealmentTest(position=>interactions.obscuresNameplate(position) || grenadeClouds.obscures(position));

/** The mesh of every player whose whereabouts we know by id, ourselves included. Not visible means out of sight. */
const playerMeshes = () => {
  const meshes = new Map<string, THREE.Object3D>();
  if (net.selfId) meshes.set(net.selfId, player);
  for (const [id, { located, mesh }] of remotePlayerManager.getPlayers()) if (located) meshes.set(id, mesh);
  return meshes;
};
const bloodEffects = new BloodEffects(scene, net, playerMeshes);
const contactShadows = new ContactShadows(scene, function* () {
  for (const { visible, parent, position } of playerMeshes().values()) {
    // A player's position is the middle of a 2 m tall hitbox.
    if (visible && parent) yield { x: position.x, z: position.z, radius: .42, ground: world.groundAt(position.x, position.z), foot: position.y - 1 };
  }
  for (const { id, position, size } of map.crates) {
    if (environmentBuilder.getCrate(id)?.isDestroyed) continue;
    yield { x: position.x, z: position.z, radius: size * .62, ground: world.groundAt(position.x, position.z), foot: position.y - size / 2 };
  }
});

// Money Run: bags and bank zones are server-owned; this renders them and
// sends claim/drop intents. Idle in a deathmatch room (the server sends no money).
const moneyRun = new MoneyRunRenderer(scene, net, player, controls.getPlayerController(), playerMeshes, hud);
controls.getInputManager().onDropMoney(() => moneyRun.drop());

const minimap = new Minimap(map);
const stashes = map.props.filter(({ type }) => type === "stash").map(({ position }) => position);
hud.addWidget(minimap.element);
net.on(GAME_EVENTS.GAME.STATE, () => minimap.clear());
function updateMinimap(): void {
  if (!currentTeam || !net.selfId) return;
  const teammates: MinimapPlayer[] = [], enemies: MinimapPlayer[] = [];
  const others = remotePlayerManager.getPlayers();
  for (const { id, team, isDead, shown, mesh } of others.values()) {
    if (!team || isDead || !shown) continue;
    (team === currentTeam ? teammates : enemies).push({ id, team, x: mesh.position.x, z: mesh.position.z, yaw: mesh.rotation.y });
  }
  for (const { id, x, z } of replication.latest?.spotted ?? []) {
    const { team, isDead, shown } = others.get(id) ?? {};
    if (team && !isDead && !shown) enemies.push({ id, team, x, z });
  }
  minimap.update({
    self: { id: net.selfId, team: currentTeam, x: player.position.x, z: player.position.z, yaw: player.rotation.y },
    horizon: sight.horizon, teammates, enemies, ...moneyRun.places(),
    fixtures: { ...interactions.fixtures(), stashes: stashes.map(({ x, z }) => ({ x, z, full: pickupManager.liesAt({ x, z }) })) },
    isDead: (id) => others.get(id)?.isDead ?? true,
    carries: (id) => moneyRun.carries(id),
  }, performance.now());
}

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
  () => gameScene.render(sight.horizon, dimming),
  dt => {
    sight.update();
    dimming = THREE.MathUtils.damp(dimming, inWorld ? 1 : 0, 6, dt);
    cityAtmosphere.update(dt);
    bloodEffects.update(dt);
    contactShadows.update();
    if (inWorld) {
      moneyRun.update(dt);
      hud.setCarrying(moneyRun.carrying());
      updateMinimap();
    }
    interactions.update(dt);
    grenadeClouds.update(dt);
    flashOverlay.update(dt);
    combatFeedback.update(dt);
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
  document.body.classList.toggle("gameplay-active", inWorld && !paused);
};

// Round clock, countdown and round-end board; drives the freeze and combat gate.
const matchPhaseUi = new MatchPhaseUi(document.body, net, {
  setFrozen: (value) => {
    frozen = value;
    applyControlsState();
  },
  setMovementAllowed: (allowed) => controls.getPlayerController().setMovementAllowed(allowed),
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

/**
 * Point the client at the backend for `mode`. Multiplayer opens (or reuses)
 * the socket to the game server. Single player builds a fresh `GameRoom` in
 * this tab on the same shared map and loops the client into it; the room is
 * the same code the server runs, so everything downstream is unchanged.
 */
const useBackend = (mode: GameMode, matchMode: MatchMode, difficulty: BotDifficulty) => {
  localMatch?.dispose();
  localMatch = null;
  switch (mode) {
    case "multiplayer":
      net.useRemote();
      break;
    case "single-player":
      localMatch = new LocalMatch(map, undefined, { mode: matchMode, difficulty });
      localMatch.attach(net);
      break;
    default: {
      const unhandled: never = mode;
      throw new Error(`Unknown game mode: ${String(unhandled)}`);
    }
  }
};

/**
 * The offline "rooms": one per match mode, so Single Player picks how the
 * round is won the same way Multiplayer picks a server room. Nobody is in
 * them yet; the bots fill in once the local room exists.
 */
const offlineRooms = (): RoomSummary[] =>
  MATCH_MODES.map((mode) => ({
    id: mode,
    name: matchModeTitle(mode),
    mode,
    players: { blue: 0, red: 0 },
    teamSize: BOT_FILL_PER_TEAM,
    phase: "warmup",
  }));

// Create the main menu. Start Game sends the join intent; the player only
// enters the world once the server has answered with a team and a spawn.
const mainMenu = new MainMenu(document.body, {
  fetchRooms: (mode) => (mode === "multiplayer" ? net.fetchRemoteRooms() : Promise.resolve(offlineRooms())),
  onStart: ({ nickname, mode, roomId, matchMode, difficulty }) => {
    sfx.unlock();
    sfx.setListener(camera, player);
    setGameUiVisible(true);

    playerSystem.setNickname(nickname);
    hud.updateNickname(nickname);

    useBackend(mode, matchMode, difficulty);
    // NetworkClient re-joins automatically after a reconnect. Offline the
    // room is the one LocalMatch just built.
    net.join(nickname, roomId ?? LOCAL_ROOM_ID);
    // Offline the join lands synchronously through the loopback; the bots take
    // the remaining seats around us so the match fills to 5v5 and leaves warmup.
    localMatch?.fillWithBots();
  },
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
  // An offline room has nobody left in it: tear it down. The next single
  // player match starts from a fresh room.
  if (localMatch) {
    localMatch.dispose();
    localMatch = null;
    net.detach();
  }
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
    // Online the match runs on without us. Offline the room is ours, so the
    // pause is real: the round clock, grenades, bots and hazards all halt.
    if (value) localMatch?.pause();
    else localMatch?.resume();
  },
  onLeaveMatch: returnToLobby,
  haltsMatch: () => localMatch !== null,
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
      mainMenu.showError("Room full (5 v 5). Try again in a moment.");
      break;
    case "no-such-room":
      mainMenu.showError("That room is gone. Pick another one.");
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
