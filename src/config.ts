import { readFileSync } from "node:fs";
import path from "node:path";
import type { ProxyConfig, TavilyKeyConfig } from "./types.js";

const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_ATTEMPTS = 3;
const DEFAULT_429_COOLDOWN_MS = 60_000;
const DEFAULT_5XX_COOLDOWN_MS = 15_000;

function parsePositiveInt(value: string | undefined, fallback: number, field: string): number {
  if (!value) {
    return fallback;
  }

  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`${field} must be a positive integer.`);
  }

  return parsed;
}

function parseJsonObject(value: string | undefined, field: string): Record<string, unknown> {
  if (!value) {
    return {};
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch (error) {
    throw new Error(`${field} must be valid JSON.`, { cause: error });
  }

  if (!parsed || Array.isArray(parsed) || typeof parsed !== "object") {
    throw new Error(`${field} must be a JSON object.`);
  }

  return parsed as Record<string, unknown>;
}

function normalizeTokenList(raw: string | undefined, field: string): string[] {
  if (!raw) {
    return [];
  }

  const trimmed = raw.trim();
  if (!trimmed) {
    return [];
  }

  if (trimmed.startsWith("[")) {
    const parsed = JSON.parse(trimmed);
    if (!Array.isArray(parsed) || parsed.some((item) => typeof item !== "string" || !item.trim())) {
      throw new Error(`${field} must be a JSON array of non-empty strings.`);
    }
    return parsed.map((item) => item.trim());
  }

  return trimmed
    .split(",")
    .map((token) => token.trim())
    .filter(Boolean);
}

function validateKeys(keys: unknown): TavilyKeyConfig[] {
  if (!Array.isArray(keys) || keys.length === 0) {
    throw new Error("At least one Tavily key must be configured.");
  }

  const ids = new Set<string>();

  return keys.map((entry, index) => {
    if (!entry || typeof entry !== "object") {
      throw new Error(`Invalid Tavily key entry at index ${index}.`);
    }

    const candidate = entry as Partial<TavilyKeyConfig>;
    const id = candidate.id?.trim();
    const apiKey = candidate.apiKey?.trim();
    const enabled = candidate.enabled ?? true;

    if (!id) {
      throw new Error(`Tavily key entry at index ${index} is missing id.`);
    }

    if (!apiKey) {
      throw new Error(`Tavily key entry '${id}' is missing apiKey.`);
    }

    if (ids.has(id)) {
      throw new Error(`Duplicate Tavily key id '${id}'.`);
    }
    ids.add(id);

    return {
      id,
      apiKey,
      enabled: Boolean(enabled)
    };
  });
}

function loadKeysFromFile(keysFile: string): TavilyKeyConfig[] {
  const resolved = path.resolve(keysFile);
  const raw = readFileSync(resolved, "utf8");
  const parsed = JSON.parse(raw);
  return validateKeys(parsed);
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ProxyConfig {
  const keysFile = env.KEYS_FILE?.trim();
  const keysJson = env.TAVILY_KEYS?.trim();

  let tavilyKeys: TavilyKeyConfig[] = [];
  if (keysJson) {
    try {
      tavilyKeys = validateKeys(JSON.parse(keysJson));
    } catch (error) {
      throw new Error("TAVILY_KEYS must be valid JSON and match the expected key schema.", {
        cause: error
      });
    }
  } else if (keysFile) {
    tavilyKeys = loadKeysFromFile(keysFile);
  } else {
    throw new Error("Provide Tavily keys via TAVILY_KEYS or KEYS_FILE.");
  }

  const teamTokens = normalizeTokenList(env.TEAM_TOKENS, "TEAM_TOKENS");
  if (teamTokens.length === 0) {
    throw new Error("TEAM_TOKENS must include at least one token.");
  }

  const adminTokens = normalizeTokenList(env.ADMIN_TOKENS, "ADMIN_TOKENS");

  return {
    host: env.HOST?.trim() || "0.0.0.0",
    port: parsePositiveInt(env.PORT, 3000, "PORT"),
    mcpPath: env.MCP_PATH?.trim() || "/mcp",
    requestTimeoutMs: parsePositiveInt(
      env.REQUEST_TIMEOUT_MS,
      DEFAULT_REQUEST_TIMEOUT_MS,
      "REQUEST_TIMEOUT_MS"
    ),
    maxAttemptsPerRequest: parsePositiveInt(
      env.MAX_ATTEMPTS_PER_REQUEST,
      DEFAULT_MAX_ATTEMPTS,
      "MAX_ATTEMPTS_PER_REQUEST"
    ),
    cooldown429Ms: parsePositiveInt(env.COOLDOWN_429_MS, DEFAULT_429_COOLDOWN_MS, "COOLDOWN_429_MS"),
    cooldown5xxMs: parsePositiveInt(env.COOLDOWN_5XX_MS, DEFAULT_5XX_COOLDOWN_MS, "COOLDOWN_5XX_MS"),
    defaultParameters: parseJsonObject(env.DEFAULT_PARAMETERS, "DEFAULT_PARAMETERS"),
    teamTokens,
    adminTokens: adminTokens.length > 0 ? adminTokens : teamTokens,
    tavilyKeys,
    keysFile
  };
}
