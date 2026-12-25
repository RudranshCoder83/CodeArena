import { randomUUID } from "node:crypto";
import jwt from "jsonwebtoken";
import type { Server, Socket } from "socket.io";
import { User } from "../models/User.js";
import { judge } from "../utils/judgeCode.js";
import { getRandomProblem, type Problem } from "../utils/problem.js";

type Difficulty = Problem["difficulty"];
type Verdict = "Accepted" | "Wrong Answer" | "Compilation Error" | "Runtime Error" | "Time Limit Exceeded" | "Memory Limit Exceeded";
type FinishReason = "accepted" | "opponent-left";

interface DuelPlayer {
  id: string;
  username: string;
  socketId: string;
}

interface DuelRoom {
  id: string;
  problem: Problem;
  players: DuelPlayer[];
  submitting: Set<string>;
  finished: boolean;
}

interface SocketData {
  user: Omit<DuelPlayer, "socketId">;
  roomId?: string;
}

interface ClientToServerEvents {
  "queue:join": (payload: { difficulty: string }) => void;
  "queue:cancel": () => void;
  "duel:submit": (payload: { code: string }) => void;
  "duel:leave": () => void;
}

interface ServerToClientEvents {
  "queue:waiting": (payload: { difficulty: Difficulty }) => void;
  "queue:cancelled": () => void;
  "queue:error": (payload: { message: string }) => void;
  "match:found": (payload: {
    roomId: string;
    problem: Problem;
    opponent: { id: string; username: string };
  }) => void;
  "duel:submission-result": (payload: {
    verdict: Verdict;
    passed: number;
    total: number;
    message?: string;
  }) => void;
  "duel:finished": (payload: {
    winnerId: string | null;
    winnerUsername: string | null;
    reason: FinishReason;
  }) => void;
  "duel:error": (payload: { message: string }) => void;
}

interface InterServerEvents {}

type DuelSocket = Socket<ClientToServerEvents, ServerToClientEvents, InterServerEvents, SocketData>;
type DuelServer = Server<ClientToServerEvents, ServerToClientEvents, InterServerEvents, SocketData>;

const waitingPlayers = new Map<Difficulty, DuelSocket[]>();
const rooms = new Map<string, DuelRoom>();

function removeFromQueue(socketId: string): void {
  for (const [difficulty, queue] of waitingPlayers) {
    const remaining = queue.filter((socket) => socket.id !== socketId);
    if (remaining.length === 0) waitingPlayers.delete(difficulty);
    else if (remaining.length !== queue.length) waitingPlayers.set(difficulty, remaining);
  }
}

function removeOtherSocketsForUser(userId: string, currentSocketId: string): void {
  for (const [difficulty, queue] of waitingPlayers) {
    const remaining = queue.filter((socket) => {
      const isDuplicate = socket.id !== currentSocketId && socket.data.user.id === userId;
      if (isDuplicate) socket.emit("queue:cancelled");
      return !isDuplicate;
    });
    if (remaining.length === 0) waitingPlayers.delete(difficulty);
    else if (remaining.length !== queue.length) waitingPlayers.set(difficulty, remaining);
  }
}

function finishRoom(
  io: DuelServer,
  room: DuelRoom,
  winner: DuelPlayer | undefined,
  reason: FinishReason,
): void {
  if (room.finished) return;
  room.finished = true;
  io.to(room.id).emit("duel:finished", {
    winnerId: winner?.id ?? null,
    winnerUsername: winner?.username ?? null,
    reason,
  });
  rooms.delete(room.id);
  for (const player of room.players) {
    const socket = io.sockets.sockets.get(player.socketId);
    if (socket) delete socket.data.roomId;
  }
}

