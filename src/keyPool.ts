import type { HealthSummary, KeyRuntimeState, ProxyConfig, TavilyKeyConfig } from "./types.js";

type FailureKind = "auth" | "rate_limit" | "transient";

interface KeyEntry {
  config: TavilyKeyConfig;
  state: KeyRuntimeState;
}

export class NoHealthyKeyError extends Error {
  constructor(message = "No healthy Tavily key available.") {
    super(message);
    this.name = "NoHealthyKeyError";
  }
}

export class KeyPool {
  private entries: KeyEntry[];
  private cursor = -1;

  constructor(private readonly config: ProxyConfig) {
    this.entries = this.initializeEntries(config.tavilyKeys);
  }

  private initializeEntries(keys: TavilyKeyConfig[]): KeyEntry[] {
    return keys.map((key) => ({
      config: key,
      state: {
        id: key.id,
        enabled: key.enabled,
        consecutiveFailures: 0,
        totalRequests: 0,
        totalSuccesses: 0,
        totalFailures: 0
      }
    }));
  }

  reload(keys: TavilyKeyConfig[]): void {
    const previousById = new Map(this.entries.map((entry) => [entry.config.id, entry]));

    this.entries = keys.map((key) => {
      const previous = previousById.get(key.id);
      if (!previous) {
        return {
          config: key,
          state: {
            id: key.id,
            enabled: key.enabled,
            consecutiveFailures: 0,
            totalRequests: 0,
            totalSuccesses: 0,
            totalFailures: 0
          }
        };
      }

      return {
        config: key,
        state: {
          ...previous.state,
          enabled: key.enabled
        }
      };
    });

    this.cursor = -1;
  }

  getNextKey(excludeIds: Set<string>): TavilyKeyConfig {
    if (this.entries.length === 0) {
      throw new NoHealthyKeyError();
    }

    const now = Date.now();
    const total = this.entries.length;

    for (let offset = 1; offset <= total; offset += 1) {
      const index = (this.cursor + offset) % total;
      const entry = this.entries[index];

      if (excludeIds.has(entry.config.id)) {
        continue;
      }

      if (!entry.state.enabled) {
        continue;
      }

      if (entry.state.cooldownUntil && entry.state.cooldownUntil > now) {
        continue;
      }

      this.cursor = index;
      entry.state.lastUsedAt = now;
      entry.state.totalRequests += 1;
      return entry.config;
    }

    throw new NoHealthyKeyError();
  }

  recordSuccess(keyId: string): void {
    const entry = this.requireEntry(keyId);
    entry.state.consecutiveFailures = 0;
    entry.state.cooldownUntil = undefined;
    entry.state.lastErrorCode = undefined;
    entry.state.totalSuccesses += 1;
  }

  recordRequestError(keyId: string, statusCode?: number): void {
    const entry = this.requireEntry(keyId);
    entry.state.lastErrorCode = statusCode;
  }

  recordFailure(keyId: string, kind: FailureKind, statusCode?: number): void {
    const entry = this.requireEntry(keyId);
    entry.state.totalFailures += 1;
    entry.state.lastErrorCode = statusCode;
    entry.state.consecutiveFailures += 1;

    if (kind === "auth") {
      entry.state.enabled = false;
      return;
    }

    const baseCooldown =
      kind === "rate_limit" ? this.config.cooldown429Ms : this.config.cooldown5xxMs;
    const multiplier = Math.min(2 ** Math.max(entry.state.consecutiveFailures - 1, 0), 8);
    entry.state.cooldownUntil = Date.now() + baseCooldown * multiplier;
  }

  getHealthSummary(): HealthSummary {
    const now = Date.now();
    const availableKeys = this.entries.filter(
      (entry) =>
        entry.state.enabled && (!entry.state.cooldownUntil || entry.state.cooldownUntil <= now)
    ).length;

    return {
      totalKeys: this.entries.length,
      availableKeys
    };
  }

  getRuntimeStates(): KeyRuntimeState[] {
    return this.entries.map((entry) => ({ ...entry.state }));
  }

  private requireEntry(keyId: string): KeyEntry {
    const entry = this.entries.find((candidate) => candidate.config.id === keyId);
    if (!entry) {
      throw new Error(`Unknown Tavily key '${keyId}'.`);
    }
    return entry;
  }
}
