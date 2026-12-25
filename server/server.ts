import "dotenv/config";
import { createServer } from "node:http";
import express, { Request, Response } from 'express';
import cors from "cors";
import { Server } from "socket.io";
import connectDB from "./config/db.js";
import authRouter from "./routes/authRoutes.js";
import passport from "passport";
import "./config/passport.js"
import userRouter from "./routes/userRoutes.js";
import matchRouter from "./routes/matchRoutes.js";
import {questions}  from "./utils/problem.js"
import {
    setupDuelSocket,
    type DuelClientToServerEvents,
    type DuelServerToClientEvents,
    type DuelSocketData,
} from "./realtime/duelSocket.js";


const app = express();
const httpServer = createServer(app);

await connectDB()

const clientUrl = process.env.CLIENT_URL ?? "http://localhost:5173";
app.use(cors({ origin: clientUrl }))
app.use(passport.initialize())
app.use(express.json());

const port = process.env.PORT || 5000;

app.get('/', (req: Request, res: Response) => {
    res.send('Server is Live!');
});

app.use("/api/auth", authRouter)
app.use("/api/user", userRouter)
app.use("/api/match", matchRouter)

const io = new Server<
    DuelClientToServerEvents,
    DuelServerToClientEvents,
    Record<string, never>,
    DuelSocketData
>(httpServer, { cors: { origin: clientUrl } });
setupDuelSocket(io);

httpServer.listen(port, () => {
    console.log(`Server is running at http://localhost:${port}`);
});
console.log(questions.length); 