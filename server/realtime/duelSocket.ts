import { randomUUID } from "node:crypto";
import jwt from "jsonwebtoken";
import type { Server, Socket } from "socket.io";
import { Types } from "mongoose";
import { Match } from "../models/Match.js";
import { User } from "../models/User.js";
import { judge } from "../utils/judgeCode.js";
import { getRandomProblem, type Problem } from "../utils/problem.js";

// ============================================================
// 1. SIMPLE TYPES
// ============================================================

type Difficulty = Problem["difficulty"];
type FinishReason = "accepted" | "opponent-left" | "draw";

interface Player {
  id: string;
  username: string;
  socketId: string;
  connected: boolean;
}

interface DuelOutcome {
  roomId: string;
  winnerId: string | null;
  winnerUsername: string | null;
  reason: FinishReason;
}

interface Room {
  id: string;
  problem: Problem;
  players: Player[];
  submitting: Set<string>;
  disconnectTimers: Map<string, ReturnType<typeof setTimeout>>;
  finalizing: boolean;
  finished: boolean;
  outcome?: DuelOutcome;
}

// Settings
const RECONNECT_GRACE_MS = 20_000; // Disconnect hone par 20 second wait
const FINISHED_ROOM_TTL_MS = 5 * 60_000; // Match ke 5 min baad memory se room delete

// ============================================================
// 2. HELPER: TOKEN SE USER ID NIKALNA
// ============================================================

function getUserIdFromToken(token: unknown): string | null {
  const secret = process.env.JWT_SECRET;
  if (typeof token !== "string" || !secret) return null;

  try {
    const decoded = jwt.verify(token, secret) as { id?: string };
    return typeof decoded.id === "string" ? decoded.id : null;
  } catch {
    return null;
  }
}

// ============================================================
// 3. MAIN DUEL SERVER
// ============================================================

