import { io } from "socket.io-client";
import {
  GAME_EVENTS,
  emptyTeamScores,
  type ClientEventName,
  type ClientPayload,
  type LeaderboardResponse,
  type OutgoingPayload,
  type RoomListResponse,
  type RoomSummary,
  type ServerEventName,
  type ServerPayload,
  type Team,
} from "@threejs-shooter/shared";
import type { GameRoom, LocalTransport } from "@threejs-shooter/shared/room";
import { LoopbackSocket } from "./LoopbackSocket";
import { SwitchableSocket } from "./SwitchableSocket";

/**
 * The untyped transport underneath NetworkClient. socket.io's Socket satisfies
 * it; tests provide a fake. Contract typing is enforced by NetworkClient's
 * public API, not by the transport.
 */
export interface RawSocket {
  connected: boolean;
  on(event: string, listener: (...args: unknown[]) => void): void;
  off(event: string, listener: (...args: unknown[]) => void): void;
  emit(event: string, ...args: unknown[]): void;
}

export type Unsubscribe = () => void;

const normalizeServerUrl = (serverUrl: string): string =>
  serverUrl.replace(/\/+$/, "");

/**
 * One far end the client can talk to. Online it is the socket.io connection;
 * offline it is a `GameRoom` in this tab behind a `LoopbackSocket`, whose
 * clock stamps our intents (so a paused room and our timestamps never drift
 * apart) and which answers the leaderboard without HTTP.
 */
export interface Backend {
  socket: RawSocket;
  clock: () => number;
  /** The rooms a player can join through this backend. */
  rooms: () => Promise<RoomSummary[]>;
  leaderboard: (roomId: string) => Promise<LeaderboardResponse>;
}

const EMPTY_LEADERBOARD: LeaderboardResponse = {
  players: {},
  teams: emptyTeamScores(),
  match: {
    mode: "deathmatch",
    phase: "warmup",
    phaseEndsAt: null,
    teamScores: emptyTeamScores(),
    objectiveScores: emptyTeamScores(),
  },
};

interface JoinRequest {
  name: string;
  roomId: string;
}

/**
 * The client's single door to the server: typed send/receive over the shared
 * event contract, join + automatic re-join after a reconnect, and the
 * leaderboard fetch. Every component holds the one instance; which backend
 * is behind it (remote server or in-tab room) is chosen from the main menu
 * with `useRemote` / `useLocal`, and nothing above this class can tell.
 */
export class NetworkClient {
  private joined: JoinRequest | null = null;
  /** The room of our last join, kept for the leaderboard until the next join. */
  private roomId: string | null = null;
  private _selfId: string | null = null;
  private _selfTeam: Team | null = null;
  private readonly serverUrl: string;
  private readonly socket: SwitchableSocket;
  private backend: Backend | null = null;
  private remote: Backend | null = null;

  /**
   * `socket`, when given, is attached immediately as the backend (tests pass
   * a fake; `Date.now` stamps and HTTP serves the leaderboard). Without one
   * the client starts detached and a mode picks the backend later.
   */
  constructor(socket: RawSocket | null, serverUrl: string) {
    this.serverUrl = normalizeServerUrl(serverUrl);
    this.socket = new SwitchableSocket();
    // socket.io assigns a new id after reconnecting; the server forgot us, so
    // re-register and let everyone rebuild our presence.
    this.socket.on("connect", () => {
      if (this.joined) {
        this.sendJoin();
      }
    });
    this.on(GAME_EVENTS.GAME.STATE, ({ selfId, players }) => {
      this._selfId = selfId;
      this._selfTeam = players.find((p) => p.id === selfId)?.team ?? null;
    });
    // A refused join is final for this attempt: don't re-send it on reconnect.
    this.on(GAME_EVENTS.USER.JOIN_REJECTED, () => {
      this.joined = null;
    });
    if (socket) this.use(this.remoteBackend(socket));
  }

  /** Our player id as the server knows it. Null until the server has acknowledged our join. */
  get selfId(): string | null {
    return this._selfId;
  }

  /** The team the server put us on. Null until the server has acknowledged our join. */
  get selfTeam(): Team | null {
    return this._selfTeam;
  }

  /** Open a socket.io connection to the game server right away. */
  static connect(serverUrl: string): NetworkClient {
    const net = new NetworkClient(null, serverUrl);
    net.useRemote();
    return net;
  }

  /**
   * A client attached to a `GameRoom` running in this tab (single player).
   */
  static connectLocal(
    room: GameRoom,
    transport: LocalTransport,
    clock: () => number,
  ): NetworkClient {
    const net = new NetworkClient(null, "local://room");
    net.useLocal(room, transport, clock);
    return net;
  }

