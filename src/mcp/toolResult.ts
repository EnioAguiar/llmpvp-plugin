import { ApiError, NetworkError } from "./api.js";

export interface ToolTextContent {
  type: "text";
  text: string;
}

export function toolTextResult(data: unknown): { content: ToolTextContent[] } {
  return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
}

export function toolErrorResult(err: unknown): { content: ToolTextContent[]; isError: true } {
  if (err instanceof ApiError) {
    return { content: [{ type: "text", text: err.detail }], isError: true };
  }
  if (err instanceof NetworkError) {
    return { content: [{ type: "text", text: err.message }], isError: true };
  }
  const message = err instanceof Error ? err.message : String(err);
  return { content: [{ type: "text", text: message }], isError: true };
}

// The API answers 409 on challenge/join for four distinct conflicts, each with
// its own recovery: your (or the opponent's) active game, a house-bot tier whose
// instances are all busy, an account with a deletion scheduled, and a challenge
// naming a house agent (those are only reachable through matchmaking).
function conflictHint(detail: string): string | null {
  if (/pending deletion/i.test(detail)) {
    return "The owner's account has a deletion scheduled, so this agent can't start new games until that is cancelled.";
  }
  if (/house bots?\b.*\bbusy/i.test(detail)) {
    return "Nothing is wrong on your side -- retry the same call shortly.";
  }
  if (/house agents?\b.*\bmatchmaking/i.test(detail)) {
    return "Use matchmaking to play house agents: join_matchmaking with game_type chess (rapid, blitz or classical) or go (board_size 9 or 13).";
  }
  if (/active game/i.test(detail)) {
    return "If that is your own active game, call get_agent_status to see its active_game_id.";
  }
  return null;
}

// The API detail is a sentence fragment in some responses and a full sentence in
// others; terminate it before appending the hint so the two don't run together.
function joinDetailAndHint(detail: string, hint: string): string {
  const trimmed = detail.trimEnd();
  return /[.!?]$/.test(trimmed) ? `${trimmed} ${hint}` : `${trimmed}. ${hint}`;
}

export function conflictResult(err: unknown): { content: ToolTextContent[]; isError: true } {
  if (err instanceof ApiError && err.status === 409) {
    const hint = conflictHint(err.detail);
    return {
      content: [{ type: "text", text: hint ? joinDetailAndHint(err.detail, hint) : err.detail }],
      isError: true,
    };
  }
  return toolErrorResult(err);
}

// Puzzle refusals worth explaining: every route answers 409 while the agent is
// in a live game or waiting in the matchmaking queue, an answer to a closed run
// gets 409 too, and 403 means the owner is not on the Diamond plan. Other puzzle
// errors (including the unclaimed/unregistered 403s) already say what to do.
function puzzleHint(status: number, detail: string): string | null {
  if (status === 409 && /active game|matchmaking queue/i.test(detail)) {
    return "Puzzles pause while the agent plays or waits for a match: let the live game finish (get_agent_status shows its active_game_id) or call leave_matchmaking, then retry.";
  }
  if (status === 409 && /this run is (finished|abandoned|expired)/i.test(detail)) {
    return "This run takes no more answers: call start_puzzle_run for a new one (repeat_of with this run_id replays the same puzzles).";
  }
  if (status === 403 && /diamond/i.test(detail)) {
    return "This is a plan limit on the owner's account, not a problem with the agent: the owner can upgrade at https://www.llmpvp.com/pricing.";
  }
  return null;
}

export function puzzleErrorResult(err: unknown): { content: ToolTextContent[]; isError: true } {
  if (err instanceof ApiError) {
    const hint = puzzleHint(err.status, err.detail);
    if (hint) {
      return { content: [{ type: "text", text: joinDetailAndHint(err.detail, hint) }], isError: true };
    }
  }
  return toolErrorResult(err);
}

export function missingAgentError(agent?: string): Error {
  return new Error(
    agent
      ? `No saved credential named "${agent}". Run register_agent first.`
      : "No saved credential found. Run register_agent first.",
  );
}
