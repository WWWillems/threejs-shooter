import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  GAME_EVENTS,
  MONEY_SPAWN_INTERVAL,
  PLAYER_MAX_HP,
  PLAYER_SIZE,
  aabbFromCenterSize,
  aabbIntersects,
  crateBox,
  mapFromLevel,
  movementOnlyColliders,
  parseLevelDocument,
  solidColliders,
  type MapLayout,
  type MatchRules,
} from "@threejs-shooter/shared";
import { GameRoom, MemoryClient, MemoryTransport } from "@threejs-shooter/shared/room";
import { BotDriver } from "./BotDriver";

const level = JSON.parse(readFileSync(new URL("../../levels/default.json", import.meta.url), "utf8"));
const defaultMap: MapLayout = mapFromLevel(parseLevelDocument(level));

const DT = 1 / 20;
const RULES: MatchRules = { mode: "deathmatch", scoreLimit: 1_000, roundMs: 60 * 60_000, roundEndMs: 2_000, countdownMs: 1_000 };

const MONEY_RULES: MatchRules = { ...RULES, mode: "money-run", scoreLimit: null };

/** A room full of bots on the default level with a fixed seed, ticked by hand. */
function botMatch(seed = 7, perTeam = 5, matchRules = RULES) {
  let now = 1_000_000;
  const clock = () => now;
  const transport = new MemoryTransport();
  const driver = new BotDriver(transport, { seed });
  const room = new GameRoom(driver, { map: defaultMap, clock, seed, matchRules });
  driver.bind(room, clock);
  const loop = driver.tickable(room);
  const run = (seconds: number, onTick?: () => void) => {
    const ticks = Math.round(seconds / DT);
    for (let i = 0; i < ticks; i++) {
      now += DT * 1000;
      loop.tick(DT, now);
      onTick?.();
    }
  };
  return { room, driver, transport, clock, run, fill: () => driver.fill(perTeam) };
}

const playerBoxAt = (p: { x: number; y: number; z: number }) => aabbFromCenterSize(p, PLAYER_SIZE);

