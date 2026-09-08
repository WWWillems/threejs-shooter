import { describe, expect, expectTypeOf, it } from "vitest";
import { GAME_EVENTS } from "./events";
import { CLIENT_EVENT_NAMES, isClientEventName } from "./contract";
import type {
  ClientEventName,
  ClientPayload,
  ClientToServerEvents,
  OutgoingPayload,
  ServerEventName,
  ServerPayload,
  ServerToClientEvents,
} from "./contract";
import type {
  ChatMessageEvent,
  ChatMessageIntent,
  CombatHitEvent,
  LeaderboardEntry,
  PlayerPositionEvent,
  PlayerSnapshot,
  Stamped,
  UserJoinRejectedEvent,
  UserJoinedBroadcast,
  UserJoinedEvent,
  WeaponEvent,
  WorldBlastEvent,
  WorldInteractIntent,
} from "./types";

const allEventNames = Object.values(GAME_EVENTS).flatMap((group) =>
  Object.values(group)
);

describe("event contract", () => {
  it("every event name is unique", () => {
    expect(new Set(allEventNames).size).toBe(allEventNames.length);
  });

  it("client -> server events bind to their payloads", () => {
    expectTypeOf<ClientPayload<"world:interact">>().toEqualTypeOf<WorldInteractIntent>();
    expectTypeOf<ClientPayload<"user:joined">>().toEqualTypeOf<UserJoinedEvent>();
    expectTypeOf<ClientPayload<"chat:message">>().toEqualTypeOf<ChatMessageIntent>();
    expectTypeOf<
      ClientPayload<"player:position">
    >().toEqualTypeOf<PlayerPositionEvent>();
    expectTypeOf<ClientPayload<"weapon:shoot">>().toEqualTypeOf<WeaponEvent>();
  });

  it("server -> client relays are stamped with the sender", () => {
    expectTypeOf<ServerPayload<"world:blast">>().toEqualTypeOf<WorldBlastEvent>();
    expectTypeOf<ServerPayload<"user:joined">>().toEqualTypeOf<
      Stamped<UserJoinedBroadcast>
    >();
    expectTypeOf<ServerPayload<"user:join-rejected">>().toEqualTypeOf<UserJoinRejectedEvent>();
    expectTypeOf<ServerPayload<"weapon:shoot">>().toHaveProperty("userId");
    expectTypeOf<ServerPayload<"combat:hit">>().toEqualTypeOf<CombatHitEvent>();
    expectTypeOf<ServerPayload<"chat:message">>().toEqualTypeOf<ChatMessageEvent>();
  });

  it("snapshots and leaderboard rows carry the room-set bot flag, and no intent can set it", () => {
    expectTypeOf<PlayerSnapshot>().toHaveProperty("bot");
    expectTypeOf<PlayerSnapshot["bot"]>().toEqualTypeOf<boolean>();
    expectTypeOf<LeaderboardEntry["bot"]>().toEqualTypeOf<boolean>();
    expectTypeOf<ClientPayload<"user:joined">>().not.toHaveProperty("bot");
  });

  it("lists every intent name once, for adapters that route by name", () => {
    expect(new Set(CLIENT_EVENT_NAMES).size).toBe(CLIENT_EVENT_NAMES.length);
    for (const name of CLIENT_EVENT_NAMES) expect(allEventNames).toContain(name);
    expect(isClientEventName(GAME_EVENTS.WEAPON.SHOOT)).toBe(true);
    expect(isClientEventName(GAME_EVENTS.WORLD.SNAPSHOT)).toBe(false);
  });

  it("outgoing payloads omit the transport-added timestamp", () => {
    expectTypeOf<OutgoingPayload<"player:respawn">>().not.toHaveProperty(
      "timestamp"
    );
  });

  it("every event in the maps is a known constant", () => {
    type Client = keyof ClientToServerEvents;
    type Server = keyof ServerToClientEvents;
    expectTypeOf<Client>().toEqualTypeOf<ClientEventName>();
    expectTypeOf<Server>().toEqualTypeOf<ServerEventName>();

    const client: ClientEventName[] = [
      GAME_EVENTS.WORLD.INTERACT,
      GAME_EVENTS.USER.JOINED,
      GAME_EVENTS.USER.LEAVE,
      GAME_EVENTS.CHAT.MESSAGE,
      GAME_EVENTS.PLAYER.POSITION,
      GAME_EVENTS.PLAYER.RESPAWN,
      GAME_EVENTS.WEAPON.SHOOT,
      GAME_EVENTS.WEAPON.SWITCH,
      GAME_EVENTS.PICKUP.CLAIM,
      GAME_EVENTS.GRENADE.THROW,
    ];
    const server: ServerEventName[] = [
      GAME_EVENTS.WORLD.SNAPSHOT,
      GAME_EVENTS.WORLD.BLAST,
      GAME_EVENTS.MATCH.PHASE,
      GAME_EVENTS.GAME.STATE,
      GAME_EVENTS.CHAT.MESSAGE,
      GAME_EVENTS.USER.CONNECTED,
      GAME_EVENTS.USER.JOINED,
      GAME_EVENTS.USER.JOIN_REJECTED,
      GAME_EVENTS.USER.DISCONNECTED,
      GAME_EVENTS.PLAYER.RESPAWN,
      GAME_EVENTS.WEAPON.SHOOT,
      GAME_EVENTS.WEAPON.SWITCH,
      GAME_EVENTS.COMBAT.HIT,
      GAME_EVENTS.COMBAT.KILL,
      GAME_EVENTS.CRATE.DAMAGED,
      GAME_EVENTS.CRATE.DESTROYED,
      GAME_EVENTS.PICKUP.SPAWNED,
      GAME_EVENTS.PICKUP.TAKEN,
      GAME_EVENTS.PICKUP.EXPIRED,
      GAME_EVENTS.GRENADE.THROW,
      GAME_EVENTS.GRENADE.EXPLODED,
    ];
    for (const name of [...client, ...server]) {
      expect(allEventNames).toContain(name);
    }
  });
});
