# Tavily MCP Proxy 设计文档

## 1. 项目概述

`tavily-mcp-proxy` 是一个面向 MCP 客户端的 HTTP 代理服务，位于 MCP 客户端与 Tavily API 之间。它的核心目标是：

- 对外保持 Tavily 官方 MCP 工具接口兼容
- 对内把单一 Tavily API Key 扩展为多 Key 池
- 在 Key 超限、失效、网络错误等场景下自动切换
- 为团队共享场景提供统一鉴权、运维入口和可观测性

本项目当前已经实现并验证的能力：

- 支持 `streamable HTTP` MCP
- 兼容旧版 `HTTP + SSE` MCP 客户端
- 支持多个 Tavily API Key 的轮询与失败切换
- 支持团队访问令牌、管理接口、Prometheus 指标
- 支持 Chatbox 一类 SSE 握手阶段不稳定传递 Header 的客户端

## 2. 设计目标

### 2.1 功能目标

- 提供与官方 Tavily MCP 接近的工具集合
- 在不改客户端 Prompt 和工具调用方式的前提下替换上游
- 提升 Tavily API Key 的整体可用额度与可用性
- 支持个人或小团队共享使用

### 2.2 非功能目标

- 尽量少依赖外部基础设施
- 配置简单，支持环境变量或 JSON 文件装载
- 可通过日志和指标快速排查问题
- 当上游 Tavily 参数错误时，保持透明，不做过度“魔改”

## 3. 总体架构

整体链路如下：

```text
MCP Client
  -> tavily-mcp-proxy
      -> MCP transport compatibility layer
      -> team/admin auth
      -> audit + metrics
      -> key pool + scheduler
      -> Tavily API
```

### 3.1 模块划分

- `src/index.ts`
  - 进程入口
  - 加载配置
  - 启动 HTTP 服务
  - 处理关闭事件

- `src/app.ts`
  - Express/MCP 路由层
  - 认证逻辑
  - `streamable HTTP` 与 `SSE` 双 transport 接入
  - audit 记录
  - `/health`、`/metrics`、`/admin/*` 管理接口

- `src/mcpServer.ts`
  - MCP 工具注册
  - 工具输入 schema
  - 工具结果格式化与错误映射

- `src/tavily.ts`
  - Tavily HTTP API 客户端
  - 请求封装
  - 多 Key 尝试逻辑
  - 上游错误分类与重试策略

- `src/keyPool.ts`
  - Key 池状态管理
  - 轮询调度
  - cooldown、禁用、成功/失败状态更新

- `src/config.ts`
  - 配置装载与校验

- `src/mcpAudit.ts`
  - 把 MCP 协议消息分类成可读的审计方法名

- `src/searchNormalization.ts`
  - 搜索参数兼容层
  - 当前主要处理 `country` 的常见缩写和 ISO 码

- `src/metrics.ts`
  - Prometheus 指标注册与导出

## 4. 对外接口设计

### 4.1 MCP 入口

- `POST /mcp`
  - 新版 `streamable HTTP` MCP 入口

- `GET /mcp`
  - 旧版 `HTTP + SSE` 握手入口

- `POST /messages?sessionId=...`
  - 旧版 `HTTP + SSE` 消息入口

- `GET /sse`
  - `GET /mcp` 的别名

### 4.2 管理与运维接口

- `GET /health`
  - 返回当前可用 Key 摘要

- `GET /metrics`
  - Prometheus 指标

- `GET /admin/keys`
  - 返回 Key 运行时状态
  - 不返回明文 API Key

- `POST /admin/keys/reload`
  - 重新从环境变量或 `keys.json` 载入 Key

## 5. 认证设计

### 5.1 团队令牌

服务使用团队访问令牌保护 `/mcp` 与 SSE 路由，令牌来源：

- `TEAM_TOKENS`
- `ADMIN_TOKENS`

### 5.2 支持的认证方式

考虑不同 MCP 客户端对 Header 处理行为不一致，当前支持以下形式：

- Header 形式
  - `Authorization: Bearer <token>`
  - `Authorization: <token>`

- URL 查询参数形式
  - `?token=<token>`
  - `?access_token=<token>`
  - `?authorization=<token>`
  - `?api_key=<token>`

### 5.3 SSE 客户端兼容

部分客户端在 SSE 握手阶段不会发送自定义 Header，因此服务支持：

- SSE `GET /mcp` 从 URL 查询参数读取 token
- SSE `POST /messages` 在 Header 缺失时回退到 `sessionId -> actor` 的会话绑定

这使得 Chatbox 这类“远程 (http/sse)”客户端可以稳定接入。

## 6. 多 Key 调度设计

### 6.1 数据结构

每个 Key 分为两部分：

- 静态配置
  - `id`
  - `apiKey`
  - `enabled`

- 运行时状态
  - `enabled`
  - `cooldownUntil`
  - `consecutiveFailures`
  - `lastUsedAt`
  - `lastErrorCode`
  - `totalRequests`
  - `totalSuccesses`
  - `totalFailures`

### 6.2 调度算法

当前策略为：

- round-robin 轮询
- 跳过：
  - 已禁用 Key
  - 正在 cooldown 的 Key
  - 当前请求中已经尝试过的 Key

