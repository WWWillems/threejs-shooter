import express from "express";
import * as http from "http";
import { Server as SocketIO } from "socket.io";
import cors from "cors";
import { TICK_RATE, type MatchMode } from "@threejs-shooter/shared";
import { GameRoom, RoomRegistry, startTickLoop } from "@threejs-shooter/shared/room";
import { loadServerLevel } from "./levelLoader";
import {
  attachSocketIO,
  SocketIOTransport,
  type GameServer,
} from "./adapters/socketio";

const app = express();
const server = http.createServer(app);

const allowedOrigins = [
  "https://bang-bang.dapps.be",
  "https://bang-bang-teal.vercel.app/",
  "http://localhost:5173",
];

// Configure CORS for Express
app.use(
  cors({
    origin: allowedOrigins,
    methods: ["GET", "POST"],
    credentials: true,
  }),
);

const io: GameServer = new SocketIO(server, {
  cors: {
    origin: allowedOrigins,
    methods: ["GET", "POST"],
    credentials: true,
  },
});

const PORT = process.env.PORT || 3000;

/** The rooms this server runs. Each has its own transport and tick loop. */
const ROOMS: { id: string; name: string; mode: MatchMode }[] = [
  { id: "deathmatch", name: "Deathmatch", mode: "deathmatch" },
  { id: "money-run", name: "Money Run", mode: "money-run" },
];

const map = loadServerLevel();
const registry = new RoomRegistry(
  ROOMS.map(({ id, name, mode }) => new GameRoom(new SocketIOTransport(io, id), { id, name, mode, map })),
);
attachSocketIO(io, registry);
for (const room of registry.all()) startTickLoop(room, TICK_RATE);

server.listen(PORT, () => {
  console.log(`✅ Server listening on port ${PORT}`);
});

app.get("/", (_req, res) => {
  res.send("<h1>Hello world</h1>");
});

app.get("/rooms", (_req, res) => {
  res.json(registry.list());
});

app.get("/leaderboard/:roomId", (req, res) => {
  const room = registry.get(req.params.roomId);
  if (!room) {
    res.status(404).json({ error: "no-such-room" });
    return;
  }
  res.json(room.leaderboardResponse());
});

// The pre-rooms URL: the first room's board, for consumers that predate room ids.
app.get("/leaderboard", (_req, res) => {
  res.json(registry.all()[0].leaderboardResponse());
});
