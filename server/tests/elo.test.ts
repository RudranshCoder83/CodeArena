import { test } from "node:test";
import assert from "node:assert/strict";
import { calculateEloRating } from "../utils/elo.js"; // match your file name

const K = 32;

function checkMatch(
    ratingA: number,
    ratingB: number,
    scoreA: number,
    expectedA: number,
    expectedB: number
) {
    // both calls use the OLD ratings
    assert.equal(calculateEloRating(ratingA, ratingB, scoreA, K), expectedA);
    assert.equal(calculateEloRating(ratingB, ratingA, 1 - scoreA, K), expectedB);
}

test("equal players, A wins", () => {
    checkMatch(1200, 1200, 1, 1216, 1184);
});

test("stronger player wins: small change", () => {
    checkMatch(1400, 1200, 1, 1408, 1192);
});

test("weaker player wins: big change", () => {
    checkMatch(1200, 1400, 1, 1224, 1376);
});

test("draw: stronger player loses points", () => {
    checkMatch(1400, 1200, 0.5, 1392, 1208);
});