  /**
   * Talk to the game server at `serverUrl`. The socket.io connection is opened
   * on first use and kept for the rest of the session.
   */
  useRemote(): void {
    if (!this.remote) {
      this.remote = this.remoteBackend(
        io(this.serverUrl) as unknown as RawSocket,
      );
    }
    this.use(this.remote);
  }

  /** Talk to a room in this tab through a loopback socket. */
  useLocal(room: GameRoom, transport: LocalTransport, clock: () => number): void {
    this.use({
      socket: new LoopbackSocket(room, transport),
      clock,
      rooms: async () => [room.summary()],
      leaderboard: async () => room.leaderboardResponse(),
    });
  }

  /** Detach from the current backend; sends go nowhere until the next `use*`. */
  detach(): void {
    this.joined = null;
    this.backend = null;
    this.socket.attach(null);
  }

  get isConnected(): boolean {
    return this.socket.connected;
  }

  /** Send a client -> server event. The timestamp is added here. */
  send<E extends ClientEventName>(event: E, payload: OutgoingPayload<E>): void {
    const clock = this.backend?.clock ?? Date.now;
    const stamped = { ...payload, timestamp: clock() } as ClientPayload<E>;
    this.socket.emit(event, stamped);
  }

  /** Subscribe to a server -> client event. Returns an unsubscribe function. */
  on<E extends ServerEventName>(
    event: E,
    handler: (payload: ServerPayload<E>) => void,
  ): Unsubscribe {
    const listener = (...args: unknown[]) =>
      handler(args[0] as ServerPayload<E>);
    this.socket.on(event, listener);
    return () => this.socket.off(event, listener);
  }

  /**
   * Join room `roomId`. The server answers with `game:state` (team and spawn
   * in our own entry) or `user:join-rejected`.
   */
  join(name: string, roomId: string): void {
    this.joined = { name, roomId };
    this.roomId = roomId;
    this.sendJoin();
  }

  /** The rooms the current backend offers; empty while detached. */
  async getRooms(): Promise<RoomSummary[]> {
    if (!this.backend) return [];
    return this.backend.rooms();
  }

  /** The rooms on the remote server, fetched over HTTP without a socket. */
  async fetchRemoteRooms(): Promise<RoomSummary[]> {
    try {
      const response = await fetch(`${this.serverUrl}/rooms`);
      if (!response.ok) {
        throw new Error(`Failed to fetch rooms: ${response.status}`);
      }
      return ((await response.json()) as RoomListResponse).rooms;
    } catch (error) {
      console.error("Error fetching rooms:", error);
      return [];
    }
  }

  /**
   * Leave the game without closing the socket, as when a player quits to the
   * lobby. The server drops us like a disconnect would and there is nothing
   * left to re-join on the next reconnect. `selfId` and `selfTeam` keep the
   * answer to our last join until a new one replaces them, so anything still
   * reading the snapshot stream can tell which entry used to be ours.
   */
  leave(): void {
    if (!this.joined) return;
    this.joined = null;
    this.send(GAME_EVENTS.USER.LEAVE, {});
  }

  /** The board of the room we last joined; empty before any join. */
  async getLeaderboard(): Promise<LeaderboardResponse> {
    if (!this.backend || this.roomId === null) return EMPTY_LEADERBOARD;
    return this.backend.leaderboard(this.roomId);
  }

  private use(backend: Backend): void {
    this.joined = null;
    this.backend = backend;
    this.socket.attach(backend.socket);
  }

  private remoteBackend(socket: RawSocket): Backend {
    return {
      socket,
      clock: Date.now,
      rooms: () => this.fetchRemoteRooms(),
      leaderboard: (roomId) => this.fetchLeaderboard(roomId),
    };
  }

  private async fetchLeaderboard(roomId: string): Promise<LeaderboardResponse> {
    try {
      const response = await fetch(
        `${this.serverUrl}/leaderboard/${encodeURIComponent(roomId)}`,
      );
      if (!response.ok) {
        throw new Error(`Failed to fetch leaderboard: ${response.status}`);
      }
      return (await response.json()) as LeaderboardResponse;
    } catch (error) {
      console.error("Error fetching leaderboard:", error);
      return EMPTY_LEADERBOARD;
    }
  }

  private sendJoin(): void {
    if (!this.joined) return;
    this.send(GAME_EVENTS.USER.JOINED, {
      name: this.joined.name,
      roomId: this.joined.roomId,
    });
  }
}
