import { runCpp } from "../utils/onlineCompiler.js";
import { getTestCases, Problem } from "./problem.js";

// Ignore extra spaces and blank lines at the ends
const clean = (text: string) =>
  text.trim().split("\n").map((line) => line.trim()).join("\n");

export async function judge(problem: Problem, code: string) {
  const tests = getTestCases(problem.id);
  const total = tests.length;
  if (total === 0) throw new Error("No test cases for this problem");

  let passed = 0;
  for (const test of tests) {
    const result = await runCpp(code, test.input, problem.timeLimitMs / 1000);

    if (result.exit_code === 124) return { verdict: "Time Limit Exceeded", passed, total };
    if (result.exit_code === 137) return { verdict: "Memory Limit Exceeded", passed, total };
    if (result.exit_code !== 0) {
      // Compiler messages contain "error:"
      const verdict = result.error.includes("error:") ? "Compilation Error" : "Runtime Error";
      return { verdict, passed, total, message: result.error };
    }
    if (clean(result.output) !== clean(test.expectedOutput)) {
      return { verdict: "Wrong Answer", passed, total };
    }
    passed++;
  }
  return { verdict: "Accepted", passed, total };
}