export function setupDuelSocket(io: Server): void {
  const waitingPlayers = new Map<Difficulty, Socket[]>();
  const rooms = new Map<string, Room>();

  const getRoom = (socket: Socket): Room | undefined =>
    socket.data.roomId ? rooms.get(socket.data.roomId) : undefined;

  const emitError = (socket: Socket, message: string, roomId?: string) => {
    socket.emit("duel:error", { message, roomId });
  };

  // Player ko saari queues se hatana
  const removeFromQueue = (shouldRemove: (s: Socket) => boolean): Socket[] => {
    const removed: Socket[] = [];
    for (const [difficulty, queue] of waitingPlayers) {
      removed.push(...queue.filter(shouldRemove));
      const remaining = queue.filter((s) => !shouldRemove(s));
      if (remaining.length === 0) waitingPlayers.delete(difficulty);
      else waitingPlayers.set(difficulty, remaining);
    }
    return removed;
  };

  // --- Disconnect Timer helpers ---
  const stopDisconnectTimer = (room: Room, playerId: string) => {
    const timer = room.disconnectTimers.get(playerId);
    if (timer) clearTimeout(timer);
    room.disconnectTimers.delete(playerId);
  };

  const startDisconnectTimer = (room: Room, player: Player) => {
    const timer = setTimeout(() => {
      room.disconnectTimers.delete(player.id);
      if (room.finished || player.connected || rooms.get(room.id) !== room) return;

      // Agar code abhi check ho raha hai, toh aur wait karo
      if (room.finalizing || room.submitting.has(player.id)) {
        startDisconnectTimer(room, player);
        return;
      }

      const bothOffline = room.players.every((p) => !p.connected);
      if (bothOffline) {
        void finishRoom(room, undefined, "draw");
      } else {
        const winner = room.players.find((p) => p.id !== player.id);
        void finishRoom(room, winner, "opponent-left");
      }
    }, RECONNECT_GRACE_MS);

    timer.unref?.();
    room.disconnectTimers.set(player.id, timer);
  };

  // --- Match khatam karke DB mein save karna ---
  const finishRoom = async (
    room: Room,
    winner: Player | undefined,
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

    let status: "completed" | "forfeit" | "draw" = "forfeit";
    if (reason === "accepted") status = "completed";
    if (reason === "draw") status = "draw";

    try {
      await Match.create({
        player1: new Types.ObjectId(room.players[0].id),
        player2: new Types.ObjectId(room.players[1].id),
        winner: outcome.winnerId ? new Types.ObjectId(outcome.winnerId) : null,
        problemSlug: room.problem.slug,
        status,
      });
    } catch (error) {
      room.finalizing = false;
      console.error("[Duel:finish] Match save nahi hua:", error);

      for (const player of room.players) {
        const playerSocket = io.sockets.sockets.get(player.socketId);
        if (playerSocket?.connected) {
          emitError(playerSocket, "Could not save the match result. Please retry.", room.id);
        }
      }

      if (reason !== "accepted") {
        const offline = room.players.find((p) => !p.connected);
        if (offline) startDisconnectTimer(room, offline);
      }
      return false;
    }

    room.finished = true;
    room.finalizing = false;
    room.outcome = outcome;

    for (const timer of room.disconnectTimers.values()) clearTimeout(timer);
    room.disconnectTimers.clear();

    io.to(room.id).emit("duel:finished", outcome);

    setTimeout(() => rooms.delete(room.id), FINISHED_ROOM_TTL_MS).unref?.();
    return true;
  };

  // ============================================================
  // 4. LOGIN CHECK (Connection se pehle chalta hai)
  // ============================================================

  io.use(async (socket, next) => {
    const userId = getUserIdFromToken(socket.handshake.auth?.token);
    if (!userId) return next(new Error("Unauthorized"));

    try {
      const user = await User.findById(userId).select("username");
      if (!user) return next(new Error("Unauthorized"));

      socket.data.user = { id: user._id.toString(), username: user.username };
      next();
    } catch (error) {
      console.error("[Duel:auth] User lookup failed:", error);
      next(new Error("Authentication service unavailable"));
    }
  });

  // ============================================================
  // 5. SOCKET EVENTS
  // ============================================================

  io.on("connection", (socket) => {
    // --- A. Match dhundhna (queue:join) ---
    socket.on("queue:join", async (payload: { difficulty: string }) => {
      const userId = socket.data.user.id;
      const difficulty = (["easy", "medium", "hard"] as const).find(
        (v) => v === payload?.difficulty,
      );

      if (!difficulty) {
        socket.emit("queue:error", { message: "Choose a valid difficulty." });
        return;
      }

      const alreadyPlaying = [...rooms.values()].some(
        (room) => !room.finished && room.players.some((p) => p.id === userId),
      );
      if (alreadyPlaying) {
        socket.emit("queue:error", { message: "You are already in a duel." });
        return;
      }

      // Ek user ek hi tab se queue mein wait kare
      removeFromQueue((s) => s.id === socket.id);
      removeFromQueue((s) => s.data.user.id === userId).forEach((oldSocket) =>
        oldSocket.emit("queue:cancelled"),
      );

      const queue = (waitingPlayers.get(difficulty) ?? []).filter((s) => s.connected);
      const opponent = queue.shift();

      if (!opponent) {
        waitingPlayers.set(difficulty, [socket]);
        socket.emit("queue:waiting", { difficulty });
        return;
      }

      if (queue.length === 0) waitingPlayers.delete(difficulty);
      else waitingPlayers.set(difficulty, queue);

      const problem = getRandomProblem(difficulty);
      if (!problem) {
        const error = { message: "No problem is available for this difficulty." };
        socket.emit("queue:error", error);
        opponent.emit("queue:error", error);
        return;
      }

      const room: Room = {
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

    // --- B. Search cancel karna (queue:cancel) ---
    socket.on("queue:cancel", () => {
      removeFromQueue((s) => s.id === socket.id);
      socket.emit("queue:cancelled");
    });

    // --- C. Refresh/reconnect ke baad wapas aana (duel:resume) ---
    socket.on("duel:resume", async ({ roomId }: { roomId: string }) => {
      const room = rooms.get(roomId);
      const player = room?.players.find((p) => p.id === socket.data.user.id);
      if (!room || !player) {
        socket.emit("match:resume-error", {
          roomId,
          message: "This duel is no longer available.",
        });
        return;
      }

      if (player.socketId !== socket.id) {
        const oldSocket = io.sockets.sockets.get(player.socketId);
        player.socketId = socket.id;
        oldSocket?.disconnect(true);
      }

      stopDisconnectTimer(room, player.id);
      player.connected = true;
      socket.data.roomId = room.id;
      await socket.join(room.id);

      const opponent = room.players.find((p) => p.id !== player.id);
      if (!opponent) {
        socket.emit("match:resume-error", {
          roomId,
          message: "The opponent is no longer available.",
        });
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

    // --- D. Code submit karke check karna (duel:submit) ---
    socket.on("duel:submit", async (payload: { code: string }) => {
      const userId = socket.data.user.id;
      const room = getRoom(socket);
      const code = payload?.code;

      if (!room || room.finished) {
        emitError(socket, "This duel is no longer active.", socket.data.roomId);
        return;
      }
      if (room.finalizing) {
        emitError(socket, "The match result is being finalized.", room.id);
        return;
      }
      if (typeof code !== "string" || !code.trim() || code.length > 50_000) {
        emitError(socket, "Send valid code (maximum 50,000 characters).", room.id);
        return;
      }
      if (room.submitting.has(userId)) {
        emitError(socket, "Your submission is already being judged.", room.id);
        return;
      }

      room.submitting.add(userId);
      try {
        const result = await judge(room.problem, code);
        if (room.finished || rooms.get(room.id) !== room) return;

        if (result.verdict === "Accepted") {
          const player = room.players.find((p) => p.id === userId);
          if (player) await finishRoom(room, player, "accepted");
        }
        socket.emit("duel:submission-result", { ...result, roomId: room.id });
      } catch (error) {
        console.error("[Duel:submit] Judging failed:", error);
        emitError(socket, "Could not judge your code. Please try again.", room.id);
      } finally {
        room.submitting.delete(userId);
      }
    });

    // --- E. Give up karna (duel:leave) ---
    socket.on("duel:leave", async (acknowledge?: (res: { ok: boolean; message?: string }) => void) => {
      if (typeof acknowledge !== "function") return;

      const room = getRoom(socket);
      if (!room || room.finished) {
        acknowledge({ ok: true });
        return;
      }

      const winner = room.players.find((p) => p.id !== socket.data.user.id);
      const saved = await finishRoom(room, winner, "opponent-left");
      acknowledge(
        saved ? { ok: true } : { ok: false, message: "Could not save the match result. Please retry." },
      );
    });

    // --- F. Disconnect hone par (20s timer + debug log) ---
    socket.on("disconnect", (reason) => {
      console.log("[Duel:disconnect]", socket.data.user?.username, "| reason:", reason);
      removeFromQueue((s) => s.id === socket.id);

      const room = getRoom(socket);
      if (!room || room.finished) return;

      const player = room.players.find((p) => p.id === socket.data.user.id);
      if (!player || player.socketId !== socket.id) return;

      player.connected = false;
      stopDisconnectTimer(room, player.id);
      io.to(room.id).emit("duel:opponent-connection", { connected: false });
      startDisconnectTimer(room, player);
    });
  });
}