describe("bot match through GameRoom + MemoryTransport", () => {
  it("gives bots a copied observation instead of live room state", () => {
    const { room, fill } = botMatch();
    fill();

    const observation = room.botObservation();
    const id = room.players.keys().next().value as string;
    const observedPlayer = observation.players.get(id)!;
    const observedState = [...observation.interactions.states.values()][0];

    expect(observation.players).not.toBe(room.players);
    expect(observedPlayer).not.toBe(room.players.get(id));
    expect(observation.crates).not.toBe(room.crates);
    expect(observation.interactions.states).not.toBe(room.interactions.states);

    room.players.get(id)!.hp = 0;
    room.players.get(id)!.position!.x += 100;
    if (observedState) room.interactions.states.get(observedState.id)!.open = 1;

    expect(observedPlayer.hp).toBe(PLAYER_MAX_HP);
    expect(observedPlayer.position!.x).not.toBe(room.players.get(id)!.position!.x);
    if (observedState) {
      expect(observedState.open).not.toBe(room.interactions.states.get(observedState.id)!.open);
    }
  });

  it("fills to 5v5 with room-side bots flagged as such", () => {
    const { room, driver, fill } = botMatch();
    fill();
    expect(driver.size).toBe(10);
    expect(room.teamCounts()).toEqual({ blue: 5, red: 5 });
    for (const player of room.players.values()) expect(player.bot).toBe(true);
    for (const row of Object.values(room.leaderBoard)) expect(row.bot).toBe(true);
    expect(new Set([...room.players.values()].map((p) => p.name)).size).toBe(10);
  });

  it("balances around a human and leaves warmup once both teams have players", () => {
    const { room, transport, run, fill } = botMatch();
    const human = new MemoryClient("human", room, transport, () => 0).connect();
    human.send(GAME_EVENTS.USER.JOINED, { name: "Me", roomId: "test" });
    fill();
    expect(room.teamCounts()).toEqual({ blue: 5, red: 5 });
    expect(room.players.get("human")!.bot).toBe(false);
    expect([...room.players.values()].filter((p) => p.bot)).toHaveLength(9);

    run(0.2);
    expect(room.match.phase).toBe("countdown");
    run(1.2);
    expect(room.match.phase).toBe("active");
  });

  it("bots leave their spawn and never stand inside a solid box", () => {
    const { room, run, fill } = botMatch();
    fill();
    const spawns = new Map([...room.players.values()].map((p) => [p.id, { ...p.position! }]));
    const solids = [...solidColliders(defaultMap).map((c) => c.box), ...movementOnlyColliders(defaultMap).map((c) => c.box)];

    run(8, () => {
      for (const player of room.players.values()) {
        if (player.status !== "alive" || !player.position) continue;
        const box = playerBoxAt(player.position);
        for (const solid of solids) expect(aabbIntersects(box, solid)).toBe(false);
        for (const crate of room.crates.values()) expect(aabbIntersects(box, crateBox(crate.spec))).toBe(false);
      }
    });

    let moved = 0;
    for (const player of room.players.values()) {
      const from = spawns.get(player.id)!;
      const to = player.position!;
      if (Math.hypot(to.x - from.x, to.z - from.z) > 3) moved += 1;
    }
    expect(moved).toBeGreaterThanOrEqual(8);
  });

  it("bots find each other and kills happen within a minute", () => {
    const { room, run, fill } = botMatch();
    fill();
    let shots = 0;
    let deaths = 0;
    const wasAlive = new Map<string, boolean>();
    run(60, () => {
      shots += room.projectiles.length;
      for (const player of room.players.values()) {
        const alive = player.status === "alive";
        if (wasAlive.get(player.id) === true && !alive) deaths += 1;
        wasAlive.set(player.id, alive);
      }
    });
    expect(shots).toBeGreaterThan(0);
    expect(deaths).toBeGreaterThan(0);
    const scored = Object.values(room.leaderBoard).reduce((sum, row) => sum + row.kills, 0);
    expect(scored).toBeGreaterThan(0);
    expect(room.teamScores.blue + room.teamScores.red).toBe(scored);
  });

  it("dead bots ask to respawn and come back alive", () => {
    const { room, run, fill } = botMatch();
    fill();
    let revived = 0;
    let longestDeath = 0;
    const deadSince = new Map<string, number>();
    run(60, () => {
      for (const player of room.players.values()) {
        if (player.status === "dead") {
          if (!deadSince.has(player.id)) deadSince.set(player.id, 0);
          else deadSince.set(player.id, deadSince.get(player.id)! + DT);
        } else if (deadSince.has(player.id)) {
          revived += 1;
          longestDeath = Math.max(longestDeath, deadSince.get(player.id)!);
          deadSince.delete(player.id);
        }
      }
    });
    expect(revived).toBeGreaterThan(0);
    // Respawn delay plus a retry window; nobody lingers.
    expect(longestDeath).toBeLessThan(4);
  });

  it("is deterministic for a fixed seed", () => {
    const a = botMatch(11);
    const b = botMatch(11);
    a.fill();
    b.fill();
    a.run(20);
    b.run(20);
    const snapshot = (room: GameRoom) =>
      [...room.players.values()].map((p) => [p.id, p.position?.x, p.position?.z, p.hp, p.status]);
    expect(snapshot(a.room)).toEqual(snapshot(b.room));
    expect(a.transport.outbox.length).toBe(b.transport.outbox.length);
  });

  it("in Money Run, bots fetch bags, carry them home and bank them", () => {
    const { room, driver, run, fill } = botMatch(5, 5, MONEY_RULES);
    fill();
    const states = new Set<string>();
    let carriedSeen = 0;
    run(MONEY_SPAWN_INTERVAL * 3 + 30, () => {
      for (const id of driver.ids) states.add(driver.brain(id)!.state);
      for (const bag of room.money!.bags.values()) if (bag.state.kind === "carried") carriedSeen += 1;
    });
    expect(states).toContain("fetch");
    expect(states).toContain("carry");
    expect(states).toContain("escort");
    expect(carriedSeen).toBeGreaterThan(0);
    const { blue, red } = room.money!.banked;
    expect(blue + red).toBeGreaterThan(0);
    // The round is decided on money, and the leaderboard credits the bankers.
    expect(room.leaderboardResponse().match.objectiveScores).toEqual({ blue, red });
    const bankedByPlayers = Object.values(room.leaderBoard).reduce((sum, row) => sum + row.banked, 0);
    expect(bankedByPlayers).toBe(blue + red);
  });

  it("bots keep moving instead of getting stuck on corners", () => {
    const { room, run, fill } = botMatch(11);
    fill();
    const before = new Map<string, { x: number; z: number }>();
    let tick = 0, looks = 0, still = 0;
    run(60, () => {
      if (tick++ % 100 !== 0) return;
      for (const p of room.players.values()) {
        const was = before.get(p.id);
        if (p.status !== "alive" || !p.position) { before.delete(p.id); continue; }
        before.set(p.id, { x: p.position.x, z: p.position.z });
        if (!was) continue;
        looks++;
        if (Math.hypot(was.x - p.position.x, was.z - p.position.z) < 0.6) still++;
      }
    });
    expect(looks).toBeGreaterThan(50);
    expect(still / looks).toBeLessThan(0.1);
  });

  it("removing bots empties the room and stops the tee", () => {
    const { room, driver, fill, run } = botMatch();
    fill();
    driver.clear();
    expect(driver.size).toBe(0);
    expect(room.players.size).toBe(0);
    run(1);
    expect(room.match.phase).toBe("warmup");
  });
});
