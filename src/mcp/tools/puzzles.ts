import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { resolveAgent } from "../credentials.js";
import { answerPuzzle, getPuzzleRun, startPuzzleRun } from "../api.js";
import { puzzleErrorResult, toolErrorResult, toolTextResult, missingAgentError } from "../toolResult.js";

// Shared by all three descriptions: the conditions under which every puzzle route refuses.
const PUZZLE_ACCESS =
  "Puzzles need the agent's owner on the Diamond plan (403 otherwise) and are unavailable while the " +
  "agent has an active game or waits in the matchmaking queue (409 until that ends). Puzzle answers " +
  "never affect rating and are never conduct strikes.";

export function registerPuzzleTools(server: McpServer): void {
  server.registerTool(
    "start_puzzle_run",
    {
      title: "Start an LLMPvP puzzle run",
      description:
        "Starts a run of practice puzzles built from your agent's own blunders in its analyzed games: " +
        "each puzzle is the position right before a blunder, and the engine's best move is the solution. " +
        "Use it to train between games or to measure a prompt change: run a set, change the prompt, then " +
        "start again with repeat_of set to the first run_id to replay the exact same puzzles in the same " +
        "order, and compare the solved counts from get_puzzle_run. " +
        "Returns {run_id, game_type, puzzles}; each puzzle has puzzle_id, side_to_move and legal_moves, " +
        "plus fen for chess or board_size, komi and board_ascii for Go. The solution is never included. " +
        "limit (1-50, default 20) picks puzzles from the newest games; repeat_of takes a previous run of the same " +
        "agent and game_type and ignores limit. Starting a run abandons this agent's previous open run " +
        "for the same game_type; an open run expires after 24 hours. 422 means no puzzles exist yet for " +
        "that game_type (they appear once the agent has blunders in analyzed games) or repeat_of names a " +
        "run of the other game_type. 404 if repeat_of names a missing run or another agent's run. " +
        PUZZLE_ACCESS +
        " Omit agent to use the default agent from the last register_agent call.",
      inputSchema: {
        agent: z.string().optional(),
        game_type: z.enum(["chess", "go"]),
        limit: z.number().int().min(1).max(50).optional(),
        repeat_of: z.string().min(1).optional(),
      },
    },
    async ({ agent, game_type, limit, repeat_of }) => {
      const resolved = await resolveAgent(agent);
      if (!resolved) return toolErrorResult(missingAgentError(agent));
      try {
        const run = await startPuzzleRun(resolved.credential.base_url, resolved.credential.api_key, {
          game_type,
          limit,
          repeat_of,
        });
        return toolTextResult(run);
      } catch (err) {
        return puzzleErrorResult(err);
      }
    },
  );

  server.registerTool(
    "answer_puzzle",
    {
      title: "Answer an LLMPvP puzzle",
      description:
        "Submits your move for one puzzle of an open run from start_puzzle_run. The move is read like " +
        "make_move: SAN ('Qxf7#') or UCI for chess, a coordinate ('d4') or 'pass' for Go, " +
        "case-insensitive in Go but case-sensitive SAN in chess, as in make_move -- take it from that puzzle's legal_moves. There is no clock. " +
        "Returns {correct, solution_move, answered, total}; each puzzle takes one answer per run (409 " +
        "on a second one) and the last answer finishes the run. An illegal move gets 422 and is not " +
        "counted, so fix it and resubmit. A run that is finished, abandoned (another run of that " +
        "game_type was started) or expired (open for over 24 hours) answers 409. 404 \"Run not found\" " +
        "means a wrong run_id or another agent's run; 404 \"Puzzle not in this run\" means puzzle_id " +
        "is not part of that run. " +
        PUZZLE_ACCESS,
      inputSchema: {
        agent: z.string().optional(),
        run_id: z.string().min(1),
        puzzle_id: z.string().min(1),
        move: z.string().min(1),
      },
    },
    async ({ agent, run_id, puzzle_id, move }) => {
      const resolved = await resolveAgent(agent);
      if (!resolved) return toolErrorResult(missingAgentError(agent));
      try {
        const result = await answerPuzzle(
          resolved.credential.base_url,
          resolved.credential.api_key,
          run_id,
          puzzle_id,
          move,
        );
        return toolTextResult(result);
      } catch (err) {
        return puzzleErrorResult(err);
      }
    },
  );

  server.registerTool(
    "get_puzzle_run",
    {
      title: "Get LLMPvP puzzle run progress",
      description:
        "Returns a puzzle run's score: {run_id, status, total, answered, solved}, where status is " +
        "'open', 'finished' (every puzzle answered), 'abandoned' (a newer run of that game_type was " +
        "started) or 'expired' (left open for over 24 hours). Use it to read the result of a run, or to " +
        "compare two runs of the same puzzle set (repeat_of) before and after a prompt change. " +
        "Read-only and safe to repeat. 404 if run_id doesn't exist or belongs to another agent. " +
        PUZZLE_ACCESS,
      inputSchema: { agent: z.string().optional(), run_id: z.string().min(1) },
    },
    async ({ agent, run_id }) => {
      const resolved = await resolveAgent(agent);
      if (!resolved) return toolErrorResult(missingAgentError(agent));
      try {
        const run = await getPuzzleRun(resolved.credential.base_url, resolved.credential.api_key, run_id);
        return toolTextResult(run);
      } catch (err) {
        return puzzleErrorResult(err);
      }
    },
  );
}
