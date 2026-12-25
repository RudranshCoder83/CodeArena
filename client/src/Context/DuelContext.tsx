import { useEffect, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { io, type Socket } from "socket.io-client";
import { useAppContext } from "./AuthContext";
import {
  DuelContext,
  type DuelDifficulty,
  type DuelOutcome,
  type DuelSubmissionResult,
  type MatchmakingStatus,
  type MatchFound,
} from "./DuelContextStore";

interface ClientToServerEvents {
  "queue:join": (payload: { difficulty: DuelDifficulty }) => void;
  "queue:cancel": () => void;
  "duel:resume": (payload: { roomId: string }) => void;
  "duel:submit": (payload: { code: string }) => void;
  "duel:leave": (acknowledge: (result: { ok: boolean; message?: string }) => void) => void;
}

interface ServerToClientEvents {
  "queue:waiting": (payload: { difficulty: DuelDifficulty }) => void;
  "queue:cancelled": () => void;
  "queue:error": (payload: { message: string }) => void;
  "match:found": (payload: MatchFound) => void;
  "match:resumed": (payload: MatchFound) => void;
  "match:resume-error": (payload: { roomId: string; message: string }) => void;
  "duel:opponent-connection": (payload: { connected: boolean }) => void;
  "duel:submission-result": (payload: DuelSubmissionResult & { roomId: string }) => void;
  "duel:finished": (payload: DuelOutcome) => void;
  "duel:error": (payload: { roomId?: string; message: string }) => void;
}

type DuelSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

function getSocketUrl(): string {
  const apiUrl = import.meta.env.VITE_API_URL;
  return apiUrl?.replace(/\/api\/?$/, "") || "http://localhost:5000";
}

export function DuelProvider({ children }: { children: ReactNode }) {
  const { user } = useAppContext();
  const navigate = useNavigate();
  const userId = user?._id;
  const socketRef = useRef<DuelSocket | null>(null);
  const [matchmakingStatus, setMatchmakingStatus] = useState<MatchmakingStatus>("idle");
  const [queueError, setQueueError] = useState<string | null>(null);
  const [currentDuel, setCurrentDuel] = useState<MatchFound | null>(null);
  const [submissionResult, setSubmissionResult] = useState<DuelSubmissionResult | null>(null);
  const [duelOutcome, setDuelOutcome] = useState<DuelOutcome | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [socketConnected, setSocketConnected] = useState(false);
  const [isRestoringDuel, setIsRestoringDuel] = useState(() =>
    Boolean(sessionStorage.getItem("activeDuelRoomId")),
  );
  const [opponentConnected, setOpponentConnected] = useState(true);
  const [isLeaving, setIsLeaving] = useState(false);

  useEffect(() => {
    const token = localStorage.getItem("token");
    if (!userId || !token) return;

    const socket = io(getSocketUrl(), {
      auth: { token },
    }) as DuelSocket;
    socketRef.current = socket;

    const handleMatch = (match: MatchFound) => {
      sessionStorage.setItem("activeDuelRoomId", match.roomId);
      setCurrentDuel(match);
      setMatchmakingStatus("matched");
      setQueueError(null);
      setSubmissionResult(null);
      setDuelOutcome(null);
      setIsSubmitting(false);
      setIsRestoringDuel(false);
      setOpponentConnected(true);
      navigate(`/dashboard/duel/${match.roomId}`);
    };

    socket.on("connect", () => {
      setSocketConnected(true);
      const roomId = sessionStorage.getItem("activeDuelRoomId");
      if (roomId) {
        setIsRestoringDuel(true);
        socket.emit("duel:resume", { roomId });
      }
    });
    socket.on("queue:waiting", () => {
      setMatchmakingStatus("searching");
    });
    socket.on("queue:cancelled", () => {
      setMatchmakingStatus("idle");
    });
    socket.on("queue:error", ({ message }) => {
      setMatchmakingStatus("idle");
      setQueueError(message);
    });
    socket.on("match:found", handleMatch);
    socket.on("match:resumed", handleMatch);
    socket.on("match:resume-error", ({ roomId, message }) => {
      if (sessionStorage.getItem("activeDuelRoomId") !== roomId) return;
      sessionStorage.removeItem("activeDuelRoomId");
      setCurrentDuel(null);
      setDuelOutcome(null);
      setIsRestoringDuel(false);
      setMatchmakingStatus("idle");
      setQueueError(message);
      navigate("/dashboard", { replace: true });
    });
    socket.on("duel:opponent-connection", ({ connected }) => {
      setOpponentConnected(connected);
    });
    socket.on("duel:submission-result", ({ roomId, ...result }) => {
      if (sessionStorage.getItem("activeDuelRoomId") !== roomId) return;
      setSubmissionResult(result);
      setIsSubmitting(false);
    });
    socket.on("duel:finished", (outcome) => {
      if (sessionStorage.getItem("activeDuelRoomId") !== outcome.roomId) return;
      setDuelOutcome(outcome);
      setIsSubmitting(false);
    });
    socket.on("duel:error", ({ roomId, message }) => {
      if (roomId && sessionStorage.getItem("activeDuelRoomId") !== roomId) return;
      setIsSubmitting(false);
      setQueueError(message);
      if (message === "This duel is no longer active." && roomId) {
        sessionStorage.removeItem("activeDuelRoomId");
        setCurrentDuel(null);
        setDuelOutcome(null);
        setMatchmakingStatus("idle");
        navigate("/dashboard", { replace: true });
      }
    });
    socket.on("connect_error", (error) => {
      setSocketConnected(false);
      if (!sessionStorage.getItem("activeDuelRoomId")) {
        setMatchmakingStatus("idle");
        setQueueError(error.message || "Could not connect to matchmaking.");
      }
    });
    socket.on("disconnect", (reason) => {
      setSocketConnected(false);
      if (reason !== "io client disconnect") {
        if (sessionStorage.getItem("activeDuelRoomId")) {
          setIsRestoringDuel(true);
          setQueueError("Connection lost. Reconnecting to the duel...");
        } else {
          setMatchmakingStatus("idle");
          setQueueError("Connection lost. Reconnect and try again.");
        }
      }
    });

    return () => {
      socket.disconnect();
      socketRef.current = null;
      setSocketConnected(false);
    };
  }, [navigate, userId]);

  const startMatchmaking = (difficulty: DuelDifficulty) => {
    const socket = socketRef.current;
    if (!socket) {
      setQueueError("Matchmaking is not connected. Please try again.");
      return;
    }

    setQueueError(null);
    setCurrentDuel(null);
    setSubmissionResult(null);
    setDuelOutcome(null);
    setOpponentConnected(true);
    setMatchmakingStatus("searching");
    socket.emit("queue:join", { difficulty });
  };

  const cancelMatchmaking = () => {
    socketRef.current?.emit("queue:cancel");
    setMatchmakingStatus("idle");
    setQueueError(null);
  };

  const submitCode = (code: string) => {
    const socket = socketRef.current;
    if (!socket?.connected || !currentDuel || isSubmitting || duelOutcome) return;
    setSubmissionResult(null);
    setQueueError(null);
    setIsSubmitting(true);
    socket.emit("duel:submit", { code });
  };

  const leaveDuel = (): Promise<boolean> => {
    const socket = socketRef.current;
    if (!socket?.connected || !currentDuel) {
      setQueueError("The connection is unavailable. The duel has not been ended.");
      return Promise.resolve(false);
    }

    setIsLeaving(true);
    return new Promise((resolve) => {
      let settled = false;
      const timeout = setTimeout(() => {
        settled = true;
        setIsLeaving(false);
        setQueueError("The server did not confirm the match result. Please retry.");
        resolve(false);
      }, 10_000);

      socket.emit("duel:leave", (result) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        setIsLeaving(false);
        if (!result.ok) {
          setQueueError(result.message ?? "Could not save the match result. Please retry.");
          resolve(false);
          return;
        }
        sessionStorage.removeItem("activeDuelRoomId");
        sessionStorage.removeItem(`duel-code:${currentDuel.roomId}`);
        setCurrentDuel(null);
        setSubmissionResult(null);
        setDuelOutcome(null);
        setIsSubmitting(false);
        setMatchmakingStatus("idle");
        resolve(true);
      });
    });
  };

  return (
    <DuelContext.Provider
      value={{
        matchmakingStatus,
        queueError,
        currentDuel,
        submissionResult,
        duelOutcome,
        isSubmitting,
        socketConnected,
        isRestoringDuel,
        opponentConnected,
        isLeaving,
        startMatchmaking,
        cancelMatchmaking,
        submitCode,
        leaveDuel,
      }}
    >
      {children}
    </DuelContext.Provider>
  );
}

