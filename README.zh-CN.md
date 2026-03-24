# Tavily MCP Proxy 中文说明

[English README](./README.md) | [中文设计文档](./docs/DESIGN.zh-CN.md)

`tavily-mcp-proxy` 是一个 Tavily 的 HTTP MCP 代理，目标是把多个 Tavily API Key 聚合成一个对 MCP 客户端透明的统一入口。

当前能力：

- 支持多个 Tavily API Key
- round-robin 轮询调度
- 对 `401`、`429`、超时、`5xx` 自动切换
- 提供团队访问令牌
- 兼容新版 `streamable HTTP` MCP
- 兼容旧版 `HTTP + SSE` MCP 客户端
- 提供 `/health`、`/metrics`、`/admin/keys` 等运维接口

## 适用场景

- 在本地给 Chatbox、Cursor、Claude Code 等客户端提供 Tavily MCP 能力
- 给小团队提供一个统一的 Tavily MCP 网关
- 在多个免费 Key 或多个业务 Key 间做故障切换与配额缓冲

## 主要接口

- `POST /mcp`
  - 新版 `streamable HTTP` MCP 入口

- `GET /mcp`
  - 旧版 SSE 握手入口

- `POST /messages?sessionId=...`
  - 旧版 SSE 消息入口

- `GET /sse`
  - 旧版 SSE 握手别名

- `GET /health`
  - 健康检查

- `GET /metrics`
  - Prometheus 指标

- `GET /admin/keys`
  - 查看 Key 运行时状态

- `POST /admin/keys/reload`
  - 重载 Key 配置

## 认证方式

支持以下几种方式：

### Header 方式

```text
Authorization: Bearer <team-token>
```

或：

```text
Authorization: <team-token>
```

### URL 查询参数方式

适合 SSE 客户端在握手阶段不稳定传递 Header 的场景：

```text
http://<host>:<port>/mcp?token=<team-token>
```

也支持：

- `access_token`
- `authorization`
- `api_key`

## 配置

先复制示例配置：

```bash
cp .env.example .env
cp keys.example.json keys.json
```

然后编辑 `.env` 与 `keys.json`。

### Key 配置方式

二选一：

- `TAVILY_KEYS`
- `KEYS_FILE`

`keys.json` 格式：

```json
[
  {
    "id": "free-1",
    "apiKey": "tvly-your-first-key",
    "enabled": true
  },
  {
    "id": "free-2",
    "apiKey": "tvly-your-second-key",
    "enabled": true
  }
]
```

### 关键环境变量

- `HOST`
- `PORT`
- `MCP_PATH`
- `TEAM_TOKENS`
- `ADMIN_TOKENS`
- `REQUEST_TIMEOUT_MS`
- `MAX_ATTEMPTS_PER_REQUEST`
- `COOLDOWN_429_MS`
- `COOLDOWN_5XX_MS`
- `DEFAULT_PARAMETERS`

## 本地运行

```bash
npm install
npm test
npm run build
npm start
```

## Docker 运行

```bash
cp .env.example .env
cp keys.example.json keys.json
docker compose up --build -d
```

## systemd 运行示例

如果你想把它托管成常驻服务，可以用：

```bash
systemd-run \
  --unit=tavily-proxy \
  --property=WorkingDirectory=/path/to/tavily-proxy \
  --property=Restart=always \
  --setenv=KEYS_FILE=/path/to/tavily-proxy/keys.json \
  /path/to/node /path/to/tavily-proxy/dist/index.js
```

查看状态：

```bash
systemctl status tavily-proxy.service --no-pager
journalctl -u tavily-proxy.service -f
```

## Chatbox 配置建议

对于 Chatbox 这类 `远程 (http/sse)` 客户端，优先建议使用 URL 带 token：

```text
http://127.0.0.1:46599/mcp?token=<team-token>
```

如果客户端能稳定发送 Header，也可以使用：

```text
URL: http://127.0.0.1:46599/mcp
Header: Authorization: Bearer <team-token>
```

## 支持的 Tavily 工具

- `tavily_search`
- `tavily_extract`
- `tavily_crawl`
- `tavily_map`
- `tavily_research`

## 行为说明

- `401`
  - 该 Key 会被禁用，直到配置重载

- `429`
  - 该 Key 进入 cooldown
  - 请求自动切到下一个 Key

- 业务参数错误
  - 例如 Tavily 上游返回 `400`
  - 代理不重试，直接返回错误

- `country` 参数兼容
  - 常见代码如 `US`、`UK`、`CN` 会自动转成国家全称
  - 无法识别的值会被移除，避免无意义的 Tavily `400`

## 可观测性

### `/health`

返回：

```json
{
  "status": "ok",
  "totalKeys": 2,
  "availableKeys": 2
}
```

### 审计日志

日志为 JSON，包含：

- `tool`
- `actor`
- `keyId`
- `outcome`
- `statusCode`
- `durationMs`
- `message`

### `/metrics`

用于 Prometheus 采集，包含请求数、时延、Key 健康度等指标。

## 验证

```bash
npm test
npm run build
curl http://127.0.0.1:<port>/health
```

## 进一步阅读

- [中文设计文档](./docs/DESIGN.zh-CN.md)
- [English README](./README.md)
