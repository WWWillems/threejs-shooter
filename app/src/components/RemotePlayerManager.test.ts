import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import {
  GAME_EVENTS,
  type PlayerSnapshot,
  type WorldSnapshot,
} from "@threejs-shooter/shared";
import { FakeSocket } from "../net/FakeSocket";
import { NetworkClient } from "../net/NetworkClient";
import { Replication } from "../net/Replication";
import type { HUD } from "./HUD";
import type { CollisionDetector } from "./CollisionInterface";

const modelMocks = vi.hoisted(() => ({ attachModel: vi.fn() }));
const nameplateMocks = vi.hoisted(() => ({ instances: [] as unknown[] }));

vi.mock("../core/models", () => ({ attachModel: modelMocks.attachModel }));
vi.mock("./PlayerNameplates", () => ({
  PlayerNameplates: class {
    add = vi.fn();
    setName = vi.fn();
    setBot = vi.fn();
    setHealth = vi.fn();
    setTeam = vi.fn();
    setVisible = vi.fn();
    remove = vi.fn();
    render = vi.fn();

    constructor() {
      nameplateMocks.instances.push(this);
    }
  },
}));

import { RemotePlayerManager } from "./RemotePlayerManager";

const remoteId = "remote";
const selfId = "self";

function playerSnapshot(
  status: PlayerSnapshot["status"],
  x: number,
  hp: number
): PlayerSnapshot {
  return {
    id: remoteId,
    userId: remoteId,
    name: "Remote",
    team: "red",
    bot: false,
    status,
    hp,
    armor: 0,
    position: { x, y: 1, z: 0 },
    rotation: 0,
    positionAt: 1000,
  };
}

function worldSnapshot(
  tick: number,
  serverTime: number,
  player: PlayerSnapshot
): WorldSnapshot {
  return {
    tick,
    serverTime,
    players: [{ ...player, positionAt: serverTime }],
    grenades: [],
    clouds: [],
    match: {
      mode: "deathmatch",
      phase: "active",
      phaseEndsAt: null,
      teamScores: { blue: 0, red: 0 },
      objectiveScores: { blue: 0, red: 0 },
    },
  };
}

function setup() {
  const scene = new THREE.Scene();
  const socket = new FakeSocket();
  const net = new NetworkClient(socket, "http://test");
  const replication = new Replication({ interpolationDelayMs: 0 });
  const hud = { showNotification: vi.fn() } as unknown as HUD;
  const bulletStops: CollisionDetector = {
    checkForBulletCollision: vi.fn(() => false),
  };
  const manager = new RemotePlayerManager(
    scene,
    hud,
    net,
    replication,
    bulletStops
  );

  socket.receive(GAME_EVENTS.GAME.STATE, {
    selfId,
    players: [
      playerSnapshot("dead", 0, 0),
      {
        ...playerSnapshot("dead", 0, 0),
        id: selfId,
        userId: selfId,
        name: "Self",
        team: "blue",
      },
    ],
  });
  replication.push(
    worldSnapshot(1, 1000, playerSnapshot("dead", 0, 0)),
    1000
  );
  manager.update(1 / 60, new THREE.PerspectiveCamera());

  return { manager, net, socket, replication, hud };
}

beforeEach(() => {
  modelMocks.attachModel.mockImplementation(
    (
      parent: THREE.Object3D,
      _name: string,
      onReady?: (model: THREE.Group) => void
    ) => {
      const model = new THREE.Group() as THREE.Group & {
        animations: THREE.AnimationClip[];
      };
      model.animations = [];
      const socket = new THREE.Object3D();
      socket.name = "WeaponSocket";
      model.add(socket);
      parent.add(model);
      onReady?.(model);
    }
  );
  nameplateMocks.instances.length = 0;
  vi.stubGlobal("window", { __impactAnimations: [] });
  vi.spyOn(performance, "now").mockReturnValue(1000);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  modelMocks.attachModel.mockReset();
});