### 6.3 错误分类与处理

- `401`
  - 视为认证失败
  - 该 Key 被禁用
  - 不再参与调度，直到 reload

- `429`
  - 视为额度或频率限制
  - 该 Key 进入 cooldown
  - 请求切换到下一个 Key

- `408` / `5xx` / 网络异常
  - 视为瞬时错误
  - 进入指数退避 cooldown

- `4xx` 业务错误
  - 例如参数不合法
  - 不重试
  - 直接返回给客户端

### 6.4 研究接口特殊规则

`tavily_research` 采用“创建任务 + 轮询结果”的模式。为了避免跨 Key 查询失败，创建和轮询必须绑定同一个 Key。

## 7. 请求处理流程

### 7.1 Streamable HTTP 请求流程

```text
POST /mcp
  -> 鉴权
  -> classifyMcpOperation
  -> 创建 StreamableHTTP transport
  -> 创建 McpServer
  -> 工具被调用时进入 TavilyClient
  -> KeyPool 选择 Key
  -> 请求 Tavily API
  -> 记录 audit + metrics
```

### 7.2 SSE 请求流程

```text
GET /mcp
  -> 鉴权（Header 或 query token）
  -> 建立 SSE transport
  -> 生成 sessionId
  -> 缓存 session actor

POST /messages?sessionId=...
  -> 优先 Header 鉴权
  -> 若 Header 缺失则使用 session actor 回退
  -> 处理 MCP JSON-RPC 消息
  -> 记录 audit + metrics
```

## 8. 参数兼容策略

### 8.1 `country` 兼容

Tavily 要求 `country` 为英文国家全称。很多客户端或模型会生成以下值：

- `US`
- `USA`
- `UK`
- `CN`
- `JP`

当前代理会做一层归一化：

- `us` -> `United States`
- `uk` -> `United Kingdom`
- `cn` -> `China`
- 常见国家代码和缩写映射为国家全称
- 若无法识别，例如 `ZZ`，则直接移除 `country` 字段，而不是继续发送无效值

这样可以减少 Tavily 上游的 `400 Invalid country`。

## 9. 审计与可观测性

### 9.1 Audit 日志

每次 MCP 调用会输出一条 JSON 日志，包含：

- `tool`
- `actor`
- `keyId`
- `outcome`
- `statusCode`
- `durationMs`
- `message`

当前协议层方法名会被识别为：

- `mcp_initialize`
- `mcp_ping`
- `mcp_tools_list`
- `mcp_resources_list`
- `mcp_prompts_list`
- `mcp_notifications_initialized`
- `mcp_unknown`

### 9.2 Metrics

当前指标包括：

- `tavily_proxy_requests_total`
- `tavily_proxy_key_requests_total`
- `tavily_proxy_request_duration_ms`
- `tavily_proxy_key_healthy`

### 9.3 健康检查

`/health` 返回：

- `totalKeys`
- `availableKeys`

当 `availableKeys = 0` 时返回 `503`。

## 10. 配置设计

关键配置项如下：

- `HOST`
- `PORT`
- `MCP_PATH`
- `TEAM_TOKENS`
- `ADMIN_TOKENS`
- `TAVILY_KEYS`
- `KEYS_FILE`
- `REQUEST_TIMEOUT_MS`
- `MAX_ATTEMPTS_PER_REQUEST`
- `COOLDOWN_429_MS`
- `COOLDOWN_5XX_MS`
- `DEFAULT_PARAMETERS`

支持两种 Key 配置方式：

- `TAVILY_KEYS`：JSON 字符串
- `KEYS_FILE`：JSON 文件路径

## 11. 部署与运行

当前实现适合：

- 本机开发运行
- 小团队共享内网服务
- 单机 systemd 管理
- Docker 容器运行

当前项目内已经提供：

- `Dockerfile`
- `docker-compose.yml`
- `.env.example`
- `keys.example.json`

## 12. 当前实现的边界与限制

- 未实现多租户隔离
- 未实现每个团队 token 的独立配额管理
- 未实现数据库持久化
- 当前默认调度是轮询，不支持加权调度
- 旧 SSE transport 主要用于兼容旧客户端，不建议作为长期主协议
- 审计日志目前只记录协议方法和结果，不记录完整请求体，属于有意设计

## 13. 后续可演进方向

- 增加每个团队 token 的 rate limit
- 增加 token -> key group 映射，实现租户隔离
- 增加更细粒度的 Tavily 请求分类指标
- 增加管理接口的只读 dashboard
- 增加对 `country` 之外更多搜索参数的兼容归一化
- 增加配置热更新而不依赖进程级 reload

## 14. 结论

这个项目本质上是一个“兼容官方 Tavily MCP 工具接口的多 Key HTTP 网关”。它通过 transport 兼容层、KeyPool、TavilyClient、审计与指标模块，把单 Key Tavily MCP 扩展成了适合共享使用、可观测、可维护的代理服务。

对于当前目标场景，这个设计已经满足：

- MCP 客户端可直接接入
- Tavily 多 Key 可轮询与容错
- SSE 与 HTTP 双 transport 兼容
- 运行状态可观察
- 错误可追踪，且能区分客户端参数错误与代理自身故障
