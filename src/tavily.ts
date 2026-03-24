import type {
  EndpointName,
  ProxyConfig,
  TavilyCrawlResponse,
  TavilyExtractResponse,
  TavilyKeyConfig,
  TavilyMapResponse,
  TavilyResearchResponse,
  TavilyResponse,
  ToolName
} from "./types.js";
import { KeyPool, NoHealthyKeyError } from "./keyPool.js";
import { normalizeCountryValue } from "./searchNormalization.js";

const BASE_URLS: Record<EndpointName, string> = {
  search: "https://api.tavily.com/search",
  extract: "https://api.tavily.com/extract",
  crawl: "https://api.tavily.com/crawl",
  map: "https://api.tavily.com/map",
  research: "https://api.tavily.com/research"
};

const DOCS_URLS: Record<EndpointName, string> = {
  search: "https://docs.tavily.com/documentation/api-reference/endpoint/search",
  extract: "https://docs.tavily.com/documentation/api-reference/endpoint/extract",
  crawl: "https://docs.tavily.com/documentation/api-reference/endpoint/crawl",
  map: "https://docs.tavily.com/documentation/api-reference/endpoint/map",
  research: "https://docs.tavily.com/documentation/api-reference/endpoint/research"
};

type FailureClassification =
  | { retryable: true; kind: "auth" | "rate_limit" | "transient" }
  | { retryable: false; kind: "request" };

export class TavilyApiError extends Error {
  constructor(
    message: string,
    readonly statusCode?: number,
    readonly endpoint?: EndpointName,
    readonly docsUrl?: string
  ) {
    super(message);
    this.name = "TavilyApiError";
  }
}

export interface TavilyClientOptions {
  config: ProxyConfig;
  keyPool: KeyPool;
}

export interface TavilyRequestContext {
  onKeySelected?: (keyId: string) => void;
}

export class TavilyClient {
  constructor(private readonly options: TavilyClientOptions) {}

  async search(params: Record<string, unknown>, context?: TavilyRequestContext) {
    return this.executeWithFailover<TavilyResponse>("tavily_search", "search", context, async (key) => {
      const merged = this.applySearchDefaults(params, key.apiKey);
      return this.postJson<TavilyResponse>("search", merged, key);
    });
  }

  async extract(params: Record<string, unknown>, context?: TavilyRequestContext) {
    return this.executeWithFailover<TavilyExtractResponse>(
      "tavily_extract",
      "extract",
      context,
      async (key) => this.postJson<TavilyExtractResponse>("extract", { ...params, api_key: key.apiKey }, key)
    );
  }

  async crawl(params: Record<string, unknown>, context?: TavilyRequestContext) {
    return this.executeWithFailover<TavilyCrawlResponse>("tavily_crawl", "crawl", context, async (key) =>
      this.postJson<TavilyCrawlResponse>("crawl", { ...params, api_key: key.apiKey }, key)
    );
  }

  async map(params: Record<string, unknown>, context?: TavilyRequestContext) {
    return this.executeWithFailover<TavilyMapResponse>("tavily_map", "map", context, async (key) =>
      this.postJson<TavilyMapResponse>("map", { ...params, api_key: key.apiKey }, key)
    );
  }

  async research(params: Record<string, unknown>, context?: TavilyRequestContext) {
    return this.executeWithFailover<TavilyResearchResponse>(
      "tavily_research",
      "research",
      context,
      async (key) => this.runResearch(params, key)
    );
  }

  private applySearchDefaults(params: Record<string, unknown>, apiKey: string): Record<string, unknown> {
    const normalizedCountry = normalizeCountryValue(params.country);
    const merged: Record<string, unknown> = {
      ...this.options.config.defaultParameters,
      query: params.query,
      search_depth: params.search_depth,
      topic: params.topic,
      time_range: params.time_range,
      max_results: params.max_results,
      include_images: params.include_images,
      include_image_descriptions: params.include_image_descriptions,
      include_raw_content: params.include_raw_content,
      include_domains: Array.isArray(params.include_domains) ? params.include_domains : [],
      exclude_domains: Array.isArray(params.exclude_domains) ? params.exclude_domains : [],
      country: normalizedCountry,
      include_favicon: params.include_favicon,
      start_date: params.start_date,
      end_date: params.end_date,
      api_key: apiKey
    };

    if ((merged.start_date || merged.end_date) && merged.time_range) {
      merged.time_range = undefined;
    }

    return Object.fromEntries(
      Object.entries(merged).filter(([, value]) => {
        if (value === "" || value === null || value === undefined) {
          return false;
        }
        if (Array.isArray(value) && value.length === 0) {
          return false;
        }
        return true;
      })
    );
  }

