import type {
  TavilyCrawlResponse,
  TavilyExtractResponse,
  TavilyMapResponse,
  TavilyResearchResponse,
  TavilyResponse
} from "./types.js";

export function formatSearchResults(response: TavilyResponse): string {
  const output: string[] = [];

  if (response.answer) {
    output.push(`Answer: ${response.answer}`);
  }

  output.push("Detailed Results:");
  response.results.forEach((result) => {
    output.push(`\nTitle: ${result.title}`);
    output.push(`URL: ${result.url}`);
    output.push(`Content: ${result.content}`);
    if (result.raw_content) {
      output.push(`Raw Content: ${result.raw_content}`);
    }
    if (result.favicon) {
      output.push(`Favicon: ${result.favicon}`);
    }
  });

  if (response.images && response.images.length > 0) {
    output.push("\nImages:");
    response.images.forEach((image, index) => {
      if (typeof image === "string") {
        output.push(`\n[${index + 1}] URL: ${image}`);
      } else {
        output.push(`\n[${index + 1}] URL: ${image.url}`);
        if (image.description) {
          output.push(`   Description: ${image.description}`);
        }
      }
    });
  }

  return output.join("\n");
}

export function formatExtractResults(response: TavilyExtractResponse): string {
  const output: string[] = ["Extract Results:"];

  response.results.forEach((result, index) => {
    output.push(`\n[${index + 1}] URL: ${result.url}`);
    output.push(`Content: ${result.raw_content}`);
    if (result.favicon) {
      output.push(`Favicon: ${result.favicon}`);
    }
    if (result.images && result.images.length > 0) {
      output.push(`Images: ${result.images.join(", ")}`);
    }
  });

  if (response.failed_results && response.failed_results.length > 0) {
    output.push("\nFailed Results:");
    response.failed_results.forEach((result, index) => {
      output.push(`\n[${index + 1}] URL: ${result.url}`);
      output.push(`Error: ${result.error}`);
    });
  }

  return output.join("\n");
}

export function formatCrawlResults(response: TavilyCrawlResponse): string {
  const output: string[] = ["Crawl Results:", `Base URL: ${response.base_url}`, "\nCrawled Pages:"];

  response.results.forEach((page, index) => {
    output.push(`\n[${index + 1}] URL: ${page.url}`);
    if (page.raw_content) {
      const preview =
        page.raw_content.length > 200 ? `${page.raw_content.slice(0, 200)}...` : page.raw_content;
      output.push(`Content: ${preview}`);
    }
    if (page.favicon) {
      output.push(`Favicon: ${page.favicon}`);
    }
  });

  return output.join("\n");
}

export function formatMapResults(response: TavilyMapResponse): string {
  const output: string[] = ["Site Map Results:", `Base URL: ${response.base_url}`, "\nMapped Pages:"];

  response.results.forEach((page, index) => {
    output.push(`\n[${index + 1}] URL: ${page}`);
  });

  return output.join("\n");
}

export function formatResearchResults(response: TavilyResearchResponse): string {
  if (response.error) {
    return `Research Error: ${response.error}`;
  }

  return response.content || "Research completed with no content.";
}
