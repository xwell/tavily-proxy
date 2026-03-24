import assert from "node:assert/strict";
import test from "node:test";
import { classifyMcpOperation } from "./mcpAudit.js";

test("classifyMcpOperation classifies common MCP protocol methods", () => {
  assert.equal(classifyMcpOperation({ method: "initialize" }), "mcp_initialize");
  assert.equal(classifyMcpOperation({ method: "tools/list" }), "mcp_tools_list");
  assert.equal(
    classifyMcpOperation({ method: "notifications/initialized" }),
    "mcp_notifications_initialized"
  );
  assert.equal(
    classifyMcpOperation({
      method: "tools/call",
      params: { name: "tavily_search" }
    }),
    "tavily_search"
  );
  assert.equal(classifyMcpOperation({ method: "weird/custom" }), "mcp_unknown");
});
