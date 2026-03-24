import client from "prom-client";
import type { KeyPool } from "./keyPool.js";

export class Metrics {
  readonly registry = new client.Registry();
  readonly requestCounter: client.Counter<"tool" | "outcome">;
  readonly keyRequestCounter: client.Counter<"tool" | "key_id" | "outcome">;
  readonly requestDuration: client.Histogram<"tool" | "outcome">;

  constructor(private readonly keyPool: KeyPool) {
    client.collectDefaultMetrics({ register: this.registry });
    const pool = this.keyPool;

    this.requestCounter = new client.Counter({
      name: "tavily_proxy_requests_total",
      help: "Total number of proxy requests by tool and outcome",
      labelNames: ["tool", "outcome"],
      registers: [this.registry]
    });

    this.keyRequestCounter = new client.Counter({
      name: "tavily_proxy_key_requests_total",
      help: "Total number of Tavily key selections by tool and outcome",
      labelNames: ["tool", "key_id", "outcome"],
      registers: [this.registry]
    });

    this.requestDuration = new client.Histogram({
      name: "tavily_proxy_request_duration_ms",
      help: "Proxy request duration in milliseconds",
      labelNames: ["tool", "outcome"],
      buckets: [50, 100, 250, 500, 1_000, 2_000, 5_000, 10_000, 30_000],
      registers: [this.registry]
    });

    new client.Gauge({
      name: "tavily_proxy_key_healthy",
      help: "Whether a Tavily key is currently healthy and available",
      labelNames: ["key_id"],
      registers: [this.registry],
      collect() {
        const now = Date.now();
        this.reset();
        for (const state of pool.getRuntimeStates()) {
          const healthy = state.enabled && (!state.cooldownUntil || state.cooldownUntil <= now) ? 1 : 0;
          this.set({ key_id: state.id }, healthy);
        }
      }
    });
  }
}
