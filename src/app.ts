import { createMcpExpressApp } from "@modelcontextprotocol/sdk/server/express.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import express, { type NextFunction, type Request, type Response } from "express";
import { loadConfig } from "./config.js";
import { KeyPool } from "./keyPool.js";
import { classifyMcpOperation } from "./mcpAudit.js";
import { createMcpServer } from "./mcpServer.js";
import { Metrics } from "./metrics.js";
import { TavilyApiError, TavilyClient } from "./tavily.js";
import type { AuditEvent, ProxyConfig } from "./types.js";

export interface AppContext {
  app: express.Express;
  config: ProxyConfig;
  keyPool: KeyPool;
  metrics: Metrics;
  reloadKeys: () => void;
}

declare global {
  namespace Express {
    interface Request {
      actorToken?: string;
    }
  }
}

interface RequestState {
  selectedKeyId?: string;
  outcome?: "success" | "error";
  statusCode?: number;
  message?: string;
}

interface SseSession {
  actor: string;
  currentRequestState?: RequestState;
  server: McpServer;
  transport: SSEServerTransport;
}

function getAuthorizationToken(req: Request): string | undefined {
  const header = req.header("authorization");
  if (header) {
    const trimmed = header.trim();
    if (trimmed) {
      const bearerMatch = /^bearer\s+(.+)$/i.exec(trimmed);
      if (bearerMatch?.[1]) {
        return bearerMatch[1].trim();
      }

      return trimmed;
    }
  }

  const queryKeys = ["token", "access_token", "authorization", "api_key"] as const;
  for (const key of queryKeys) {
    const raw = req.query[key];
    const candidate =
      typeof raw === "string"
        ? raw
        : Array.isArray(raw) && typeof raw[0] === "string"
          ? raw[0]
          : undefined;
    if (!candidate) {
      continue;
    }

    const trimmed = candidate.trim();
    if (!trimmed) {
      continue;
    }
    const bearerMatch = /^bearer\s+(.+)$/i.exec(trimmed);
    if (bearerMatch?.[1]) {
      return bearerMatch[1].trim();
    }

    return trimmed;
  }

  return undefined;
}

function getQuerySessionId(req: Request): string | undefined {
  const raw = req.query.sessionId;
  if (typeof raw === "string") {
    return raw;
  }
  if (Array.isArray(raw) && typeof raw[0] === "string") {
    return raw[0];
  }
  return undefined;
}

function requireToken(validTokens: string[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    const token = getAuthorizationToken(req);
    if (!token || !validTokens.includes(token)) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    req.actorToken = token;
    next();
  };
}

function requireTokenOrSseSession(validTokens: string[], sessions: Map<string, SseSession>) {
  return (req: Request, res: Response, next: NextFunction) => {
    const token = getAuthorizationToken(req);
    if (token && validTokens.includes(token)) {
      req.actorToken = token;
      next();
      return;
    }

    const sessionId = getQuerySessionId(req);
    if (sessionId) {
      const session = sessions.get(sessionId);
      if (session) {
        req.actorToken = session.actor;
        next();
        return;
      }
    }

    res.status(401).json({ error: "Unauthorized" });
  };
}

function jsonRpcError(res: Response, statusCode: number, message: string): void {
  res.status(statusCode).json({
    jsonrpc: "2.0",
    error: {
      code: -32000,
      message
    },
    id: null
  });
}

