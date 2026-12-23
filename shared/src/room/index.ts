/**
 * The authoritative game room and its ports. Pure TypeScript: no sockets, no
 * Node, no Three.js. The server runs it behind socket.io; the browser runs it
 * behind a loopback socket for single player. Imported as
 * `@threejs-shooter/shared/room`, a subpath, so the room can itself import
 * the sim from `@threejs-shooter/shared` without a cycle.
 */
export { DEFAULT_ROOM_ID, DEFAULT_ROOM_NAME, GameRoom, type GameRoomOptions } from "./GameRoom";
export { RoomRegistry } from "./RoomRegistry";
export type { BotInteractionObservation, BotMoneyObservation, BotObservation } from "./botObservation";
export type { RoomTransport } from "./transport";
export { startTickLoop, type TickLoop } from "./tickLoop";
export { PausableClock } from "./PausableClock";
export { LocalTransport, type LocalListener } from "./localTransport";
export {
  MemoryClient,
  MemoryTransport,
  type OutboundMessage,
} from "./memoryTransport";
