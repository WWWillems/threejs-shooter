import type { RawSocket } from "./NetworkClient";

type Listener = (...args: unknown[]) => void;

/**
 * A `RawSocket` that forwards to whichever real socket is attached right now:
 * the socket.io connection for multiplayer, a `LoopbackSocket` for single
 * player, or nothing while the title screen is up. Listeners registered
 * through it survive a switch: they are removed from the old target and
 * re-added to the new one, so the one `NetworkClient` every component holds
 * keeps working across modes.
 */
export class SwitchableSocket implements RawSocket {
  private target: RawSocket | null = null;
  private readonly listeners = new Map<string, Set<Listener>>();

  get connected(): boolean {
    return this.target?.connected ?? false;
  }

  get current(): RawSocket | null {
    return this.target;
  }

  /** Route through `socket` from now on. Passing `null` detaches. */
  attach(socket: RawSocket | null): void {
    if (socket === this.target) return;
    if (this.target) {
      for (const [event, set] of this.listeners) {
        for (const listener of set) this.target.off(event, listener);
      }
    }
    this.target = socket;
    if (socket) {
      for (const [event, set] of this.listeners) {
        for (const listener of set) socket.on(event, listener);
      }
    }
  }

  on(event: string, listener: Listener): void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(listener);
    this.target?.on(event, listener);
  }

  off(event: string, listener: Listener): void {
    this.listeners.get(event)?.delete(listener);
    this.target?.off(event, listener);
  }

  emit(event: string, ...args: unknown[]): void {
    this.target?.emit(event, ...args);
  }
}
