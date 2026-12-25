import { randomUUID } from "node:crypto";
import jwt from "jsonwebtoken";
import type { Server, Socket } from "socket.io";
import { Types } from "mongoose";
import { Match } from "../models/Match.js";
import { User } from "../models/User.js";
import { judge, type JudgeResult } from "../utils/judgeCode.js";
import { getRandomProblem, type Problem } from "../utils/problem.js";

type Difficulty = Problem["difficulty"];
type FinishReason = "accepted" | "opponent-left" | "draw";

interface DuelPlayer {
  id: string;
  username: string;
  socketId: string;
  connected: boolean;
}

interface DuelRoom {
  id: string;
  problem: Problem;
  players: DuelPlayer[];
  submitting: Set<string>;
  disconnectTimers: Map<string, ReturnType<typeof setTimeout>>;
  finalizing: boolean;
  finished: boolean;
  outcome?: DuelOutcome;
  cleanupTimer?: ReturnType<typeof setTimeout>;
}

export interface DuelSocketData {
  user: { id: string; username: string };
  roomId?: string;
}

interface LeaveResult {
  ok: boolean;
  message?: string;
}

export interface DuelClientToServerEvents {
  "queue:join": (payload: { difficulty: string }) => void;
  "queue:cancel": () => void;
  "duel:resume": (payload: { roomId: string }) => void;
  "duel:submit": (payload: { code: string }) => void;
  "duel:leave": (acknowledge: (result: LeaveResult) => void) => void;
}

export interface DuelServerToClientEvents {
  "queue:waiting": (payload: { difficulty: Difficulty }) => void;
  "queue:cancelled": () => void;
  "queue:error": (payload: { message: string }) => void;
  "match:found": (payload: MatchPayload) => void;
  "match:resumed": (payload: MatchPayload) => void;
  "match:resume-error": (payload: { roomId: string; message: string }) => void;
  "duel:opponent-connection": (payload: { connected: boolean }) => void;
  "duel:submission-result": (payload: JudgeResult & { roomId: string }) => void;
  "duel:finished": (payload: DuelOutcome) => void;
  "duel:error": (payload: { roomId?: string; message: string }) => void;
}

interface MatchPayload {
  roomId: string;
  problem: Problem;
  opponent: { id: string; username: string };
}

interface DuelOutcome {
  roomId: string;
  winnerId: string | null;
  winnerUsername: string | null;
  reason: FinishReason;
}

export interface DuelMatchRecord {
  player1Id: string;
  player2Id: string;
  winnerId: string | null;
  problemSlug: string;
  status: "completed" | "forfeit" | "draw";
}

export interface DuelSocketDependencies {
  findUser: (id: string) => Promise<{ id: string; username: string } | null>;
  getProblem: (difficulty: Difficulty) => Problem | undefined;
  judge: (problem: Problem, code: string) => Promise<JudgeResult>;
  saveMatch: (match: DuelMatchRecord) => Promise<void>;
  reconnectGraceMs: number;
  finishedRoomTtlMs: number;
}

export type DuelSocket = Socket<
  DuelClientToServerEvents,
  DuelServerToClientEvents,
  Record<string, never>,
  DuelSocketData
>;
export type DuelServer = Server<
  DuelClientToServerEvents,
  DuelServerToClientEvents,
  Record<string, never>,
  DuelSocketData
>;

const defaultDependencies: DuelSocketDependencies = {
  findUser: async (id) => {
    const user = await User.findById(id).select("username");
    return user ? { id: user._id.toString(), username: user.username } : null;
  },
  getProblem: getRandomProblem,
  judge,
  saveMatch: async (match) => {
    const winner = match.winnerId ? new Types.ObjectId(match.winnerId) : null;
    await Match.create({
      player1: new Types.ObjectId(match.player1Id),
      player2: new Types.ObjectId(match.player2Id),
      winner,
      problemSlug: match.problemSlug,
      status: match.status,
    });
  },
  reconnectGraceMs: 20_000,
  finishedRoomTtlMs: 5 * 60_000,
};

