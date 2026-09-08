import type { ServerEventName, ServerPayload } from "@threejs-shooter/shared";
import type { RoomTransport } from "./transport";

/** Receives everything the room sends to one player. */
export type LocalListener = <E extends ServerEventName>(
  event: E,
  payload: ServerPayload<E>
) => void;

/**
 * RoomTransport for a room that lives in the same process as its players: the
 * browser's offline room, whose players are the local human (behind a
 * `LoopbackSocket`) and the bots. Each connected player registers a listener;
 * delivery is synchronous, so a listener that must not re-enter the room
 * (the loopback socket) defers on its own side.
 */
export class LocalTransport implements RoomTransport {
  private readonly listeners = new Map<string, LocalListener>();

  /** Player ids currently attached, in attach order. */
  get connected(): string[] {
    return [...this.listeners.keys()];
  }

  attach(playerId: string, listener: LocalListener): void {
    this.listeners.set(playerId, listener);
  }

  detach(playerId: string): void {
    this.listeners.delete(playerId);
  }

  send<E extends ServerEventName>(
    playerId: string,
    event: E,
    payload: ServerPayload<E>
  ): void {
    this.listeners.get(playerId)?.(event, payload);
  }

  broadcast<E extends ServerEventName>(
    event: E,
    payload: ServerPayload<E>,
    exceptPlayerId?: string
  ): void {
    for (const [id, listener] of this.listeners) {
      if (id === exceptPlayerId) continue;
      listener(event, payload);
    }
  }
}
