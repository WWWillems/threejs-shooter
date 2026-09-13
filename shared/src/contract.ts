import { GAME_EVENTS } from "./events";
import type {
  ChatMessageEvent,
  ChatMessageIntent,
  CombatHitEvent,
  CombatKillEvent,
  CrateDamagedEvent,
  CrateDestroyedEvent,
  GameStateEvent,
  GrenadeExplodedEvent,
  GrenadeThrowEvent,
  MatchPhaseEvent,
  MoneyBankedEvent,
  MoneyClaimEvent,
  MoneyDropIntent,
  MoneyDroppedEvent,
  MoneyExpiredEvent,
  MoneySpawnedEvent,
  MoneyTakenEvent,
  PickupClaimEvent,
  PickupExpiredEvent,
  PickupSpec,
  PickupTakenEvent,
  PlayerPositionEvent,
  PlayerRespawnedEvent,
  RespawnRequestEvent,
  Stamped,
  UserConnectionEvent,
  UserJoinRejectedEvent,
  UserJoinedBroadcast,
  UserJoinedEvent,
  UserLeaveIntent,
  WeaponEvent,
  WorldBlastEvent,
  WorldInteractIntent,
  WorldSnapshot,
} from "./types";

/**
 * Events a client may send to the server, bound to their payload types.
 * Shape follows socket.io's typed-events convention (event name -> listener signature),
 * so it can be passed straight to `io<ClientToServerEvents, ServerToClientEvents>()`
 * and `new Server<ClientToServerEvents, ServerToClientEvents>()`.
 */
export interface ClientToServerEvents {
  [GAME_EVENTS.WORLD.INTERACT]: (payload: WorldInteractIntent) => void;
  [GAME_EVENTS.USER.JOINED]: (payload: UserJoinedEvent) => void;
  [GAME_EVENTS.USER.LEAVE]: (payload: UserLeaveIntent) => void;
  [GAME_EVENTS.CHAT.MESSAGE]: (payload: ChatMessageIntent) => void;
  [GAME_EVENTS.PLAYER.POSITION]: (payload: PlayerPositionEvent) => void;
  [GAME_EVENTS.PLAYER.RESPAWN]: (payload: RespawnRequestEvent) => void;
  [GAME_EVENTS.WEAPON.SHOOT]: (payload: WeaponEvent) => void;
  [GAME_EVENTS.WEAPON.SWITCH]: (payload: WeaponEvent) => void;
  [GAME_EVENTS.PICKUP.CLAIM]: (payload: PickupClaimEvent) => void;
  [GAME_EVENTS.GRENADE.THROW]: (payload: GrenadeThrowEvent) => void;
  [GAME_EVENTS.MONEY.CLAIM]: (payload: MoneyClaimEvent) => void;
  [GAME_EVENTS.MONEY.DROP]: (payload: MoneyDropIntent) => void;
}

/** Events the server may send to a client, bound to their payload types. */
export interface ServerToClientEvents {
  [GAME_EVENTS.WORLD.ARC]: (payload: { points: import("./types").Vec3[] }) => void;
  [GAME_EVENTS.WORLD.BLAST]: (payload: WorldBlastEvent) => void;
  [GAME_EVENTS.GAME.STATE]: (payload: GameStateEvent) => void;
  [GAME_EVENTS.WORLD.SNAPSHOT]: (payload: WorldSnapshot) => void;
  [GAME_EVENTS.MATCH.PHASE]: (payload: MatchPhaseEvent) => void;
  [GAME_EVENTS.CHAT.MESSAGE]: (payload: ChatMessageEvent) => void;
  [GAME_EVENTS.USER.CONNECTED]: (payload: Stamped<UserConnectionEvent>) => void;
  [GAME_EVENTS.USER.JOINED]: (payload: Stamped<UserJoinedBroadcast>) => void;
  [GAME_EVENTS.USER.JOIN_REJECTED]: (payload: UserJoinRejectedEvent) => void;
  [GAME_EVENTS.USER.DISCONNECTED]: (
    payload: Stamped<UserConnectionEvent>
  ) => void;
  [GAME_EVENTS.PLAYER.RESPAWN]: (payload: PlayerRespawnedEvent) => void;
  [GAME_EVENTS.WEAPON.SHOOT]: (payload: Stamped<WeaponEvent>) => void;
  [GAME_EVENTS.WEAPON.SWITCH]: (payload: Stamped<WeaponEvent>) => void;
  [GAME_EVENTS.COMBAT.HIT]: (payload: CombatHitEvent) => void;
  [GAME_EVENTS.COMBAT.KILL]: (payload: CombatKillEvent) => void;
  [GAME_EVENTS.CRATE.DAMAGED]: (payload: CrateDamagedEvent) => void;
  [GAME_EVENTS.CRATE.DESTROYED]: (payload: CrateDestroyedEvent) => void;
  [GAME_EVENTS.PICKUP.SPAWNED]: (payload: PickupSpec) => void;
  [GAME_EVENTS.PICKUP.TAKEN]: (payload: PickupTakenEvent) => void;
  [GAME_EVENTS.PICKUP.EXPIRED]: (payload: PickupExpiredEvent) => void;
  [GAME_EVENTS.GRENADE.THROW]: (payload: Stamped<GrenadeThrowEvent>) => void;
  [GAME_EVENTS.GRENADE.EXPLODED]: (payload: GrenadeExplodedEvent) => void;
  [GAME_EVENTS.MONEY.SPAWNED]: (payload: MoneySpawnedEvent) => void;
  [GAME_EVENTS.MONEY.TAKEN]: (payload: MoneyTakenEvent) => void;
  [GAME_EVENTS.MONEY.DROPPED]: (payload: MoneyDroppedEvent) => void;
  [GAME_EVENTS.MONEY.BANKED]: (payload: MoneyBankedEvent) => void;
  [GAME_EVENTS.MONEY.EXPIRED]: (payload: MoneyExpiredEvent) => void;
}

export type ClientEventName = keyof ClientToServerEvents;
export type ServerEventName = keyof ServerToClientEvents;

/**
 * Every intent name at runtime, for adapters that route by name (the loopback
 * socket). `satisfies` keeps it in step with `ClientToServerEvents`: adding an
 * intent there without listing it here fails to compile.
 */
export const CLIENT_EVENT_NAMES = [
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
  GAME_EVENTS.MONEY.CLAIM,
  GAME_EVENTS.MONEY.DROP,
] as const satisfies readonly ClientEventName[];

type ListedClientEvent = (typeof CLIENT_EVENT_NAMES)[number];
// Compile-time check that no intent is missing from the list above.
const _everyIntentListed: ClientEventName extends ListedClientEvent ? true : never = true;
void _everyIntentListed;

export const isClientEventName = (name: string): name is ClientEventName =>
  (CLIENT_EVENT_NAMES as readonly string[]).includes(name);

/** Payload type of a client -> server event. */
export type ClientPayload<E extends ClientEventName> = Parameters<
  ClientToServerEvents[E]
>[0];

/** Payload type of a server -> client event. */
export type ServerPayload<E extends ServerEventName> = Parameters<
  ServerToClientEvents[E]
>[0];

/** What game code passes to `emit`: the payload without the timestamp the transport adds. */
export type OutgoingPayload<E extends ClientEventName> = Omit<
  ClientPayload<E>,
  "timestamp"
>;