export function setupDuelSocket(
  io: DuelServer,
  dependencies: DuelSocketDependencies = defaultDependencies,
): void {
  const waitingPlayers = new Map<Difficulty, DuelSocket[]>();
  const rooms = new Map<string, DuelRoom>();

  const removeSocketFromQueue = (socketId: string): void => {
    for (const [difficulty, queue] of waitingPlayers) {
      const remaining = queue.filter((socket) => socket.id !== socketId);
      if (remaining.length === 0) waitingPlayers.delete(difficulty);
      else if (remaining.length !== queue.length) waitingPlayers.set(difficulty, remaining);
    }
  };

  const findActiveRoom = (userId: string): DuelRoom | undefined =>
    [...rooms.values()].find(
      (room) => !room.finished && room.players.some((player) => player.id === userId),
    );

  const playerForSocket = (room: DuelRoom, socket: DuelSocket): DuelPlayer | undefined =>
    room.players.find((player) => player.id === socket.data.user.id);

  const emitError = (socket: DuelSocket, message: string, roomId?: string): void => {
    socket.emit("duel:error", { message, roomId });
  };

  const scheduleDisconnectForfeit = (room: DuelRoom, player: DuelPlayer): void => {
    const timer = setTimeout(() => {
      room.disconnectTimers.delete(player.id);
      if (
        room.finished
        || player.connected
        || rooms.get(room.id) !== room
      ) return;
      if (room.finalizing || room.submitting.has(player.id)) {
        scheduleDisconnectForfeit(room, player);
        return;
      }
      const winner = room.players.find((candidate) => candidate.id !== player.id);
      const bothDisconnected = room.players.every((candidate) => !candidate.connected);
      void finishRoom(room, bothDisconnected ? undefined : winner, bothDisconnected ? "draw" : "opponent-left");
    }, dependencies.reconnectGraceMs);
    timer.unref?.();
    room.disconnectTimers.set(player.id, timer);
  };

  const finishRoom = async (
    room: DuelRoom,
    winner: DuelPlayer | undefined,
    reason: FinishReason,
  ): Promise<boolean> => {
    if (room.finished || room.finalizing) return false;
    room.finalizing = true;

    const outcome: DuelOutcome = {
      roomId: room.id,
      winnerId: winner?.id ?? null,
      winnerUsername: winner?.username ?? null,
      reason,
    };

    try {
      await dependencies.saveMatch({
        player1Id: room.players[0].id,
        player2Id: room.players[1].id,
        winnerId: outcome.winnerId,
        problemSlug: room.problem.slug,
        status: reason === "accepted" ? "completed" : reason === "draw" ? "draw" : "forfeit",
      });
    } catch (error) {
      room.finalizing = false;
      console.error("[Duel:finish] Could not persist match result:", error);
      for (const player of room.players) {
        const playerSocket = io.sockets.sockets.get(player.socketId);
        if (playerSocket?.connected) {
          emitError(playerSocket as DuelSocket, "Could not save the match result. Please retry.", room.id);
        }
      }
      if (reason !== "accepted") {
        const disconnectedPlayer = room.players.find((player) => !player.connected);
        if (disconnectedPlayer) scheduleDisconnectForfeit(room, disconnectedPlayer);
      }
      return false;
    }

    room.finished = true;
    room.finalizing = false;
    room.outcome = outcome;
    for (const timer of room.disconnectTimers.values()) clearTimeout(timer);
    room.disconnectTimers.clear();
    io.to(room.id).emit("duel:finished", outcome);
    room.cleanupTimer = setTimeout(() => {
      rooms.delete(room.id);
    }, dependencies.finishedRoomTtlMs);
    room.cleanupTimer.unref?.();
    return true;
  };

  const markDisconnected = (socket: DuelSocket): void => {
    removeSocketFromQueue(socket.id);
    const room = socket.data.roomId ? rooms.get(socket.data.roomId) : undefined;
    if (!room || room.finished) return;
    const player = playerForSocket(room, socket);
    if (!player || player.socketId !== socket.id) return;

    player.connected = false;
    const previousTimer = room.disconnectTimers.get(player.id);
    if (previousTimer) clearTimeout(previousTimer);
    io.to(room.id).emit("duel:opponent-connection", { connected: false });
    scheduleDisconnectForfeit(room, player);
  };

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
      const user = await dependencies.findUser(decoded.id);
      if (!user) {
        next(new Error("Unauthorized"));
        return;
      }
      socket.data.user = user;
      next();
    } catch (error) {
      console.error("[Duel:auth] User lookup failed:", error);
      next(new Error("Authentication service unavailable"));
    }
  });

  io.on("connection", (socket) => {
    socket.on("queue:join", async (payload) => {
      const difficulty = (["easy", "medium", "hard"] as const).find(
        (value) => value === payload?.difficulty,
      );
      if (!difficulty) {
        socket.emit("queue:error", { message: "Choose a valid difficulty." });
        return;
      }
      if (findActiveRoom(socket.data.user.id)) {
        socket.emit("queue:error", { message: "You are already in a duel." });
        return;
      }

      removeSocketFromQueue(socket.id);
      for (const [level, queue] of waitingPlayers) {
        const remaining = queue.filter((candidate) => {
          const sameUser = candidate.data.user.id === socket.data.user.id;
          if (sameUser && candidate.id !== socket.id) candidate.emit("queue:cancelled");
          return !sameUser;
        });
        if (remaining.length === 0) waitingPlayers.delete(level);
        else if (remaining.length !== queue.length) waitingPlayers.set(level, remaining);
      }

      const queue = (waitingPlayers.get(difficulty) ?? []).filter((candidate) => candidate.connected);
      const opponentIndex = queue.findIndex(
        (candidate) => candidate.data.user.id !== socket.data.user.id,
      );
      if (opponentIndex === -1) {
        queue.push(socket);
        waitingPlayers.set(difficulty, queue);
        socket.emit("queue:waiting", { difficulty });
        return;
      }

      const [opponent] = queue.splice(opponentIndex, 1);
      if (queue.length === 0) waitingPlayers.delete(difficulty);
      else waitingPlayers.set(difficulty, queue);

      const problem = dependencies.getProblem(difficulty);
      if (!problem) {
        const error = { message: "No problem is available for this difficulty." };
        socket.emit("queue:error", error);
        opponent.emit("queue:error", error);
        return;
      }

      const room: DuelRoom = {
        id: randomUUID(),
        problem,
        players: [
          { ...socket.data.user, socketId: socket.id, connected: true },
          { ...opponent.data.user, socketId: opponent.id, connected: true },
        ],
        submitting: new Set(),
        disconnectTimers: new Map(),
        finalizing: false,
        finished: false,
      };
      rooms.set(room.id, room);
      socket.data.roomId = room.id;
      opponent.data.roomId = room.id;
      await Promise.all([socket.join(room.id), opponent.join(room.id)]);
      socket.emit("match:found", {
        roomId: room.id,
        problem,
        opponent: { id: opponent.data.user.id, username: opponent.data.user.username },
      });
      opponent.emit("match:found", {
        roomId: room.id,
        problem,
        opponent: { id: socket.data.user.id, username: socket.data.user.username },
      });
    });

    socket.on("queue:cancel", () => {
      removeSocketFromQueue(socket.id);
      socket.emit("queue:cancelled");
    });

    socket.on("duel:resume", async ({ roomId }) => {
      const room = rooms.get(roomId);
      const player = room?.players.find((candidate) => candidate.id === socket.data.user.id);
      if (!room || !player) {
        socket.emit("match:resume-error", { roomId, message: "This duel is no longer available." });
        return;
      }

      if (player.socketId !== socket.id) {
        const previousSocket = io.sockets.sockets.get(player.socketId);
        player.socketId = socket.id;
        previousSocket?.disconnect(true);
      }
      const timer = room.disconnectTimers.get(player.id);
      if (timer) clearTimeout(timer);
      room.disconnectTimers.delete(player.id);
      player.connected = true;
      socket.data.roomId = room.id;
      await socket.join(room.id);

      const opponent = room.players.find((candidate) => candidate.id !== player.id);
      if (!opponent) {
        socket.emit("match:resume-error", { roomId, message: "The opponent is no longer available." });
        return;
      }
      socket.emit("match:resumed", {
        roomId: room.id,
        problem: room.problem,
        opponent: { id: opponent.id, username: opponent.username },
      });
      if (room.outcome) socket.emit("duel:finished", room.outcome);
      else io.to(room.id).emit("duel:opponent-connection", { connected: true });
    });

    socket.on("duel:submit", async (payload) => {
      const room = socket.data.roomId ? rooms.get(socket.data.roomId) : undefined;
      const code = payload?.code;
      if (!room || room.finished) {
        emitError(socket, "This duel is no longer active.", socket.data.roomId);
        return;
      }
      if (room.finalizing) {
        emitError(socket, "The match result is being finalized.", room.id);
        return;
      }
      if (typeof code !== "string" || !code.trim() || code.length > 50000) {
        emitError(socket, "Send valid code (maximum 50,000 characters).", room.id);
        return;
      }
      if (room.submitting.has(socket.data.user.id)) {
        emitError(socket, "Your submission is already being judged.", room.id);
        return;
      }

      room.submitting.add(socket.data.user.id);
      try {
        const result = await dependencies.judge(room.problem, code);
        if (room.finished || rooms.get(room.id) !== room) return;

        if (result.verdict === "Accepted") {
          const player = playerForSocket(room, socket);
          const finalized = player && await finishRoom(room, player, "accepted");
          socket.emit("duel:submission-result", { ...result, roomId: room.id });
          if (!finalized) return;
        } else {
          socket.emit("duel:submission-result", { ...result, roomId: room.id });
        }
      } catch (error) {
        console.error("[Duel:submit] Judging failed:", error);
        emitError(socket, "Could not judge your code. Please try again.", room.id);
      } finally {
        room.submitting.delete(socket.data.user.id);
      }
    });

    socket.on("duel:leave", async (acknowledge) => {
      if (typeof acknowledge !== "function") return;
      const room = socket.data.roomId ? rooms.get(socket.data.roomId) : undefined;
      if (!room || room.finished) {
        acknowledge({ ok: true });
        return;
      }
      const winner = room.players.find((player) => player.id !== socket.data.user.id);
      const finalized = await finishRoom(room, winner, "opponent-left");
      acknowledge(finalized
        ? { ok: true }
        : { ok: false, message: "Could not save the match result. Please retry." });
    });

    socket.on("disconnect", () => markDisconnected(socket));
  });
}
