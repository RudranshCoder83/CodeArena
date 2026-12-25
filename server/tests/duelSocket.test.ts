import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { after, before, test } from "node:test";
import jwt from "jsonwebtoken";
import { Server } from "socket.io";
import { io, type Socket } from "socket.io-client";
import {
  setupDuelSocket,
  type DuelClientToServerEvents,
  type DuelServerToClientEvents,
  type DuelSocketData,
  type DuelSocketDependencies,
} from "../realtime/duelSocket.js";
import type { Problem } from "../utils/problem.js";

const secret = "duel-flow-test-secret";
const problem: Problem = {
  id: 1,
  title: "Test Problem",
  slug: "test-problem",
  difficulty: "easy",
  description: "Test problem for the matchmaking suite.",
  examples: [{ input: "1", output: "1" }],
  constraints: [],
  starterCode: "int main() {}",
  timeLimitMs: 1000,
};

let server: Server<
  DuelClientToServerEvents,
  DuelServerToClientEvents,
  Record<string, never>,
  DuelSocketData
>;
let httpServer: ReturnType<typeof createServer>;
let serverUrl: string;
let savedMatches: Array<{
  player1Id: string;
  player2Id: string;
  winnerId: string | null;
  problemSlug: string;
  status: "completed" | "forfeit" | "draw";
}>;
let clients: Socket[] = [];
let failNextSave = false;
let slowJudgeStarted: (() => void) | undefined;

function createDependencies(): DuelSocketDependencies {
  return {
    findUser: async (id) => ({ id, username: id }),
    getProblem: () => problem,
    judge: async (_problem, code) => {
      if (code === "slow-accepted") {
        slowJudgeStarted?.();
        await new Promise((resolve) => setTimeout(resolve, 300));
        return { verdict: "Accepted", passed: 2, total: 2 };
      }
      if (code === "accepted") return { verdict: "Accepted", passed: 2, total: 2 };
      return { verdict: "Wrong Answer", passed: 1, total: 2 };
    },
    saveMatch: async (match) => {
      if (failNextSave) {
        failNextSave = false;
        throw new Error("Simulated database write failure");
      }
      savedMatches.push(match);
    },
    reconnectGraceMs: 200,
    finishedRoomTtlMs: 1_000,
  };
}

async function connectClient(userId: string): Promise<Socket> {
  const socket = io(serverUrl, {
    auth: { token: jwt.sign({ id: userId }, secret) },
    reconnection: false,
  });
  clients.push(socket);
  await new Promise<void>((resolve, reject) => {
    socket.once("connect", resolve);
    socket.once("connect_error", reject);
  });
  return socket;
}

function nextEvent<T>(socket: Socket, event: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, listener);
      reject(new Error(`Timed out waiting for ${event}`));
    }, 2_000);
    const listener = (payload: T) => {
      clearTimeout(timer);
      resolve(payload);
    };
    socket.once(event, listener);
  });
}

async function createDuel(firstId: string, secondId: string) {
  const first = await connectClient(firstId);
  const firstWaiting = nextEvent(first, "queue:waiting");
  first.emit("queue:join", { difficulty: "easy" });
  await firstWaiting;

  const second = await connectClient(secondId);
  const firstMatch = nextEvent<{ roomId: string; problem: Problem; opponent: { id: string } }>(first, "match:found");
  const secondMatch = nextEvent<{ roomId: string; problem: Problem; opponent: { id: string } }>(second, "match:found");
  second.emit("queue:join", { difficulty: "easy" });
  return { first, second, firstMatch: await firstMatch, secondMatch: await secondMatch };
}

before(async () => {
  process.env.JWT_SECRET = secret;
  httpServer = createServer();
  server = new Server<
    DuelClientToServerEvents,
    DuelServerToClientEvents,
    Record<string, never>,
    DuelSocketData
  >(httpServer);
  setupDuelSocket(server, createDependencies());
  httpServer.listen(0, "127.0.0.1");
  await once(httpServer, "listening");
  const address = httpServer.address();
  assert(address && typeof address !== "string");
  serverUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  for (const client of clients) client.disconnect();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await new Promise<void>((resolve) => httpServer.close(() => resolve()));
});

test("both players get the same problem; only an accepted submission ends the match", async () => {
  savedMatches = [];
  failNextSave = false;
  clients = [];
  const { first, second, firstMatch, secondMatch } = await createDuel("player-one", "player-two");
  assert.equal(firstMatch.roomId, secondMatch.roomId);
  assert.deepEqual(firstMatch.problem, secondMatch.problem);

  const rejected = nextEvent<{ verdict: string; roomId: string }>(first, "duel:submission-result");
  first.emit("duel:submit", { code: "wrong" });
  assert.equal((await rejected).verdict, "Wrong Answer");
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(savedMatches.length, 0);

  const firstFinished = nextEvent<{ roomId: string; winnerId: string }>(first, "duel:finished");
  const secondFinished = nextEvent<{ roomId: string; winnerId: string }>(second, "duel:finished");
  const accepted = nextEvent<{ verdict: string; roomId: string }>(second, "duel:submission-result");
  second.emit("duel:submit", { code: "accepted" });
  assert.equal((await accepted).verdict, "Accepted");
  const [firstOutcome, secondOutcome] = await Promise.all([firstFinished, secondFinished]);
  assert.equal(firstOutcome.winnerId, "player-two");
  assert.equal(secondOutcome.winnerId, "player-two");
  assert.equal(savedMatches.length, 1);
  assert.equal(savedMatches[0].status, "completed");
  assert.equal(savedMatches[0].winnerId, "player-two");
});

