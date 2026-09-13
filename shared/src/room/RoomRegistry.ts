import type { RoomListResponse } from "@threejs-shooter/shared";
import type { GameRoom } from "./GameRoom";

/**
 * The rooms one server runs, keyed by `GameRoom.id`. The adapter routes each
 * `user:joined` to the room it names; `GET /rooms` serves `list()`. Rooms do
 * not know about each other.
 */
export class RoomRegistry {
  private readonly rooms = new Map<string, GameRoom>();

  constructor(rooms: Iterable<GameRoom> = []) {
    for (const room of rooms) this.add(room);
  }

  add(room: GameRoom): this {
    if (this.rooms.has(room.id)) {
      throw new Error(`Duplicate room id: ${room.id}`);
    }
    this.rooms.set(room.id, room);
    return this;
  }

  get(id: string): GameRoom | undefined {
    return this.rooms.get(id);
  }

  all(): GameRoom[] {
    return [...this.rooms.values()];
  }

  list(): RoomListResponse {
    return { rooms: this.all().map((room) => room.summary()) };
  }
}
