import assert from "node:assert/strict";
import test from "node:test";
import { KeyPool } from "./keyPool.js";
import type { ProxyConfig } from "./types.js";

function createConfig(): ProxyConfig {
  return {
    host: "127.0.0.1",
    port: 3000,
    mcpPath: "/mcp",
    requestTimeoutMs: 5_000,
    maxAttemptsPerRequest: 3,
    cooldown429Ms: 1_000,
    cooldown5xxMs: 500,
    defaultParameters: {},
    teamTokens: ["team-token"],
    adminTokens: ["admin-token"],
    tavilyKeys: [
      { id: "key-1", apiKey: "tvly-key-1", enabled: true },
      { id: "key-2", apiKey: "tvly-key-2", enabled: true }
    ]
  };
}

test("KeyPool rotates keys in round-robin order", () => {
  const pool = new KeyPool(createConfig());

  assert.equal(pool.getNextKey(new Set()).id, "key-1");
  assert.equal(pool.getNextKey(new Set()).id, "key-2");
  assert.equal(pool.getNextKey(new Set()).id, "key-1");
});

test("KeyPool disables a key after auth failure", () => {
  const pool = new KeyPool(createConfig());

  pool.recordFailure("key-1", "auth", 401);

  assert.equal(pool.getNextKey(new Set()).id, "key-2");
  assert.deepEqual(pool.getHealthSummary(), {
    totalKeys: 2,
    availableKeys: 1
  });
});

test("KeyPool skips keys that are in cooldown", () => {
  const pool = new KeyPool(createConfig());

  pool.recordFailure("key-1", "rate_limit", 429);

  assert.equal(pool.getNextKey(new Set()).id, "key-2");
  assert.deepEqual(pool.getHealthSummary(), {
    totalKeys: 2,
    availableKeys: 1
  });
});