export function createApp(env: NodeJS.ProcessEnv = process.env): AppContext {
  const config = loadConfig(env);
  const keyPool = new KeyPool(config);
  const tavilyClient = new TavilyClient({ config, keyPool });
  const metrics = new Metrics(keyPool);
  const sseSessions = new Map<string, SseSession>();

  const app = createMcpExpressApp({
    host: config.host,
    allowedHosts: config.host === "0.0.0.0" ? undefined : [config.host]
  });

  const teamAuth = requireToken(config.teamTokens);
  const adminAuth = requireToken(config.adminTokens);
  const teamAuthOrSseSession = requireTokenOrSseSession(config.teamTokens, sseSessions);

  const reloadKeys = () => {
    const nextConfig = loadConfig({ ...process.env, ...env });
    keyPool.reload(nextConfig.tavilyKeys);
  };

  app.get("/health", (_req, res) => {
    const summary = keyPool.getHealthSummary();
    res.status(summary.availableKeys > 0 ? 200 : 503).json({
      status: summary.availableKeys > 0 ? "ok" : "degraded",
      ...summary
    });
  });

  app.get("/metrics", async (_req, res) => {
    res.setHeader("content-type", metrics.registry.contentType);
    res.send(await metrics.registry.metrics());
  });

  app.get("/admin/keys", adminAuth, (_req, res) => {
    res.json({
      keys: keyPool.getRuntimeStates()
    });
  });

  app.post("/admin/keys/reload", adminAuth, (_req, res) => {
    try {
      reloadKeys();
      res.status(200).json({
        ok: true,
        summary: keyPool.getHealthSummary()
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to reload keys";
      res.status(500).json({ ok: false, error: message });
    }
  });

  app.post(config.mcpPath, teamAuth, async (req, res) => {
    const toolName = classifyMcpOperation(req.body);
    const startedAt = Date.now();
    const requestState: RequestState = {};

    try {
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined
      });
      const server = createMcpServer(tavilyClient, {
        onKeySelected: (keyId) => {
          requestState.selectedKeyId = keyId;
        },
        onResult: (result) => {
          requestState.outcome = result.outcome;
          requestState.statusCode = result.statusCode;
          requestState.message = result.message;
        }
      });
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
      res.on("close", () => {
        void transport.close();
        void server.close();
      });
      recordAudit(metrics, {
        tool: toolName,
        keyId: requestState.selectedKeyId,
        actor: req.actorToken || "unknown",
        outcome: requestState.outcome || "success",
        statusCode: requestState.statusCode,
        durationMs: Date.now() - startedAt,
        message: requestState.message
      });
    } catch (error) {
      const mapped = error instanceof TavilyApiError ? error : undefined;
      recordAudit(metrics, {
        tool: toolName,
        keyId: requestState.selectedKeyId,
        actor: req.actorToken || "unknown",
        outcome: "error",
        statusCode: mapped?.statusCode,
        durationMs: Date.now() - startedAt,
        message: error instanceof Error ? error.message : "Unknown internal error"
      });

      const message = error instanceof Error ? error.message : "Internal server error";
      jsonRpcError(res, mapped?.statusCode ?? 500, message);
    }
  });

  const handleSseHandshake = async (req: Request, res: Response) => {
    try {
      const session: Partial<SseSession> = {
        actor: req.actorToken || "unknown"
      };
      const transport = new SSEServerTransport("/messages", res);
      const server = createMcpServer(tavilyClient, {
        onKeySelected: (keyId) => {
          if (!session.currentRequestState) {
            session.currentRequestState = {};
          }
          session.currentRequestState.selectedKeyId = keyId;
        },
        onResult: (result) => {
          if (!session.currentRequestState) {
            session.currentRequestState = {};
          }
          session.currentRequestState.outcome = result.outcome;
          session.currentRequestState.statusCode = result.statusCode;
          session.currentRequestState.message = result.message;
        }
      });

      session.transport = transport;
      session.server = server;

      transport.onclose = () => {
        sseSessions.delete(transport.sessionId);
      };

      sseSessions.set(transport.sessionId, session as SseSession);
      await server.connect(transport);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Error establishing SSE stream";
      if (!res.headersSent) {
        res.status(500).send(message);
      }
    }
  };

  app.get(config.mcpPath, teamAuth, handleSseHandshake);

  app.get("/sse", teamAuth, async (req, res) => {
    await handleSseHandshake(req, res);
  });

  app.post("/messages", teamAuthOrSseSession, async (req, res) => {
    const sessionId = getQuerySessionId(req);
    if (!sessionId) {
      res.status(400).send("Missing sessionId parameter");
      return;
    }

    const session = sseSessions.get(sessionId);
    if (!session) {
      res.status(404).send("Session not found");
      return;
    }

    const toolName = classifyMcpOperation(req.body);
    const startedAt = Date.now();
    session.currentRequestState = {};

    try {
      await session.transport.handlePostMessage(req, res, req.body);
      recordAudit(metrics, {
        tool: toolName,
        keyId: session.currentRequestState.selectedKeyId,
        actor: req.actorToken || session.actor,
        outcome: session.currentRequestState.outcome || "success",
        statusCode: session.currentRequestState.statusCode,
        durationMs: Date.now() - startedAt,
        message: session.currentRequestState.message
      });
    } catch (error) {
      const mapped = error instanceof TavilyApiError ? error : undefined;
      recordAudit(metrics, {
        tool: toolName,
        keyId: session.currentRequestState.selectedKeyId,
        actor: req.actorToken || session.actor,
        outcome: "error",
        statusCode: mapped?.statusCode,
        durationMs: Date.now() - startedAt,
        message: error instanceof Error ? error.message : "Unknown internal error"
      });

      if (!res.headersSent) {
        res.status(mapped?.statusCode ?? 500).send(error instanceof Error ? error.message : "Internal server error");
      }
    } finally {
      session.currentRequestState = undefined;
    }
  });

  app.delete(config.mcpPath, (_req, res) => {
    res.setHeader("Allow", "GET, POST");
    res.status(405).send("Method Not Allowed");
  });

  return {
    app,
    config,
    keyPool,
    metrics,
    reloadKeys
  };
}

function recordAudit(metrics: Metrics, event: AuditEvent): void {
  metrics.requestCounter.inc({ tool: event.tool, outcome: event.outcome });
  metrics.requestDuration.observe({ tool: event.tool, outcome: event.outcome }, event.durationMs);

  if (event.keyId) {
    metrics.keyRequestCounter.inc({
      tool: event.tool,
      key_id: event.keyId,
      outcome: event.outcome
    });
  }

  console.log(
    JSON.stringify({
      ts: new Date().toISOString(),
      event: "audit",
      ...event
    })
  );
}
