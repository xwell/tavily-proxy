# Tavily MCP Proxy

[中文说明](./README.zh-CN.md) | [中文设计文档](./docs/DESIGN.zh-CN.md)

HTTP MCP proxy for Tavily with:

- multiple Tavily API keys
- round-robin scheduling
- automatic failover on `401`, `429`, timeouts, and `5xx`
- team-token auth in front of the MCP endpoint
- compatibility with both streamable HTTP and deprecated HTTP+SSE MCP clients
- admin endpoints for health, metrics, and key reload
- country normalization for common short codes such as `US`, `UK`, and `CN`
- richer audit classification for MCP protocol traffic

## Endpoints

- `POST /mcp`: streamable HTTP MCP endpoint
- `GET /mcp`: deprecated SSE handshake endpoint for older MCP clients
- `POST /messages?sessionId=...`: deprecated SSE message endpoint
- `GET /sse`: alias for the deprecated SSE handshake
- `GET /health`: health summary
- `GET /metrics`: Prometheus metrics
- `GET /admin/keys`: runtime key status, requires admin bearer token
- `POST /admin/keys/reload`: reload key config from env or file, requires admin bearer token

## Documentation

- Chinese README: [`README.zh-CN.md`](./README.zh-CN.md)
- Chinese design doc: [`docs/DESIGN.zh-CN.md`](./docs/DESIGN.zh-CN.md)

## Configuration

Copy `.env.example` to `.env`, then provide either:

- `TAVILY_KEYS` as JSON
- `KEYS_FILE` pointing to a JSON file with the key array

Key file format:

```json
[
  { "id": "free-1", "apiKey": "tvly-...", "enabled": true },
  { "id": "free-2", "apiKey": "tvly-...", "enabled": true }
]
```

Important env vars:

- `TEAM_TOKENS`: comma-separated or JSON array of bearer tokens accepted on `/mcp`
- `ADMIN_TOKENS`: bearer tokens for admin routes; defaults to `TEAM_TOKENS` when unset
- `DEFAULT_PARAMETERS`: JSON object applied as default Tavily search parameters
- `MAX_ATTEMPTS_PER_REQUEST`: maximum number of distinct keys tried for one request
- `COOLDOWN_429_MS`: cooldown applied to keys that hit upstream rate limits
- `COOLDOWN_5XX_MS`: cooldown applied to keys that hit transient upstream/server errors

## Local Run

```bash
npm install
npm run build
cp .env.example .env
cp keys.example.json keys.json
npm start
```

## Docker

```bash
cp .env.example .env
cp keys.example.json keys.json
docker compose up --build -d
```

## Client Usage

Point your MCP client at `http://<host>:3000/mcp` and make sure it forwards:

```text
Authorization: Bearer <team-token>
```

This proxy also accepts the raw token form below for clients that do not prepend `Bearer`:

```text
Authorization: <team-token>
```

For clients whose SSE handshake does not reliably send custom headers, use a query token instead:

```text
http://<host>:<port>/mcp?token=<team-token>
```

The proxy preserves the official Tavily tool names:

- `tavily_search`
- `tavily_extract`
- `tavily_crawl`
- `tavily_map`
- `tavily_research`

## Verification

```bash
npm test
npm run build
```

## Notes

- `401` disables a key until config is reloaded.
- `429` places a key into cooldown and retries with the next key.
- `research` creation and polling stay pinned to the same Tavily key.
- Admin endpoints never return raw API keys.
- Common `country` short codes are normalized before calling Tavily; unknown codes are dropped.
- Audit logs distinguish common MCP protocol methods instead of collapsing them into `unknown`.
