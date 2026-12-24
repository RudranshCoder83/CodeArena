import { Router } from "express";
import { protect } from "../middleware/auth.js";
import { getMatchHistory, getProblems, submitCode } from "../controllers/matchController.js";
const matchRouter = Router();
matchRouter.get("/problems", protect, getProblems);
matchRouter.get("/history", protect, getMatchHistory);
matchRouter.post("/submit", protect, submitCode);
export default matchRouter;
