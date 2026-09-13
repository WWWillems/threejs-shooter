# ADR 0004: One server, several rooms, one mode per room

- Status: accepted
- Date: 2026-09

## Context

Until now the server ran exactly one `GameRoom`, bound to the whole socket.io
server: every connection landed in it, every broadcast went to everyone, and
`GET /leaderboard` was its board. That was enough for one deathmatch.

We are adding a second way to play, Money Run ([ADR 0005](0005-money-run.md)),
and want both available online at the same time so a player picks one from
the menu. We also expect more rooms later (a second deathmatch when the first
is full, a test room, a room per map). A room's mode is fixed for the room,
not chosen per player.

Options considered for telling rooms apart:

1. **An environment variable** selecting the server's one mode. Rejected: one
   mode per deployment, no picking.
2. **socket.io namespaces**, one per mode (`/deathmatch`, `/money-run`).
   Cheap, but a namespace is a mode, not a room: two deathmatch rooms would
   need another mechanism anyway, and the client would reconnect to switch.
3. **Rooms with unique ids** the client names when it joins. One socket, one
   registry, any number of rooms of any mode.

## Decision

- **A `GameRoom` has an `id` and a `name`** (`GameRoomOptions`). The id is
  unique among the rooms one server runs and readable (`deathmatch`,
  `money-run`); it appears on the wire and in URLs. The room itself never
  routes by it.
- **`user:joined` names the room**: `{ name, roomId }`. The socket.io adapter
  (`server/src/adapters/socketio.ts`) looks the id up in a **`RoomRegistry`**
  (`shared/src/room/RoomRegistry.ts`) and answers
  `user:join-rejected { reason: "no-such-room" }` itself when there is none.
  A socket belongs to at most one room, the one its last accepted join named;
  its other intents are routed there, or dropped while it is in none. Joining
  another room leaves the current one first, exactly as `user:leave` would.
- **One transport per room.** `SocketIOTransport(io, roomId)` broadcasts to
  the socket.io room named after the game room; the adapter `socket.join`s
  and `socket.leave`s it in step with the game room's membership, so a
  refused join (room full) does not leak broadcasts.
- **Discovery is HTTP**: `GET /rooms` returns `RoomListResponse`
  (`{ rooms: RoomSummary[] }`, each `{ id, name, players, teamSize, phase }`),
  `GET /leaderboard/:roomId` one room's board. The bare `/leaderboard` keeps
  serving the first room for consumers that predate room ids. No `rooms:list`
  socket event, so `GameRoom` never learns about other rooms.
- **The client picks a room in the menu**: Multiplayer lists `/rooms`, the
  player picks one, then enters a nickname; `NetworkClient.join(name, roomId)`
  re-joins the same room after a reconnect. Single player builds its own room
  with id `local` and joins it by that name through the loopback.
- **The server boots a fixed list** (`ROOMS` in `server/src/index.ts`), each
  with its own tick loop. Creating rooms at runtime is not in scope.

## Consequences

- `GameRoom` is untouched by routing: it still sees `connect` / `applyIntent`
  / `leave` for one set of players. Tests keep running one room on the memory
  adapter and pass any `roomId` on the join.
- A mode is a property of a room, so [ADR 0005](0005-money-run.md) can put it
  in the room's `MatchRules` and let the registry list it.
- Two rooms cost two tick loops and two simulations on one Node process. The
  room ticks in about a millisecond, so this is not a concern at this size.
- `user:connected`, which used to greet a socket on connection, now fires
  when the socket enters a room. Nothing on the client listened to it.
- Rooms never share players, chat, or leaderboards; a player who wants the
  other mode leaves and joins the other room like a lobby quit.

## Out of scope

- Rooms created on demand, a lobby, private rooms, matchmaking.
- More than one map: every room loads the default level.
