import { runCpp } from "./onlineCompiler.js";
import { getTestCases, type Problem } from "./problem.js";

const clean = (text: string) => text.trim().split(/\s+/).join(" ");

export type JudgeVerdict =
  | "Accepted"
  | "Wrong Answer"
  | "Compilation Error"
  | "Runtime Error"
  | "Time Limit Exceeded"
  | "Memory Limit Exceeded";

export interface JudgeResult {
  verdict: JudgeVerdict;
  passed: number;
  total: number;
  message?: string;
}

const failure = (exitCode: number): JudgeVerdict =>
  exitCode === 124 ? "Time Limit Exceeded"
  : exitCode === 137 ? "Memory Limit Exceeded"
  : "Runtime Error";

export async function judge(problem: Problem, code: string): Promise<JudgeResult> {
  const tests = getTestCases(problem.id);
  const total = tests.length;
  if (total === 0) throw new Error("No test cases for this problem");
  const limit = problem.timeLimitMs / 1000;

  // Public example first: its error message is safe to show
  const check = await runCpp(code, problem.examples[0].input, limit);
  if (check.exit_code !== 0) {
    const verdict = check.error.includes("error:") ? "Compilation Error" : failure(check.exit_code);
    return { verdict, passed: 0, total, message: check.error };
  }

  let passed = 0;
  for (const test of tests) {
    const result = await runCpp(code, test.input, limit);
    if (result.exit_code !== 0) return { verdict: failure(result.exit_code), passed, total };
    if (clean(result.output) !== clean(test.expectedOutput)) {
      return { verdict: "Wrong Answer", passed, total };
    }
    passed++;
  }
  return { verdict: "Accepted", passed, total };
}