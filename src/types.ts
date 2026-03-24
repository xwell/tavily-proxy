export type ToolName =
  | "tavily_search"
  | "tavily_extract"
  | "tavily_crawl"
  | "tavily_map"
  | "tavily_research";

export type MetricToolName =
  | ToolName
  | "mcp_initialize"
  | "mcp_ping"
  | "mcp_tools_list"
  | "mcp_resources_list"
  | "mcp_prompts_list"
  | "mcp_notifications_initialized"
  | "mcp_unknown";

export type EndpointName = "search" | "extract" | "crawl" | "map" | "research";

export interface TavilyKeyConfig {
  id: string;
  apiKey: string;
  enabled: boolean;
}

export interface ProxyConfig {
  host: string;
  port: number;
  mcpPath: string;
  requestTimeoutMs: number;
  maxAttemptsPerRequest: number;
  cooldown429Ms: number;
  cooldown5xxMs: number;
  defaultParameters: Record<string, unknown>;
  teamTokens: string[];
  adminTokens: string[];
  tavilyKeys: TavilyKeyConfig[];
  keysFile?: string;
}

export interface KeyRuntimeState {
  id: string;
  enabled: boolean;
  cooldownUntil?: number;
  consecutiveFailures: number;
  lastUsedAt?: number;
  lastErrorCode?: number;
  totalRequests: number;
  totalSuccesses: number;
  totalFailures: number;
}

export interface TavilyResponse {
  query?: string;
  follow_up_questions?: string[];
  answer?: string;
  images?: Array<
    | string
    | {
        url: string;
        description?: string;
      }
  >;
  results: Array<{
    title: string;
    url: string;
    content: string;
    score?: number;
    published_date?: string;
    raw_content?: string;
    favicon?: string;
  }>;
}

export interface TavilyExtractResponse {
  results: Array<{
    url: string;
    raw_content: string;
    images?: string[];
    favicon?: string;
  }>;
  failed_results?: Array<{
    url: string;
    error: string;
  }>;
  response_time?: number;
}

export interface TavilyCrawlResponse {
  base_url: string;
  results: Array<{
    url: string;
    raw_content: string;
    favicon?: string;
  }>;
  response_time: number;
}

export interface TavilyMapResponse {
  base_url: string;
  results: string[];
  response_time: number;
}

export interface TavilyResearchResponse {
  request_id?: string;
  status?: string;
  content?: string;
  error?: string;
}

export interface HealthSummary {
  totalKeys: number;
  availableKeys: number;
}

export interface AuditEvent {
  tool: MetricToolName;
  keyId?: string;
  actor: string;
  outcome: "success" | "error";
  statusCode?: number;
  durationMs: number;
  message?: string;
}
