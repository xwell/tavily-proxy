import assert from "node:assert/strict";
import test, { mock } from "node:test";
import { KeyPool } from "./keyPool.js";
import { TavilyApiError, TavilyClient } from "./tavily.js";
import { normalizeCountryValue } from "./searchNormalization.js";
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

test("TavilyClient fails over on 429 and uses the next key", async () => {
  const config = createConfig();
  const pool = new KeyPool(config);
  const client = new TavilyClient({ config, keyPool: pool });
  const selectedKeys: string[] = [];
  let callCount = 0;

  const fetchMock = mock.method(globalThis, "fetch", async () => {
    callCount += 1;

    if (callCount === 1) {
      return new Response(JSON.stringify({ detail: "Usage limit exceeded" }), {
        status: 429,
        headers: { "content-type": "application/json" }
      });
    }

    return new Response(
      JSON.stringify({
        results: [
          {
            title: "Result",
            url: "https://example.com",
            content: "content"
          }
        ]
      }),
      {
        status: 200,
        headers: { "content-type": "application/json" }
      }
    );
  });

  try {
    const response = await client.search(
      { query: "hello world" },
      {
        onKeySelected: (keyId) => {
          selectedKeys.push(keyId);
        }
      }
    );

    assert.equal(response.results.length, 1);
    assert.deepEqual(selectedKeys, ["key-1", "key-2"]);
    assert.equal(callCount, 2);
    assert.deepEqual(pool.getHealthSummary(), {
      totalKeys: 2,
      availableKeys: 1
    });
  } finally {
    fetchMock.mock.restore();
  }
});

test("TavilyClient does not fail over on request validation errors", async () => {
  const config = createConfig();
  const pool = new KeyPool(config);
  const client = new TavilyClient({ config, keyPool: pool });
  let callCount = 0;

  const fetchMock = mock.method(globalThis, "fetch", async () => {
    callCount += 1;
    return new Response(JSON.stringify({ detail: "Bad request" }), {
      status: 400,
      headers: { "content-type": "application/json" }
    });
  });

  try {
    await assert.rejects(
      () => client.search({ query: "broken query" }),
      (error: unknown) => error instanceof TavilyApiError && error.statusCode === 400
    );
    assert.equal(callCount, 1);
  } finally {
    fetchMock.mock.restore();
  }
});

test("normalizeCountryValue maps common country codes to Tavily-friendly names", () => {
  assert.equal(normalizeCountryValue("us"), "United States");
  assert.equal(normalizeCountryValue("USA"), "United States");
  assert.equal(normalizeCountryValue("uk"), "United Kingdom");
  assert.equal(normalizeCountryValue("cn"), "China");
  assert.equal(normalizeCountryValue("zz"), undefined);
});

test("TavilyClient normalizes or drops country before sending search requests", async () => {
  const config = createConfig();
  const pool = new KeyPool(config);
  const client = new TavilyClient({ config, keyPool: pool });
  const payloads: Array<Record<string, unknown>> = [];

  const fetchMock = mock.method(globalThis, "fetch", async (_input, init) => {
    payloads.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
    return new Response(
      JSON.stringify({
        results: [
          {
            title: "Result",
            url: "https://example.com",
            content: "content"
          }
        ]
      }),
      {
        status: 200,
        headers: { "content-type": "application/json" }
      }
    );
  });

  try {
    await client.search({ query: "hello", country: "us" });
    await client.search({ query: "hello", country: "zz" });

    assert.equal(payloads[0].country, "United States");
    assert.equal("country" in payloads[1], false);
  } finally {
    fetchMock.mock.restore();
  }
});
