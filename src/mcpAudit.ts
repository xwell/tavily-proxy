import type { MetricToolName } from "./types.js";

export function classifyMcpOperation(body: unknown): MetricToolName {
  if (!body || typeof body !== "object") {
    return "mcp_unknown";
  }

  const candidate = body as {
    method?: unknown;
    params?: {
      name?: unknown;
    };
  };

  if (candidate.method === "initialize") {
    return "mcp_initialize";
  }

  if (candidate.method === "ping") {
    return "mcp_ping";
  }

  if (candidate.method === "tools/list") {
    return "mcp_tools_list";
  }

  if (candidate.method === "resources/list") {
    return "mcp_resources_list";
  }

  if (candidate.method === "prompts/list") {
    return "mcp_prompts_list";
  }

  if (candidate.method === "notifications/initialized") {
    return "mcp_notifications_initialized";
  }

  if (candidate.method === "tools/call" && typeof candidate.params?.name === "string") {
    if (
      candidate.params.name === "tavily_search" ||
      candidate.params.name === "tavily_extract" ||
      candidate.params.name === "tavily_crawl" ||
      candidate.params.name === "tavily_map" ||
      candidate.params.name === "tavily_research"
    ) {
      return candidate.params.name;
    }
  }

  return "mcp_unknown";
}
