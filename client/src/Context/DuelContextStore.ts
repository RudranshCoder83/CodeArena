import { createContext } from "react";

export type DuelDifficulty = "easy" | "medium" | "hard";

export interface DuelProblem {
  id: number;
  title: string;
  slug: string;
  difficulty: DuelDifficulty;
  description: string;
  examples: { input: string; output: string; explanation?: string }[];
  constraints: string[];
  starterCode: string;
  timeLimitMs: number;
}

export interface MatchFound {
  roomId: string;
  problem: DuelProblem;
  opponent: { id: string; username: string };
}

export interface DuelSubmissionResult {
  verdict: string;
  passed: number;
  total: number;
  message?: string;
}

export interface DuelOutcome {
  roomId: string;
  winnerId: string | null;
  winnerUsername: string | null;
  reason: "accepted" | "opponent-left" | "draw";
}

export type MatchmakingStatus = "idle" | "searching" | "matched";

export interface DuelContextValue {
  matchmakingStatus: MatchmakingStatus;
  queueError: string | null;
  currentDuel: MatchFound | null;
  submissionResult: DuelSubmissionResult | null;
  duelOutcome: DuelOutcome | null;
  isSubmitting: boolean;
  socketConnected: boolean;
  isRestoringDuel: boolean;
  opponentConnected: boolean;
  isLeaving: boolean;
  startMatchmaking: (difficulty: DuelDifficulty) => void;
  cancelMatchmaking: () => void;
  submitCode: (code: string) => void;
  leaveDuel: () => Promise<boolean>;
}

export const DuelContext = createContext<DuelContextValue | null>(null);