test("a reconnect resumes the same room instead of awarding a false forfeit", async () => {
  savedMatches = [];
  failNextSave = false;
  clients = [];
  const { first, second, firstMatch } = await createDuel("reconnect-one", "reconnect-two");
  first.disconnect();
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(savedMatches.length, 0);

  const reconnected = await connectClient("reconnect-one");
  const resumed = nextEvent<{ roomId: string; problem: Problem }>(reconnected, "match:resumed");
  reconnected.emit("duel:resume", { roomId: firstMatch.roomId });
  assert.equal((await resumed).roomId, firstMatch.roomId);
  assert.equal(savedMatches.length, 0);

  const winnerResult = nextEvent<{ winnerId: string }>(second, "duel:finished");
  reconnected.emit("duel:submit", { code: "accepted" });
  assert.equal((await winnerResult).winnerId, "reconnect-one");
  assert.equal(savedMatches.length, 1);
  assert.equal(savedMatches[0].status, "completed");
});

test("a disconnected player is not forfeited while their submission is being judged", async () => {
  savedMatches = [];
  failNextSave = false;
  clients = [];
  let startJudge!: () => void;
  const judging = new Promise<void>((resolve) => {
    startJudge = resolve;
  });
  slowJudgeStarted = startJudge;
  const { first, second } = await createDuel("slow-player", "waiting-player");
  const outcome = nextEvent<{ winnerId: string; reason: string }>(second, "duel:finished");
  first.emit("duel:submit", { code: "slow-accepted" });
  await judging;
  first.disconnect();

  assert.equal((await outcome).winnerId, "slow-player");
  assert.equal(savedMatches.length, 1);
  assert.equal(savedMatches[0].status, "completed");
  slowJudgeStarted = undefined;
});

test("simultaneous accepted submissions persist and declare exactly one winner", async () => {
  savedMatches = [];
  failNextSave = false;
  clients = [];
  const { first, second } = await createDuel("racer-one", "racer-two");
  const firstOutcome = nextEvent<{ winnerId: string }>(first, "duel:finished");
  const secondOutcome = nextEvent<{ winnerId: string }>(second, "duel:finished");
  first.emit("duel:submit", { code: "accepted" });
  second.emit("duel:submit", { code: "accepted" });

  const [firstResult, secondResult] = await Promise.all([firstOutcome, secondOutcome]);
  assert.equal(firstResult.winnerId, secondResult.winnerId);
  assert.ok(["racer-one", "racer-two"].includes(firstResult.winnerId));
  assert.equal(savedMatches.length, 1);
  assert.equal(savedMatches[0].winnerId, firstResult.winnerId);
});

test("a failed result write does not declare a winner and can be retried", async () => {
  savedMatches = [];
  failNextSave = true;
  clients = [];
  const { first, second } = await createDuel("db-failure-one", "db-failure-two");
  const writeError = nextEvent<{ message: string }>(first, "duel:error");
  const originalConsoleError = console.error;
  console.error = () => undefined;
  first.emit("duel:submit", { code: "accepted" });
  try {
    assert.match((await writeError).message, /Could not save the match result/);
  } finally {
    console.error = originalConsoleError;
  }
  assert.equal(savedMatches.length, 0);

  const winner = nextEvent<{ winnerId: string }>(second, "duel:finished");
  first.emit("duel:submit", { code: "accepted" });
  assert.equal((await winner).winnerId, "db-failure-one");
  assert.equal(savedMatches.length, 1);
});

test("if both players disconnect, the persisted outcome is a draw", async () => {
  savedMatches = [];
  failNextSave = false;
  clients = [];
  const { first, second } = await createDuel("disconnect-one", "disconnect-two");
  first.disconnect();
  second.disconnect();

  await new Promise((resolve) => setTimeout(resolve, 260));
  assert.equal(savedMatches.length, 1);
  assert.equal(savedMatches[0].winnerId, null);
  assert.equal(savedMatches[0].status, "draw");
});

test("an explicit leave records a forfeit with the opponent as winner", async () => {
  savedMatches = [];
  failNextSave = false;
  clients = [];
  const { first, second } = await createDuel("leaver", "opponent");
  const outcome = nextEvent<{ winnerId: string; reason: string }>(second, "duel:finished");
  const leave = new Promise<{ ok: boolean }>((resolve) => {
    first.emit("duel:leave", resolve);
  });

  assert.deepEqual(await leave, { ok: true });
  assert.equal((await outcome).winnerId, "opponent");
  assert.equal(savedMatches.length, 1);
  assert.equal(savedMatches[0].status, "forfeit");
});
