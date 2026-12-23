import {
  isClientEventName,
  type ClientEventName,
  type ClientPayload,
  type ServerEventName,
  type ServerPayload,
} from "@threejs-shooter/shared";
import type { GameRoom, LocalTransport } from "@threejs-shooter/shared/room";
import type { RawSocket } from "./NetworkClient";

type Listener = (...args: unknown[]) => void;

/** The id the offline room knows the local human by. */
export const LOCAL_PLAYER_ID = "local";

/**
 * A `RawSocket` whose far end is a `GameRoom` in the same tab. `emit` becomes
 * `room.applyIntent`; what the room sends back through its `LocalTransport`
 * is delivered to `on` listeners on a microtask, so the client sees the same
 * ordering it would over a real socket and no handler runs while the room is
 * still inside an intent or a tick.
 *
 * `NetworkClient` sits on top unchanged, so every renderer and the HUD work
 * offline exactly as they do online.
 */
export class LoopbackSocket implements RawSocket {
  readonly connected = true;
  private readonly listeners = new Map<string, Set<Listener>>();

  constructor(
    private readonly room: GameRoom,
    transport: LocalTransport,
    readonly playerId: string = LOCAL_PLAYER_ID
  ) {
    transport.attach(playerId, (event, payload) => this.deliver(event, payload));
    room.connect(playerId);
  }

  on(event: string, listener: Listener): void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(listener);
  }

  off(event: string, listener: Listener): void {
    this.listeners.get(event)?.delete(listener);
  }

  emit(event: string, ...args: unknown[]): void {
    if (!isClientEventName(event)) return;
    this.room.applyIntent(
      this.playerId,
      event,
      args[0] as ClientPayload<ClientEventName>
    );
  }

  private deliver<E extends ServerEventName>(
    event: E,
    payload: ServerPayload<E>
  ): void {
    queueMicrotask(() => {
      const set = this.listeners.get(event);
      if (!set) return;
      for (const listener of [...set]) listener(payload);
    });
  }
}