  private async executeWithFailover<T>(
    tool: ToolName,
    endpoint: EndpointName,
    context: TavilyRequestContext | undefined,
    action: (key: TavilyKeyConfig) => Promise<T>
  ): Promise<T> {
    const attemptedIds = new Set<string>();
    let lastError: Error | undefined;

    for (let attempt = 0; attempt < this.options.config.maxAttemptsPerRequest; attempt += 1) {
      let key: TavilyKeyConfig;
      try {
        key = this.options.keyPool.getNextKey(attemptedIds);
      } catch (error) {
        if (error instanceof NoHealthyKeyError) {
          if (lastError) {
            throw lastError;
          }
          throw new TavilyApiError("No healthy Tavily key available.");
        }
        throw error;
      }

      attemptedIds.add(key.id);
      context?.onKeySelected?.(key.id);

      try {
        const result = await action(key);
        this.options.keyPool.recordSuccess(key.id);
        return result;
      } catch (error) {
        const mapped = this.normalizeError(error, endpoint);
        const classification = this.classifyError(mapped);

        if (!classification.retryable) {
          this.options.keyPool.recordRequestError(key.id, mapped.statusCode);
          throw mapped;
        }

        this.options.keyPool.recordFailure(key.id, classification.kind, mapped.statusCode);
        lastError = mapped;
      }
    }

    throw lastError || new TavilyApiError(`Tavily ${tool} failed.`);
  }

  private classifyError(error: TavilyApiError): FailureClassification {
    if (error.statusCode === 401) {
      return { retryable: true, kind: "auth" };
    }
    if (error.statusCode === 429) {
      return { retryable: true, kind: "rate_limit" };
    }
    if (!error.statusCode || error.statusCode === 408 || error.statusCode >= 500) {
      return { retryable: true, kind: "transient" };
    }
    return { retryable: false, kind: "request" };
  }

  private normalizeError(error: unknown, endpoint: EndpointName): TavilyApiError {
    if (error instanceof TavilyApiError) {
      return error;
    }

    if (error instanceof Error) {
      return new TavilyApiError(error.message, undefined, endpoint, DOCS_URLS[endpoint]);
    }

    return new TavilyApiError("Unknown Tavily API error.", undefined, endpoint, DOCS_URLS[endpoint]);
  }

  private async postJson<T>(
    endpoint: EndpointName,
    payload: Record<string, unknown>,
    key: TavilyKeyConfig
  ): Promise<T> {
    const response = await fetch(BASE_URLS[endpoint], {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        Authorization: `Bearer ${key.apiKey}`,
        "X-Client-Source": "MCP"
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(this.options.config.requestTimeoutMs)
    });

    if (!response.ok) {
      throw await this.buildApiError(response, endpoint);
    }

    return (await response.json()) as T;
  }

  private async runResearch(
    params: Record<string, unknown>,
    key: TavilyKeyConfig
  ): Promise<TavilyResearchResponse> {
    const initial = await this.postJson<TavilyResearchResponse>(
      "research",
      {
        input: params.input,
        model: params.model || "auto",
        api_key: key.apiKey
      },
      key
    );

    if (!initial.request_id) {
      return { error: `No request_id returned from research endpoint. Documentation: ${DOCS_URLS.research}` };
    }

    const maxPollDuration = params.model === "mini" ? 300_000 : 900_000;
    let pollInterval = 2_000;
    let totalElapsed = 0;

    while (totalElapsed < maxPollDuration) {
      await new Promise((resolve) => setTimeout(resolve, pollInterval));
      totalElapsed += pollInterval;

      const response = await fetch(`${BASE_URLS.research}/${initial.request_id}`, {
        method: "GET",
        headers: {
          accept: "application/json",
          Authorization: `Bearer ${key.apiKey}`,
          "X-Client-Source": "MCP"
        },
        signal: AbortSignal.timeout(this.options.config.requestTimeoutMs)
      });

      if (!response.ok) {
        throw await this.buildApiError(response, "research");
      }

      const data = (await response.json()) as TavilyResearchResponse;
      if (data.status === "completed") {
        return {
          content: data.content || ""
        };
      }
      if (data.status === "failed") {
        return { error: `Research task failed. Documentation: ${DOCS_URLS.research}` };
      }

      pollInterval = Math.min(Math.floor(pollInterval * 1.5), 10_000);
    }

    return { error: `Research task timed out. Documentation: ${DOCS_URLS.research}` };
  }

  private async buildApiError(response: Response, endpoint: EndpointName): Promise<TavilyApiError> {
    const docsUrl = DOCS_URLS[endpoint];
    let detail = response.statusText || "Unknown error";

    try {
      const data = (await response.json()) as { detail?: unknown; message?: unknown };
      const candidate = data.detail ?? data.message ?? data;
      detail = typeof candidate === "string" ? candidate : JSON.stringify(candidate);
    } catch {
      try {
        detail = await response.text();
      } catch {
        detail = response.statusText || "Unknown error";
      }
    }

    return new TavilyApiError(`Tavily API error: ${detail}\nDocumentation: ${docsUrl}`, response.status, endpoint, docsUrl);
  }
}
