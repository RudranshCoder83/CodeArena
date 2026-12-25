import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import Editor from "@monaco-editor/react";
import { useAppContext } from "../Context/AuthContext";
import { useDuel } from "../Context/useDuel";

export default function DuelPage() {
  const { roomId } = useParams();
  const navigate = useNavigate();
  const { user } = useAppContext();
  const {
    currentDuel,
    submissionResult,
    duelOutcome,
    isSubmitting,
    isRestoringDuel,
    isLeaving,
    opponentConnected,
    queueError,
    submitCode,
    leaveDuel,
  } = useDuel();
  const [draft, setDraft] = useState<{ roomId: string; code: string } | null>(null);
  const duel = currentDuel?.roomId === roomId ? currentDuel : null;
  const problem = duel?.problem;
  const code = duel
    ? draft?.roomId === duel.roomId
      ? draft.code
      : sessionStorage.getItem(`duel-code:${duel.roomId}`) ?? duel.problem.starterCode
    : "";

  const handleLeave = async () => {
    if (await leaveDuel()) navigate("/dashboard");
  };

  if (!duel || !problem) {
    return (
      <div className="grid min-h-[calc(100vh-60px)] place-items-center p-6">
        <div className="max-w-md border border-[#1a2740] bg-[#080b11] p-8 text-center">
          <p className="mb-2 font-['JetBrains_Mono',monospace] text-[9px] font-semibold tracking-[0.2em] text-[#5f8bdb]">
            [ DUEL SESSION ]
          </p>
          {isRestoringDuel ? (
            <>
              <h1 className="mb-3 text-2xl font-bold">Reconnecting to duel...</h1>
              <p className="text-[12px] leading-5 text-[#8f9bb0]">
                Restoring your match and checking its current status.
              </p>
            </>
          ) : (
            <>
              <h1 className="mb-3 text-2xl font-bold">Duel unavailable</h1>
              <p className="mb-6 text-[12px] leading-5 text-[#8f9bb0]">
                {queueError ?? "This duel is no longer active."}
              </p>
              <Link
                to="/dashboard"
                className="inline-flex bg-[#d4ff24] px-5 py-3 font-['JetBrains_Mono',monospace] text-[10px] font-bold tracking-[0.08em] text-[#080b07]"
              >
                BACK TO DASHBOARD
              </Link>
            </>
          )}
        </div>
      </div>
    );
  }

  const youWon = duelOutcome?.winnerId === user?._id;

  return (
    <div className="min-h-full p-4 sm:p-6 lg:p-8">
      <div className="mx-auto flex max-w-[1600px] flex-col gap-4">
        <header className="flex flex-col gap-4 border border-[#1a2740] bg-[linear-gradient(135deg,rgba(14,20,31,0.96),rgba(5,7,11,0.96))] p-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="mb-1 font-['JetBrains_Mono',monospace] text-[9px] font-semibold tracking-[0.2em] text-[#5f8bdb]">
              [ LIVE DUEL ]
            </p>
            <h1 className="text-[clamp(22px,3vw,32px)] font-bold tracking-[-0.04em]">
              {problem.title}
            </h1>
          </div>
          <div className="flex items-center gap-3">
            <div className="border-r border-[#202a39] pr-3 text-right">
              <p className="font-['JetBrains_Mono',monospace] text-[8px] tracking-[0.12em] text-[#66728a]">YOU</p>
              <p className="text-[11px] font-semibold">@{user?.username}</p>
            </div>
            <span className="font-['JetBrains_Mono',monospace] text-[9px] font-bold text-[#5277ba]">VS</span>
            <div className="border-l border-[#202a39] pl-3">
              <p className="font-['JetBrains_Mono',monospace] text-[8px] tracking-[0.12em] text-[#66728a]">OPPONENT</p>
              <p className="text-[11px] font-semibold">@{duel.opponent.username}</p>
            </div>
            <span className="ml-1 flex items-center gap-1.5 font-['JetBrains_Mono',monospace] text-[8px] font-bold tracking-[0.1em] text-[#d4ff24]">
              <span className="h-1.5 w-1.5 rounded-full bg-[#d4ff24] shadow-[0_0_8px_#d4ff24]" />
              LIVE
            </span>
          </div>
        </header>

        {duelOutcome && (
          <div className={`border p-4 font-['JetBrains_Mono',monospace] ${youWon ? "border-[rgba(212,255,36,0.4)] bg-[rgba(212,255,36,0.06)] text-[#d4ff24]" : "border-[rgba(255,79,79,0.4)] bg-[rgba(255,79,79,0.06)] text-[#ff6b6b]"}`}>
            <p className="text-[12px] font-bold tracking-[0.1em]">
              {duelOutcome.reason === "draw"
                ? "DRAW — BOTH PLAYERS DISCONNECTED"
                : youWon
                ? "VICTORY — YOU SOLVED IT FIRST"
                : duelOutcome.winnerUsername
                  ? `DEFEAT — @${duelOutcome.winnerUsername} SOLVED IT FIRST`
                  : "DUEL ENDED"}
            </p>
            {duelOutcome.reason === "opponent-left" && (
              <p className="mt-1 text-[9px] text-[#8f9bb0]">The other player left or could not reconnect.</p>
            )}
            {!opponentConnected && !duelOutcome && (
              <div className="border border-[rgba(255,187,85,0.35)] bg-[rgba(255,187,85,0.05)] p-3 font-['JetBrains_Mono',monospace] text-[9px] text-[#ffbb55]">
                Opponent connection lost. Waiting for them to reconnect before declaring a forfeit...
              </div>
            )}
          </div>
        )}

        <div className="grid min-w-0 grid-cols-1 gap-4 xl:grid-cols-[minmax(300px,0.8fr)_minmax(0,1.4fr)]">
          <section className="flex min-w-0 flex-col gap-4">
            <article className="border border-[#1a2740] bg-[linear-gradient(135deg,rgba(14,20,31,0.96),rgba(5,7,11,0.96))] p-5">
              <div className="mb-4 flex items-center justify-between border-b border-[#17202d] pb-3">
                <h2 className="font-['JetBrains_Mono',monospace] text-[10px] font-bold tracking-[0.13em] text-[#dce4f2]">
                  PROBLEM
                </h2>
                <span className="border border-[#253149] px-2 py-1 font-['JetBrains_Mono',monospace] text-[8px] uppercase text-[#aab1c0]">
                  {problem.difficulty}
                </span>
              </div>
              <p className="whitespace-pre-line text-[12px] leading-6 text-[#aab1c0]">
                {problem.description}
              </p>
            </article>

            {problem.examples.map((example, index) => (
              <article
                key={`${problem.id}-example-${index}`}
                className="border border-[#1a2740] bg-[#080b11] p-5"
              >
                <h3 className="mb-3 font-['JetBrains_Mono',monospace] text-[9px] font-bold tracking-[0.12em] text-[#8f9bb0]">
                  EXAMPLE {index + 1}
                </h3>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <p className="mb-1 font-['JetBrains_Mono',monospace] text-[8px] text-[#5277ba]">INPUT</p>
                    <pre className="overflow-x-auto whitespace-pre-wrap border border-[#151d29] bg-[#05070b] p-3 font-['JetBrains_Mono',monospace] text-[10px] leading-5 text-[#aab1c0]">
                      {example.input}
                    </pre>
                  </div>
                  <div>
                    <p className="mb-1 font-['JetBrains_Mono',monospace] text-[8px] text-[#5277ba]">OUTPUT</p>
                    <pre className="overflow-x-auto whitespace-pre-wrap border border-[#151d29] bg-[#05070b] p-3 font-['JetBrains_Mono',monospace] text-[10px] leading-5 text-[#d4ff24]">
                      {example.output}
                    </pre>
                  </div>
                </div>
                {example.explanation && (
                  <p className="mt-3 text-[10px] leading-5 text-[#718096]">{example.explanation}</p>
                )}
              </article>
            ))}

            <article className="border border-[#1a2740] bg-[#080b11] p-5">
              <h3 className="mb-3 font-['JetBrains_Mono',monospace] text-[9px] font-bold tracking-[0.12em] text-[#8f9bb0]">
                CONSTRAINTS
              </h3>
              <ul className="flex flex-col gap-2">
                {problem.constraints.map((constraint) => (
                  <li key={constraint} className="flex gap-2 text-[10px] leading-5 text-[#aab1c0]">
                    <span className="text-[#d4ff24]">›</span>
                    <span>{constraint}</span>
                  </li>
                ))}
              </ul>
            </article>
          </section>

          <section className="flex min-w-0 flex-col border border-[#1a2740] bg-[#080b11]">
            <div className="flex min-h-[46px] items-center justify-between border-b border-[#1d2636] bg-[#0d1119] px-4">
              <span className="border-t border-[#2c73ff] px-2 py-3 font-['JetBrains_Mono',monospace] text-[9px] text-[#c7cfdd]">
                solution.cpp
              </span>
              <span className="font-['JetBrains_Mono',monospace] text-[8px] font-semibold tracking-[0.1em] text-[#66728a]">
                C++
              </span>
            </div>
            <div className="h-[460px] sm:h-[620px]">
              <Editor
                height="100%"
                language="cpp"
                theme="code-arena-dark"
                value={code}
                onChange={(value) => {
                  if (!duel) return;
                  const nextCode = value ?? "";
                  sessionStorage.setItem(`duel-code:${duel.roomId}`, nextCode);
                  setDraft({ roomId: duel.roomId, code: nextCode });
                }}
                beforeMount={(monaco) => {
                  monaco.editor.defineTheme("code-arena-dark", {
                    base: "vs-dark",
                    inherit: true,
                    rules: [
                      { token: "comment", foreground: "66728A", fontStyle: "italic" },
                      { token: "keyword", foreground: "55A3FF" },
                      { token: "string", foreground: "A5D96B" },
                      { token: "number", foreground: "FFAE6A" },
                      { token: "type.identifier", foreground: "C793FF" },
                    ],
                    colors: {
                      "editor.background": "#080B11",
                      "editor.foreground": "#A6B0C2",
                      "editorLineNumber.foreground": "#374258",
                      "editorLineNumber.activeForeground": "#D4FF24",
                      "editorCursor.foreground": "#D4FF24",
                      "editor.selectionBackground": "#1B3154",
                      "editor.lineHighlightBackground": "#0D1420",
                      "editorGutter.background": "#080B11",
                      "editorIndentGuide.background1": "#17202D",
                    },
                  });
                }}
                options={{
                  ariaLabel: "C++ code editor",
                  automaticLayout: true,
                  fontFamily: "'JetBrains Mono', monospace",
                  fontSize: 13,
                  lineHeight: 22,
                  minimap: { enabled: false },
                  padding: { top: 16, bottom: 16 },
                  scrollBeyondLastLine: false,
                  tabSize: 4,
                  wordWrap: "on",
                }}
              />
            </div>

            <div className="flex flex-col gap-3 border-t border-[#17202d] bg-[#0b0f16] p-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="font-['JetBrains_Mono',monospace] text-[8px] text-[#66728a]">
                  First accepted submission wins.
                </p>
                {queueError && <p role="alert" className="mt-1 text-[9px] text-[#ff6b6b]">{queueError}</p>}
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={handleLeave}
                  disabled={isLeaving}
                  className="border border-[#253149] px-3 py-2 font-['JetBrains_Mono',monospace] text-[9px] font-semibold tracking-[0.08em] text-[#8f9bb0] transition-colors hover:border-[#ff4f4f] hover:text-[#ff6b6b] disabled:cursor-wait disabled:opacity-50"
                >
                  {isLeaving ? "SAVING..." : "LEAVE"}
                </button>
                <button
                  type="button"
                  onClick={() => submitCode(code)}
                  disabled={isSubmitting || Boolean(duelOutcome) || !code.trim()}
                  className="flex items-center justify-center gap-2 border border-[#d4ff24] bg-[#d4ff24] px-4 py-2 font-['JetBrains_Mono',monospace] text-[9px] font-bold tracking-[0.08em] text-[#080b07] shadow-[3px_3px_0_rgba(21,88,201,0.55)] transition-all hover:-translate-y-px hover:shadow-[5px_5px_0_rgba(21,88,201,0.65)] disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:translate-y-0"
                >
                  {isSubmitting ? "JUDGING..." : "SUBMIT CODE"}
                </button>
              </div>
            </div>

            <div aria-live="polite" className="border-t border-[#17202d] p-4">
              {submissionResult ? (
                <div className={`flex flex-col gap-3 border-l-2 bg-[#0b0f16] p-4 sm:flex-row sm:items-center sm:justify-between ${
                  submissionResult.verdict === "Accepted"
                    ? "border-[#d4ff24] text-[#d4ff24]"
                    : submissionResult.verdict === "Wrong Answer"
                      ? "border-[#ffbb55] text-[#ffbb55]"
                      : "border-[#ff6b6b] text-[#ff6b6b]"
                }`}>
                  <div>
                    <p className="font-['JetBrains_Mono',monospace] text-[9px] font-bold tracking-[0.12em]">
                      {submissionResult.verdict.toUpperCase()}
                    </p>
                    {submissionResult.message && (
                      <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap font-['JetBrains_Mono',monospace] text-[9px] leading-5 text-[#aab1c0]">
                        {submissionResult.message}
                      </pre>
                    )}
                  </div>
                  <p className="shrink-0 font-['JetBrains_Mono',monospace] text-[10px] text-[#aab1c0]">
                    {submissionResult.passed} / {submissionResult.total} passed
                  </p>
                </div>
              ) : duelOutcome ? (
                <p className="font-['JetBrains_Mono',monospace] text-[9px] text-[#8f9bb0]">
                  The duel has ended.
                </p>
              ) : (
                <p className="font-['JetBrains_Mono',monospace] text-[9px] text-[#566176]">
                  Your opponent receives this exact problem. Submit when you’re ready.
                </p>
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