export function setupDuelSocket(io: DuelServer): void {
  io.use(async (socket, next) => {
    const token = socket.handshake.auth?.token;
    const secret = process.env.JWT_SECRET;
    if (typeof token !== "string" || !secret) {
      next(new Error("Unauthorized"));
      return;
    }

    let decoded: string | jwt.JwtPayload;
    try {
      decoded = jwt.verify(token, secret);
    } catch {
      next(new Error("Unauthorized"));
      return;
    }
    if (typeof decoded === "string" || typeof decoded.id !== "string") {
      next(new Error("Unauthorized"));
      return;
    }

    try {
      const user = await User.findById(decoded.id).select("username");
      if (!user) {
        next(new Error("Unauthorized"));
        return;
      }

      socket.data.user = { id: user._id.toString(), username: user.username };
      next();
    } catch (error) {
      console.error("[Duel:auth] User lookup failed:", error);
      next(new Error("Authentication service unavailable"));
    }
  });

  io.on("connection", (socket) => {
    socket.on("queue:join", async (payload) => {
      const difficulty = payload?.difficulty;
      const selectedDifficulty = (["easy", "medium", "hard"] as const).find(
        (value) => value === difficulty,
      );
      if (!selectedDifficulty) {
        socket.emit("queue:error", { message: "Choose a valid difficulty." });
        return;
      }
      if (socket.data.roomId) {
        socket.emit("queue:error", { message: "You are already in a duel." });
        return;
      }
      if ([...rooms.values()].some((room) =>
        room.players.some((player) => player.id === socket.data.user.id),
      )) {
        socket.emit("queue:error", { message: "You are already in a duel on another connection." });
        return;
      }

      removeFromQueue(socket.id);
      removeOtherSocketsForUser(socket.data.user.id, socket.id);
      const queue = waitingPlayers.get(selectedDifficulty) ?? [];
      const opponentIndex = queue.findIndex(
        (candidate) => candidate.connected && candidate.data.user.id !== socket.data.user.id,
      );

      if (opponentIndex === -1) {
        queue.push(socket);
        waitingPlayers.set(selectedDifficulty, queue);
        socket.emit("queue:waiting", { difficulty: selectedDifficulty });
        return;
      }

      const opponent = queue.splice(opponentIndex, 1)[0];
      if (queue.length === 0) waitingPlayers.delete(selectedDifficulty);
      else waitingPlayers.set(selectedDifficulty, queue);

      const problem = getRandomProblem(selectedDifficulty);
      if (!problem) {
        socket.emit("queue:error", { message: "No problem is available for this difficulty." });
        opponent.emit("queue:error", { message: "No problem is available for this difficulty." });
        return;
      }

      const roomId = randomUUID();
      const players = [
        { ...socket.data.user, socketId: socket.id },
        { ...opponent.data.user, socketId: opponent.id },
      ];
      const room: DuelRoom = { id: roomId, problem, players, submitting: new Set(), finished: false };
      rooms.set(roomId, room);
      socket.data.roomId = roomId;
      opponent.data.roomId = roomId;
      await Promise.all([socket.join(roomId), opponent.join(roomId)]);

      socket.emit("match:found", {
        roomId,
        problem,
        opponent: { id: opponent.data.user.id, username: opponent.data.user.username },
      });
      opponent.emit("match:found", {
        roomId,
        problem,
        opponent: { id: socket.data.user.id, username: socket.data.user.username },
      });
    });

    socket.on("queue:cancel", () => {
      removeFromQueue(socket.id);
      socket.emit("queue:cancelled");
    });

    socket.on("duel:submit", async (payload) => {
      const roomId = socket.data.roomId;
      const room = roomId ? rooms.get(roomId) : undefined;
      if (!room || room.finished) {
        socket.emit("duel:error", { message: "This duel is no longer active." });
        return;
      }
      const code = payload?.code;
      if (typeof code !== "string" || !code.trim() || code.length > 50000) {
        socket.emit("duel:error", { message: "Send valid code (maximum 50,000 characters)." });
        return;
      }
      if (room.submitting.has(socket.data.user.id)) {
        socket.emit("duel:error", { message: "Your submission is already being judged." });
        return;
      }

      room.submitting.add(socket.data.user.id);
      try {
        const result = await judge(room.problem, code);
        if (room.finished || rooms.get(room.id) !== room) return;
        socket.emit("duel:submission-result", result);
        if (result.verdict === "Accepted") {
          const winner = room.players.find((player) => player.id === socket.data.user.id);
          finishRoom(io, room, winner, "accepted");
        }
      } catch (error) {
        console.error("[Duel:submit] Judging failed:", error);
        socket.emit("duel:error", { message: "Could not judge your code. Please try again." });
      } finally {
        room.submitting.delete(socket.data.user.id);
      }
    });

    socket.on("duel:leave", () => {
      const roomId = socket.data.roomId;
      const room = roomId ? rooms.get(roomId) : undefined;
      if (!room) return;
      const winner = room.players.find((player) => player.id !== socket.data.user.id);
      finishRoom(io, room, winner, "opponent-left");
    });

    socket.on("disconnect", () => {
      removeFromQueue(socket.id);
      const roomId = socket.data.roomId;
      const room = roomId ? rooms.get(roomId) : undefined;
      if (!room) return;
      const winner = room.players.find((player) => player.id !== socket.data.user.id);
      finishRoom(io, room, winner, "opponent-left");
    });
  });
}
