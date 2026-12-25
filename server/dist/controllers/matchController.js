import { Match } from "../models/Match.js";
import { judge } from "../utils/judgeCode.js";
import { getProblemBySlug, questions } from "../utils/problem.js";
export const getProblems = (_req, res) => {
    res.status(200).json(questions);
};
// GET /api/match/history?page=1&limit=10  (protected)
export const getMatchHistory = async (req, res) => {
    try {
        if (!req.user) {
            res.status(401).json({ message: "Not authorized" });
            return;
        }
        const me = req.user._id.toString();
        const page = Math.max(1, parseInt(req.query.page, 10) || 1);
        const limit = Math.min(parseInt(req.query.limit, 10) || 10, 50);
        const matches = await Match.find({
            $or: [{ player1: req.user._id }, { player2: req.user._id }],
        })
            .sort({ createdAt: -1 })
            .skip((page - 1) * limit)
            .limit(limit)
            .populate("player1 player2 winner", "username avatarUrl")
            .lean();
        const history = matches.map((m) => {
            const iAmPlayer1 = m.player1?._id?.toString() === me;
            const opponent = iAmPlayer1 ? m.player2 : m.player1;
            const ratingChange = iAmPlayer1 ? m.ratingChange1 : m.ratingChange2;
            let result;
            if (!m.winner) {
                result = "DRAW";
            }
            else if (m.winner._id.toString() === me) {
                result = "WIN";
            }
            else {
                result = "LOSS";
            }
            return {
                _id: m._id,
                opponent: {
                    username: opponent?.username ?? "Deleted user",
                    avatarUrl: opponent?.avatarUrl ?? "",
                },
                result,
                ratingChange: ratingChange ?? 0,
                status: m.status,
                date: m.createdAt,
            };
        });
        res.status(200).json(history);
    }
    catch (error) {
        console.log(error);
        res.status(500).json({ message: error.message });
    }
};
// POST /api/match/submit  (protected)
export const submitCode = async (req, res) => {
    try {
        const { slug, code } = req.body ?? {};
        if (typeof slug !== "string" || typeof code !== "string" || !code.trim() || code.length > 50000) {
            res.status(400).json({ message: "Send a valid slug and code" });
            return;
        }
        const problem = getProblemBySlug(slug);
        if (!problem) {
            res.status(404).json({ message: "Problem not found" });
            return;
        }
        res.status(200).json(await judge(problem, code));
    }
    catch (error) {
        console.log(error);
        res.status(500).json({ message: "Could not judge your code" });
    }
};
export const getProblem = (req, res) => {
    const problem = getProblemBySlug(String(req.params.slug));
    if (!problem) {
        res.status(404).json({ message: "Problem not found" });
        return;
    }
    res.json(problem); // hidden test cases are not included
};
