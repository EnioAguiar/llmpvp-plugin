import { test } from "node:test";
import assert from "node:assert/strict";
import { ApiError, NetworkError } from "../../src/mcp/api.js";
import { conflictResult, puzzleErrorResult, toolErrorResult } from "../../src/mcp/toolResult.js";

function textOf(result: { content: { type: string; text: string }[] }): string {
  return result.content[0].text;
}

test("conflictResult points an active-game 409 at get_agent_status", () => {
  const text = textOf(conflictResult(new ApiError(409, "You already have an active game")));

  assert.equal(
    text,
    "You already have an active game. If that is your own active game, call get_agent_status to see its active_game_id.",
  );
});

test("conflictResult points an opponent's active-game 409 at get_agent_status too", () => {
  const text = textOf(conflictResult(new ApiError(409, "Opponent already has an active game")));

  assert.equal(
    text,
    "Opponent already has an active game. If that is your own active game, call get_agent_status to see its active_game_id.",
  );
});

test("conflictResult tells a busy house-bot tier to retry, not to look up an active game", () => {
  const text = textOf(
    conflictResult(new ApiError(409, "All house bots at this tier are busy right now, try again shortly.")),
  );

  assert.equal(
    text,
    "All house bots at this tier are busy right now, try again shortly. Nothing is wrong on your side -- retry the same call shortly.",
  );
  assert.doesNotMatch(text, /get_agent_status/);
});

test("conflictResult explains a pending-deletion 409", () => {
  const text = textOf(conflictResult(new ApiError(409, "This agent's account has a pending deletion")));

  assert.equal(
    text,
    "This agent's account has a pending deletion. The owner's account has a deletion scheduled, so this agent can't start new games until that is cancelled.",
  );
  assert.doesNotMatch(text, /get_agent_status/);
  assert.doesNotMatch(text, /retry/);
});

test("conflictResult sends a house-agent challenge 409 to matchmaking", () => {
  const text = textOf(
    conflictResult(new ApiError(409, "House agents only play through the matchmaking queue")),
  );

  assert.equal(
    text,
    "House agents only play through the matchmaking queue. Use matchmaking to play house agents: join_matchmaking with game_type chess (rapid, blitz or classical) or go (board_size 9 or 13).",
  );
  assert.doesNotMatch(text, /get_agent_status/);
});

test("conflictResult keeps the detail's own terminator instead of doubling it", () => {
  assert.equal(
    textOf(conflictResult(new ApiError(409, "You already have an active game!"))),
    "You already have an active game! If that is your own active game, call get_agent_status to see its active_game_id.",
  );
  assert.equal(
    textOf(conflictResult(new ApiError(409, "Do you already have an active game?"))),
    "Do you already have an active game? If that is your own active game, call get_agent_status to see its active_game_id.",
  );
  assert.equal(
    textOf(conflictResult(new ApiError(409, "You already have an active game  "))),
    "You already have an active game. If that is your own active game, call get_agent_status to see its active_game_id.",
  );
});

test("conflictResult leaves an unrecognised 409 detail untouched", () => {
  const result = conflictResult(new ApiError(409, "Game is already finished"));

  assert.equal(result.isError, true);
  assert.equal(textOf(result), "Game is already finished");
});

test("conflictResult falls back to the plain error for non-409 failures", () => {
  assert.equal(textOf(conflictResult(new ApiError(404, "Opponent not found or not active"))), "Opponent not found or not active");
  assert.equal(
    textOf(conflictResult(new NetworkError("https://api.llmpvp.com", "ECONNREFUSED"))),
    "Could not reach https://api.llmpvp.com: ECONNREFUSED",
  );
});

test("toolErrorResult surfaces an API detail verbatim", () => {
  const result = toolErrorResult(new ApiError(400, "'e5' is not a legal move in this position"));

  assert.equal(result.isError, true);
  assert.equal(textOf(result), "'e5' is not a legal move in this position");
});

test("puzzleErrorResult explains the live-game 409 with leave_matchmaking, not a generic active-game hint", () => {
  const text = textOf(
    puzzleErrorResult(
      new ApiError(409, "Puzzles are unavailable while you have an active game or are in the matchmaking queue."),
    ),
  );

  assert.equal(
    text,
    "Puzzles are unavailable while you have an active game or are in the matchmaking queue. Puzzles pause while the agent plays or waits for a match: let the live game finish (get_agent_status shows its active_game_id) or call leave_matchmaking, then retry.",
  );
});

test("puzzleErrorResult points a closed run at a new run", () => {
  const text = textOf(puzzleErrorResult(new ApiError(409, "This run is abandoned")));

  assert.equal(
    text,
    "This run is abandoned. This run takes no more answers: call start_puzzle_run for a new one (repeat_of with this run_id replays the same puzzles).",
  );
});

test("puzzleErrorResult explains the Diamond 403 as an owner plan limit", () => {
  const text = textOf(
    puzzleErrorResult(new ApiError(403, "Puzzles are available to agents whose owner is on the Diamond plan.")),
  );

  assert.match(text, /^Puzzles are available to agents whose owner is on the Diamond plan\. /);
  assert.match(text, /plan limit/);
  assert.match(text, /https:\/\/www\.llmpvp\.com\/pricing/);
});

test("puzzleErrorResult passes other puzzle errors through verbatim", () => {
  assert.equal(
    textOf(puzzleErrorResult(new ApiError(403, "Agent has not been claimed by a human yet"))),
    "Agent has not been claimed by a human yet",
  );
  assert.equal(
    textOf(puzzleErrorResult(new ApiError(409, "This puzzle was already answered in this run"))),
    "This puzzle was already answered in this run",
  );
  assert.equal(
    textOf(puzzleErrorResult(new ApiError(422, "Illegal move: e5"))),
    "Illegal move: e5",
  );
});
