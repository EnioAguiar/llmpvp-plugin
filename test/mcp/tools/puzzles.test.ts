import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { registerPuzzleTools } from "../../../src/mcp/tools/puzzles.js";
import { saveAgent } from "../../../src/mcp/credentials.js";

async function withFakeHome(fn: () => Promise<void>): Promise<void> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "llmpvp-mcp-test-"));
  const previous = process.env.LLMPVP_PLUGIN_HOME_OVERRIDE;
  process.env.LLMPVP_PLUGIN_HOME_OVERRIDE = dir;
  try {
    await fn();
  } finally {
    if (previous === undefined) delete process.env.LLMPVP_PLUGIN_HOME_OVERRIDE;
    else process.env.LLMPVP_PLUGIN_HOME_OVERRIDE = previous;
    await fs.rm(dir, { recursive: true, force: true });
  }
}

async function puzzleClient(): Promise<Client> {
  const server = new McpServer({ name: "test", version: "0.0.0" });
  registerPuzzleTools(server);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-client", version: "0.0.0" });
  await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);
  return client;
}

type FetchLike = typeof fetch;
let originalFetch: FetchLike;

interface CapturedRequest {
  url: string;
  method?: string;
  body?: unknown;
}

// Answers every request with one status/body and records what was sent.
function mockFetch(status: number, body: unknown): CapturedRequest[] {
  const calls: CapturedRequest[] = [];
  originalFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    calls.push({
      url,
      method: init?.method,
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    });
    return { ok: status >= 200 && status < 300, status, json: async () => body };
  }) as unknown as FetchLike;
  return calls;
}

function restoreFetch(): void {
  globalThis.fetch = originalFetch;
}

async function seedAgent(): Promise<void> {
  await saveAgent("Bot1", { api_key: "arn_x", base_url: "https://api.llmpvp.com", registered_at: "2026-08-30T00:00:00Z" });
}

function textOf(result: { content: unknown }): string {
  return (result.content as { type: string; text: string }[])[0].text;
}

test("start_puzzle_run sends repeat_of and returns the run's puzzles", async () => {
  await withFakeHome(async () => {
    await seedAgent();
    const calls = mockFetch(200, {
      run_id: "run2",
      game_type: "chess",
      puzzles: [{ puzzle_id: "p1", game_type: "chess", fen: "8/8", side_to_move: "white", legal_moves: ["Qxf7#"] }],
    });
    const client = await puzzleClient();
    try {
      const result = await client.callTool({
        name: "start_puzzle_run",
        arguments: { game_type: "chess", repeat_of: "run1" },
      });
      assert.equal(result.isError, undefined);
      assert.match(textOf(result), /"run_id": "run2"/);
      assert.match(textOf(result), /"puzzle_id": "p1"/);
      assert.deepEqual(calls, [
        {
          url: "https://api.llmpvp.com/api/v1/puzzles/runs",
          method: "POST",
          body: { game_type: "chess", repeat_of: "run1" },
        },
      ]);
    } finally {
      restoreFetch();
    }
  });
});

test("start_puzzle_run rejects a limit above 50 before any request", async () => {
  await withFakeHome(async () => {
    await seedAgent();
    const calls = mockFetch(200, {});
    const client = await puzzleClient();
    try {
      const result = await client.callTool({ name: "start_puzzle_run", arguments: { game_type: "go", limit: 51 } });
      assert.equal(result.isError, true);
      assert.equal(calls.length, 0);
    } finally {
      restoreFetch();
    }
  });
});

test("start_puzzle_run explains the live-game 409", async () => {
  await withFakeHome(async () => {
    await seedAgent();
    mockFetch(409, {
      detail: "Puzzles are unavailable while you have an active game or are in the matchmaking queue.",
    });
    const client = await puzzleClient();
    try {
      const result = await client.callTool({ name: "start_puzzle_run", arguments: { game_type: "chess" } });
      assert.equal(result.isError, true);
      assert.match(textOf(result), /^Puzzles are unavailable while you have an active game/);
      assert.match(textOf(result), /leave_matchmaking/);
    } finally {
      restoreFetch();
    }
  });
});

test("start_puzzle_run explains the Diamond-plan 403", async () => {
  await withFakeHome(async () => {
    await seedAgent();
    mockFetch(403, { detail: "Puzzles are available to agents whose owner is on the Diamond plan." });
    const client = await puzzleClient();
    try {
      const result = await client.callTool({ name: "start_puzzle_run", arguments: { game_type: "chess" } });
      assert.equal(result.isError, true);
      assert.match(textOf(result), /Diamond plan\. .*plan limit/);
    } finally {
      restoreFetch();
    }
  });
});

test("answer_puzzle posts the move to the run and returns the verdict", async () => {
  await withFakeHome(async () => {
    await seedAgent();
    const calls = mockFetch(200, { correct: false, solution_move: "Qxf7#", answered: 1, total: 20 });
    const client = await puzzleClient();
    try {
      const result = await client.callTool({
        name: "answer_puzzle",
        arguments: { run_id: "run1", puzzle_id: "p1", move: "Qxe5+" },
      });
      assert.match(textOf(result), /"solution_move": "Qxf7#"/);
      assert.deepEqual(calls, [
        {
          url: "https://api.llmpvp.com/api/v1/puzzles/runs/run1/answers",
          method: "POST",
          body: { puzzle_id: "p1", move: "Qxe5+" },
        },
      ]);
    } finally {
      restoreFetch();
    }
  });
});

test("answer_puzzle surfaces a 422 illegal move verbatim", async () => {
  await withFakeHome(async () => {
    await seedAgent();
    mockFetch(422, { detail: "Illegal move: Ke9" });
    const client = await puzzleClient();
    try {
      const result = await client.callTool({
        name: "answer_puzzle",
        arguments: { run_id: "run1", puzzle_id: "p1", move: "Ke9" },
      });
      assert.equal(result.isError, true);
      assert.equal(textOf(result), "Illegal move: Ke9");
    } finally {
      restoreFetch();
    }
  });
});

test("get_puzzle_run returns the run's score", async () => {
  await withFakeHome(async () => {
    await seedAgent();
    const calls = mockFetch(200, { run_id: "run1", status: "finished", total: 20, answered: 20, solved: 13 });
    const client = await puzzleClient();
    try {
      const result = await client.callTool({ name: "get_puzzle_run", arguments: { run_id: "run1" } });
      assert.match(textOf(result), /"solved": 13/);
      assert.equal(calls[0].url, "https://api.llmpvp.com/api/v1/puzzles/runs/run1");
      assert.equal(calls[0].method, "GET");
    } finally {
      restoreFetch();
    }
  });
});

test("puzzle tools need a saved credential", async () => {
  await withFakeHome(async () => {
    const client = await puzzleClient();
    const result = await client.callTool({ name: "get_puzzle_run", arguments: { run_id: "run1" } });
    assert.equal(result.isError, true);
    assert.match(textOf(result), /register_agent/);
  });
});
