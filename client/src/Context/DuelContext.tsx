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
  "duel:submit": (payload: { code: string }) => void;
  "duel:leave": () => void;
}

interface ServerToClientEvents {
  "queue:waiting": (payload: { difficulty: DuelDifficulty }) => void;
  "queue:cancelled": () => void;
  "queue:error": (payload: { message: string }) => void;
  "match:found": (payload: MatchFound) => void;
  "duel:submission-result": (payload: DuelSubmissionResult) => void;
  "duel:finished": (payload: DuelOutcome) => void;
  "duel:error": (payload: { message: string }) => void;
}

type DuelSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

function getSocketUrl(): string {
  const apiUrl = import.meta.env.VITE_API_URL;
  return apiUrl?.replace(/\/api\/?$/, "") || "http://localhost:5000";
}

export function DuelProvider({ children }: { children: ReactNode }) {
  const { user } = useAppContext();
  const navigate = useNavigate();
  const socketRef = useRef<DuelSocket | null>(null);
  const [matchmakingStatus, setMatchmakingStatus] = useState<MatchmakingStatus>("idle");
  const [queueError, setQueueError] = useState<string | null>(null);
  const [currentDuel, setCurrentDuel] = useState<MatchFound | null>(null);
  const [submissionResult, setSubmissionResult] = useState<DuelSubmissionResult | null>(null);
  const [duelOutcome, setDuelOutcome] = useState<DuelOutcome | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    const token = localStorage.getItem("token");
    if (!user || !token) return;

    const socket = io(getSocketUrl(), {
      auth: { token },
    }) as DuelSocket;
    socketRef.current = socket;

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
    socket.on("match:found", (match) => {
      setCurrentDuel(match);
      setMatchmakingStatus("matched");
      setQueueError(null);
      setSubmissionResult(null);
      setDuelOutcome(null);
      setIsSubmitting(false);
      navigate(`/dashboard/duel/${match.roomId}`);
    });
    socket.on("duel:submission-result", (result) => {
      setSubmissionResult(result);
      setIsSubmitting(false);
    });
    socket.on("duel:finished", (outcome) => {
      setDuelOutcome(outcome);
      setIsSubmitting(false);
    });
    socket.on("duel:error", ({ message }) => {
      setIsSubmitting(false);
      setQueueError(message);
    });
    socket.on("connect_error", (error) => {
      setMatchmakingStatus("idle");
      setQueueError(error.message || "Could not connect to matchmaking.");
    });
    socket.on("disconnect", (reason) => {
      if (reason !== "io client disconnect") {
        setMatchmakingStatus("idle");
        setQueueError("Connection lost. Reconnect and try again.");
      }
    });

    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, [navigate, user]);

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

  const leaveDuel = () => {
    socketRef.current?.emit("duel:leave");
    setCurrentDuel(null);
    setSubmissionResult(null);
    setDuelOutcome(null);
    setIsSubmitting(false);
    setMatchmakingStatus("idle");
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