describe("RemotePlayerManager respawn state", () => {
  it("revives a dead remote when an alive snapshot reaches the renderer", () => {
    const { manager, replication } = setup();
    const player = manager.getPlayers().get(remoteId)!;
    expect(player.isDead).toBe(true);

    replication.push(
      worldSnapshot(2, 1050, playerSnapshot("alive", 10, 100)),
      1050
    );
    vi.mocked(performance.now).mockReturnValue(1050);
    manager.update(1 / 60, new THREE.PerspectiveCamera());

    expect(player.isDead).toBe(false);
    expect(player.mesh.position.x).toBe(10);
  });

  it("ignores a stale dead snapshot after an eager respawn", () => {
    const { manager, socket, replication } = setup();
    const player = manager.getPlayers().get(remoteId)!;

    socket.receive(GAME_EVENTS.PLAYER.RESPAWN, {
      playerId: remoteId,
      position: { x: 10, y: 1, z: 0 },
      rotation: 0,
      hp: 100,
    });
    expect(player.isDead).toBe(false);
    expect(player.mesh.position.x).toBe(10);

    replication.push(
      worldSnapshot(2, 1050, playerSnapshot("dead", 0, 0)),
      1050
    );
    vi.mocked(performance.now).mockReturnValue(1050);
    manager.update(1 / 60, new THREE.PerspectiveCamera());

    expect(player.isDead).toBe(false);
    expect(player.mesh.position.x).toBe(10);
  });

  it("lets a new lethal hit win over a stale alive snapshot", () => {
    const { manager, socket, replication } = setup();
    const player = manager.getPlayers().get(remoteId)!;

    socket.receive(GAME_EVENTS.PLAYER.RESPAWN, {
      playerId: remoteId,
      position: { x: 10, y: 1, z: 0 },
      rotation: 0,
      hp: 100,
    });
    socket.receive(GAME_EVENTS.COMBAT.HIT, {
      targetId: remoteId,
      hp: 0,
      damage: 100,
      position: { x: 10, y: 1, z: 0 },
    });
    expect(player.isDead).toBe(true);

    replication.push(
      worldSnapshot(2, 1050, playerSnapshot("alive", 10, 100)),
      1050
    );
    vi.mocked(performance.now).mockReturnValue(1050);
    manager.update(1 / 60, new THREE.PerspectiveCamera());

    expect(player.isDead).toBe(true);
  });

  it("revives from an alive game-state sync without showing a status toast", () => {
    const { manager, socket, hud } = setup();
    const player = manager.getPlayers().get(remoteId)!;

    socket.receive(GAME_EVENTS.GAME.STATE, {
      selfId,
      players: [
        playerSnapshot("alive", 20, 100),
        {
          ...playerSnapshot("alive", 0, 100),
          id: selfId,
          userId: selfId,
          name: "Self",
          team: "blue",
        },
      ],
    });

    expect(player.isDead).toBe(false);
    expect(player.mesh.position.x).toBe(20);
    expect(hud.showNotification).not.toHaveBeenCalled();
  });
});

describe("RemotePlayerManager sight", () => {
  const camera = new THREE.PerspectiveCamera();
  type Told = Partial<PlayerSnapshot>;

  function match() {
    const game = setup();
    const player = game.manager.getPlayers().get(remoteId)!;
    let tick = 1, time = 1000, inView = true;
    game.manager.setSight(() => inView);
    /** The next snapshot, 50 ms on. */
    const next = (told: Told = {}, sees = inView) => {
      inView = sees;
      time += 50;
      game.replication.push(worldSnapshot(++tick, time, { ...playerSnapshot("alive", 10, 100), ...told }), time);
      vi.mocked(performance.now).mockReturnValue(time);
      game.manager.update(1 / 60, camera);
    };
    next();
    return { ...game, player, next };
  }
  const nameplateShown = () => {
    const [{ setVisible }] = nameplateMocks.instances.slice(-1) as { setVisible: ReturnType<typeof vi.fn> }[];
    return setVisible.mock.lastCall![1];
  };

  it("draws an enemy only while in view, with a moment's grace at the edge", () => {
    const { manager, player, next } = match();
    expect(player.mesh.visible).toBe(true);
    expect(nameplateShown()).toBe(true);
    expect([...manager.aimPlayers()]).toHaveLength(1);

    next({}, false);
    expect(player.mesh.visible).toBe(true);
    for (let i = 0; i < 4; i++) next();
    expect(player.mesh.visible).toBe(false);
    expect(nameplateShown()).toBe(false);
    expect([...manager.aimPlayers()]).toEqual([]);
    expect(manager.containsPoint(player.mesh.position)).toBe(false);

    next({}, true);
    expect(player.mesh.visible).toBe(true);
  });

  it("always draws a teammate", () => {
    const { player, next } = match();
    for (let i = 0; i < 5; i++) next({ team: "blue" }, false);
    expect(player.mesh.visible).toBe(true);
  });

  it("hides an enemy the server says nothing about, and puts them right where they turn up", () => {
    const { manager, player, next } = match();
    for (let i = 0; i < 5; i++) next({ position: undefined, positionAt: 0 }, true);
    expect(player.mesh.visible).toBe(false);
    expect(manager.locate(remoteId)).toBeUndefined();

    next({ position: { x: -30, y: 1, z: 4 } });
    expect(player.mesh.visible).toBe(true);
    expect(player.mesh.position).toMatchObject({ x: -30, z: 4 });
    expect(manager.locate(remoteId)).toBe(player.mesh);
  });

  it("takes a death and a comeback out of sight in its stride", () => {
    const { socket, player, next } = match();
    const hidden = { position: undefined, positionAt: 0 };
    for (let i = 0; i < 5; i++) next(hidden, false);
    next({ ...hidden, status: "dead", hp: 0 });
    expect(player.isDead).toBe(true);
    expect(player.mesh.visible).toBe(false);

    socket.receive(GAME_EVENTS.PLAYER.RESPAWN, { playerId: remoteId, rotation: 0, hp: 100 });
    next(hidden);
    expect(player.isDead).toBe(false);
    expect(player.mesh.visible).toBe(false);
  });
});
