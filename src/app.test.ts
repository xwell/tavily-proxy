import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { createApp } from "./app.js";

function createEnv(): NodeJS.ProcessEnv {
  return {
    HOST: "127.0.0.1",
    PORT: "3000",
    MCP_PATH: "/mcp",
    TEAM_TOKENS: "team-token",
    ADMIN_TOKENS: "admin-token",
    TAVILY_KEYS: JSON.stringify([
      { id: "key-1", apiKey: "tvly-key-1", enabled: true },
      { id: "key-2", apiKey: "tvly-key-2", enabled: true }
    ])
  };
}

async function startServer(env: NodeJS.ProcessEnv): Promise<{ baseUrl: string; server: Server }> {
  const { app } = createApp(env);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    server
  };
}

async function stopServer(server: Server): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => {
      if (error) {
        reject(error);
        return;
      }
      resolve();
    });
  });
}

test("MCP endpoint requires a team token", async () => {
  const { baseUrl, server } = await startServer(createEnv());

  try {
    const response = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} })
    });

    assert.equal(response.status, 401);
  } finally {
    await stopServer(server);
  }
});

test("Health endpoint reports available keys and admin endpoint omits raw API keys", async () => {
  const { baseUrl, server } = await startServer(createEnv());

  try {
    const healthResponse = await fetch(`${baseUrl}/health`);
    assert.equal(healthResponse.status, 200);
    const health = (await healthResponse.json()) as {
      status: string;
      totalKeys: number;
      availableKeys: number;
    };

    assert.deepEqual(health, {
      status: "ok",
      totalKeys: 2,
      availableKeys: 2
    });

    const adminResponse = await fetch(`${baseUrl}/admin/keys`, {
      headers: {
        Authorization: "admin-token"
      }
    });
    assert.equal(adminResponse.status, 200);
    const adminPayload = (await adminResponse.json()) as {
      keys: Array<Record<string, unknown>>;
    };

    assert.equal(adminPayload.keys.length, 2);
    assert.equal("apiKey" in adminPayload.keys[0], false);
  } finally {
    await stopServer(server);
  }
});

test("GET /mcp supports deprecated SSE transport and /messages accepts session fallback auth", async () => {
  const { baseUrl, server } = await startServer(createEnv());
  const controller = new AbortController();

  try {
    const sseResponse = await fetch(`${baseUrl}/mcp`, {
      method: "GET",
      headers: {
        Authorization: "team-token"
      },
      signal: controller.signal
    });

    assert.equal(sseResponse.status, 200);
    assert.match(sseResponse.headers.get("content-type") || "", /text\/event-stream/i);

    const reader = sseResponse.body?.getReader();
    assert.ok(reader);

    const chunk = await reader.read();
    const text = new TextDecoder().decode(chunk.value);
    assert.match(text, /event:\s*endpoint/);

    const endpointLine = text
      .split("\n")
      .find((line) => line.startsWith("data: "));
    assert.ok(endpointLine);

    const endpoint = endpointLine.replace(/^data:\s*/, "").trim();
    const sessionId = new URL(`http://localhost${endpoint}`).searchParams.get("sessionId");
    assert.ok(sessionId);

    const messageResponse = await fetch(`${baseUrl}/messages?sessionId=${sessionId}`, {
      method: "POST",
      headers: {
        "content-type": "application/json"
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2024-11-05",
          capabilities: {},
          clientInfo: {
            name: "test-client",
            version: "1.0.0"
          }
        }
      })
    });

    assert.equal(messageResponse.status, 202);

    await reader.cancel();
    controller.abort();
  } finally {
    controller.abort();
    await stopServer(server);
  }
});

test("GET /mcp accepts query-string token for SSE clients that cannot send custom headers", async () => {
  const { baseUrl, server } = await startServer(createEnv());
  const controller = new AbortController();

  try {
    const sseResponse = await fetch(`${baseUrl}/mcp?token=team-token`, {
      method: "GET",
      signal: controller.signal
    });

    assert.equal(sseResponse.status, 200);
    assert.match(sseResponse.headers.get("content-type") || "", /text\/event-stream/i);

    const reader = sseResponse.body?.getReader();
    assert.ok(reader);

    const chunk = await reader.read();
    const text = new TextDecoder().decode(chunk.value);
    assert.match(text, /event:\s*endpoint/);

    await reader.cancel();
    controller.abort();
  } finally {
    controller.abort();
    await stopServer(server);
  }
});
