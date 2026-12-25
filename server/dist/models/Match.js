import { model, Schema } from "mongoose";
const matchSchema = new Schema({
    player1: { type: Schema.Types.ObjectId, ref: "User", required: true },
    player2: { type: Schema.Types.ObjectId, ref: "User", required: true },
    winner: { type: Schema.Types.ObjectId, ref: "User", default: null },
    newRatingPlayer1: { type: Number, default: 0 },
    newRatingPlayer2: { type: Number, default: 0 },
    problemSlug: { type: String },
    status: { type: String, enum: ["completed", "forfeit", "draw"], default: "completed" }
}, { timestamps: true });
// Indexes for match history
matchSchema.index({ player1: 1, createdAt: -1 });
matchSchema.index({ player2: 1, createdAt: -1 });
export const Match = model("Match", matchSchema);
