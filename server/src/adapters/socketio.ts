import type { Server, Socket } from "socket.io";
import {
  GAME_EVENTS,
  type ClientEventName,
  type ClientPayload,
  type ClientToServerEvents,
  type ServerEventName,
  type ServerPayload,
  type ServerToClientEvents,
  type UserJoinedEvent,
} from "@threejs-shooter/shared";
import type { GameRoom, RoomRegistry, RoomTransport } from "@threejs-shooter/shared/room";

export type GameServer = Server<ClientToServerEvents, ServerToClientEvents>;
type GameSocket = Socket<ClientToServerEvents, ServerToClientEvents>;

/**
 * RoomTransport backed by a socket.io server, for one game room. Player ids
 * are socket ids; a broadcast reaches the socket.io room named after the game
 * room, which the adapter keeps in step with who has joined it.
 */
export class SocketIOTransport implements RoomTransport {
  constructor(
    private readonly io: GameServer,
    private readonly roomId: string
  ) {}

  send<E extends ServerEventName>(
    playerId: string,
    event: E,
    payload: ServerPayload<E>
  ): void {
    const args = [payload] as Parameters<ServerToClientEvents[E]>;
    this.io.to(playerId).emit(event, ...args);
  }

  broadcast<E extends ServerEventName>(
    event: E,
    payload: ServerPayload<E>,
    exceptPlayerId?: string
  ): void {
    const args = [payload] as Parameters<ServerToClientEvents[E]>;
    const room = this.io.to(this.roomId);
    const target = exceptPlayerId ? room.except(exceptPlayerId) : room;
    target.emit(event, ...args);
  }
}

/** Every intent other than the join, which the adapter handles itself. */
const ROUTED_INTENTS: readonly ClientEventName[] = [
  GAME_EVENTS.WORLD.INTERACT,
  GAME_EVENTS.CHAT.MESSAGE,
  GAME_EVENTS.PLAYER.POSITION,
  GAME_EVENTS.PLAYER.RESPAWN,
  GAME_EVENTS.WEAPON.SHOOT,
  GAME_EVENTS.WEAPON.SWITCH,
  GAME_EVENTS.PICKUP.CLAIM,
  GAME_EVENTS.GRENADE.THROW,
];

/**
 * Wire socket.io connection lifecycle and inbound events into the rooms.
 *
 * A socket belongs to at most one room at a time: the one its last accepted
 * `user:joined` named. Until then its intents go nowhere. Joining another room
 * leaves the current one first, exactly as `user:leave` would.
 */
export function attachSocketIO(io: GameServer, registry: RoomRegistry): void {
  io.on("connection", (socket) => {
    console.log("A user connected:", socket.id);
    let current: GameRoom | null = null;

    const leaveCurrent = () => {
      if (!current) return;
      current.leave(socket.id);
      socket.leave(current.id);
      current = null;
    };

    const join = (payload: UserJoinedEvent) => {
      const room = registry.get(payload?.roomId);
      if (!room) {
        socket.emit(GAME_EVENTS.USER.JOIN_REJECTED, { reason: "no-such-room" });
        return;
      }
      if (current && current !== room) leaveCurrent();
      if (current !== room) {
        socket.join(room.id);
        room.connect(socket.id);
      }
      room.applyIntent(socket.id, GAME_EVENTS.USER.JOINED, payload);
      // A refused join (room full) leaves the socket out of the room's
      // broadcasts; it may try another room.
      if (room.players.has(socket.id)) {
        current = room;
      } else {
        socket.leave(room.id);
        current = null;
      }
    };

    socket.on(GAME_EVENTS.USER.JOINED, join);
    socket.on(GAME_EVENTS.USER.LEAVE, (p) => {
      current?.applyIntent(socket.id, GAME_EVENTS.USER.LEAVE, p);
      leaveCurrent();
    });
    for (const event of ROUTED_INTENTS) routeIntent(socket, event, () => current);

    socket.on("disconnect", () => {
      console.log("User disconnected:", socket.id);
      leaveCurrent();
    });
  });
}

/**
 * socket.io's listener typing does not distribute over a generic event name,
 * so the registration is funnelled through one cast per event.
 */
function routeIntent<E extends ClientEventName>(
  socket: GameSocket,
  event: E,
  room: () => GameRoom | null
): void {
  const listener = (payload: ClientPayload<E>) =>
    room()?.applyIntent(socket.id, event, payload);
  (socket.on as (event: E, listener: (payload: ClientPayload<E>) => void) => void)(
    event,
    listener
  );
}
