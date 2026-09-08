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
      phase: "active",
      phaseEndsAt: null,
      teamScores: { blue: 0, red: 0 },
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

  it("revives from an alive game-state sync without showing a respawn toast", () => {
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
    expect(hud.showNotification).not.toHaveBeenCalledWith(
      "status-remote",
      "Player Respawned",
      "Player has respawned",
      "🔄"
    );
  });
});
