import { model, Schema } from "mongoose";
const UserSchema = new Schema({
    username: { type: String, required: true, trim: true, unique: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    password: { type: String, required: false, select: false },
    googleId: { type: String, unique: true, sparse: true },
    avatarUrl: { type: String, default: "" },
    authProvider: { type: String, enum: ["local", "google"], default: "local" },
    rating: { type: Number, required: true, default: 1200 },
    losses: { type: Number, required: true, default: 0 },
    wins: { type: Number, required: true, default: 0 }
}, { timestamps: true });
UserSchema.set("toJSON", {
    transform: (doc, ret) => {
        delete ret.password;
        return ret;
    },
});
export const User = model("User", UserSchema);
