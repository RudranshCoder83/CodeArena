export async function runCpp(code, input, timeLimit = 5) {
    const apiKey = process.env.ONLINECOMPILER_API_KEY;
    if (!apiKey) {
        throw new Error("Missing ONLINECOMPILER_API_KEY in environment variables.");
    }
    const response = await fetch("https://api.onlinecompiler.io/api/run-code-sync/", {
        method: "POST",
        headers: {
            Authorization: apiKey,
            "Content-Type": "application/json",
        },
        body: JSON.stringify({ compiler: "g++-15", code, input, time_limit: timeLimit }),
    });
    if (!response.ok) {
        throw new Error(`Compiler error ${response.status}: ${await response.text()}`);
    }
    return response.json(); // output, error, exit_code, time, memory
}
