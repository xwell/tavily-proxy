import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import * as z from "zod";
import { formatCrawlResults, formatExtractResults, formatMapResults, formatResearchResults, formatSearchResults } from "./format.js";
import { TavilyClient, TavilyApiError, type TavilyRequestContext } from "./tavily.js";

export interface ToolObserver extends TavilyRequestContext {
  onResult?: (result: { outcome: "success" | "error"; statusCode?: number; message?: string }) => void;
}

export function createMcpServer(tavilyClient: TavilyClient, observer?: ToolObserver): McpServer {
  const server = new McpServer(
    {
      name: "tavily-mcp-proxy",
      version: "0.1.0"
    },
    {
      capabilities: {
        logging: {}
      }
    }
  );

  server.registerTool(
    "tavily_search",
    {
      description:
        "Search the web for current information on any topic. Use for news, facts, or data beyond your knowledge cutoff.",
      inputSchema: {
        query: z.string().describe("Search query"),
        search_depth: z.enum(["basic", "advanced", "fast", "ultra-fast"]).optional(),
        topic: z.enum(["general"]).optional(),
        time_range: z.enum(["day", "week", "month", "year"]).optional(),
        start_date: z.string().optional(),
        end_date: z.string().optional(),
        max_results: z.number().min(1).max(20).optional(),
        include_images: z.boolean().optional(),
        include_image_descriptions: z.boolean().optional(),
        include_raw_content: z.boolean().optional(),
        include_domains: z.array(z.string()).optional(),
        exclude_domains: z.array(z.string()).optional(),
        country: z.string().optional(),
        include_favicon: z.boolean().optional()
      }
    },
    async (args) => {
      try {
        if (args.country) {
          args.topic = "general";
        }

        const response = await tavilyClient.search(args, observer);
        observer?.onResult?.({ outcome: "success" });
        return {
          content: [
            {
              type: "text",
              text: formatSearchResults(response)
            }
          ]
        };
      } catch (error) {
        observer?.onResult?.(mapObserverError(error));
        return mapToolError(error);
      }
    }
  );

  server.registerTool(
    "tavily_extract",
    {
      description: "Extract content from URLs. Returns raw page content in markdown or text format.",
      inputSchema: {
        urls: z.array(z.string()).describe("List of URLs to extract content from"),
        extract_depth: z.enum(["basic", "advanced"]).optional(),
        include_images: z.boolean().optional(),
        format: z.enum(["markdown", "text"]).optional(),
        include_favicon: z.boolean().optional(),
        query: z.string().optional()
      }
    },
    async (args) => {
      try {
        const response = await tavilyClient.extract(args, observer);
        observer?.onResult?.({ outcome: "success" });
        return {
          content: [
            {
              type: "text",
              text: formatExtractResults(response)
            }
          ]
        };
      } catch (error) {
        observer?.onResult?.(mapObserverError(error));
        return mapToolError(error);
      }
    }
  );

  server.registerTool(
    "tavily_crawl",
    {
      description:
        "Crawl a website starting from a URL. Extracts content from pages with configurable depth and breadth.",
      inputSchema: {
        url: z.string(),
        max_depth: z.number().int().min(1).optional(),
        max_breadth: z.number().int().min(1).optional(),
        limit: z.number().int().min(1).optional(),
        instructions: z.string().optional(),
        select_paths: z.array(z.string()).optional(),
        select_domains: z.array(z.string()).optional(),
        allow_external: z.boolean().optional(),
        extract_depth: z.enum(["basic", "advanced"]).optional(),
        format: z.enum(["markdown", "text"]).optional(),
        include_favicon: z.boolean().optional()
      }
    },
    async (args) => {
      try {
        const response = await tavilyClient.crawl(
          {
          ...args,
          chunks_per_source: 3
          },
          observer
        );
        observer?.onResult?.({ outcome: "success" });
        return {
          content: [
            {
              type: "text",
              text: formatCrawlResults(response)
            }
          ]
        };
      } catch (error) {
        observer?.onResult?.(mapObserverError(error));
        return mapToolError(error);
      }
    }
  );

  server.registerTool(
    "tavily_map",
    {
      description: "Map a website's structure. Returns a list of URLs found starting from the base URL.",
      inputSchema: {
        url: z.string(),
        max_depth: z.number().int().min(1).optional(),
        max_breadth: z.number().int().min(1).optional(),
        limit: z.number().int().min(1).optional(),
        instructions: z.string().optional(),
        select_paths: z.array(z.string()).optional(),
        select_domains: z.array(z.string()).optional(),
        allow_external: z.boolean().optional()
      }
    },
    async (args) => {
      try {
        const response = await tavilyClient.map(args, observer);
        observer?.onResult?.({ outcome: "success" });
        return {
          content: [
            {
              type: "text",
              text: formatMapResults(response)
            }
          ]
        };
      } catch (error) {
        observer?.onResult?.(mapObserverError(error));
        return mapToolError(error);
      }
    }
  );

  server.registerTool(
    "tavily_research",
    {
      description:
        "Perform comprehensive research on a given topic or question. Returns a detailed response based on the research findings.",
      inputSchema: {
        input: z.string(),
        model: z.enum(["mini", "pro", "auto"]).optional()
      }
    },
    async (args) => {
      try {
        const response = await tavilyClient.research(args, observer);
        if (response.error) {
          observer?.onResult?.({
            outcome: "error",
            message: response.error
          });
          return {
            content: [
              {
                type: "text",
                text: formatResearchResults(response)
              }
            ],
            isError: true
          };
        }

        observer?.onResult?.({ outcome: "success" });
        return {
          content: [
            {
              type: "text",
              text: formatResearchResults(response)
            }
          ]
        };
      } catch (error) {
        observer?.onResult?.(mapObserverError(error));
        return mapToolError(error);
      }
    }
  );

  return server;
}

function mapToolError(error: unknown) {
  if (error instanceof TavilyApiError) {
    return {
      content: [
        {
          type: "text" as const,
          text: error.message
        }
      ],
      isError: true
    };
  }

  const message = error instanceof Error ? error.message : "Unknown internal error";
  return {
    content: [
      {
        type: "text" as const,
        text: message
      }
    ],
    isError: true
  };
}

function mapObserverError(error: unknown): { outcome: "error"; statusCode?: number; message?: string } {
  if (error instanceof TavilyApiError) {
    return {
      outcome: "error",
      statusCode: error.statusCode,
      message: error.message
    };
  }

  return {
    outcome: "error",
    message: error instanceof Error ? error.message : "Unknown internal error"
  };
}
