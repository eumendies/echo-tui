## Context

`echo-tui` 目前通过 `AgentType`（`openai`、`openai-chat`、`anthropic`、`codex`、`fake`）抽象单轮 provider adapter，外层由 `agent-loop-runtime` 统一编排工具循环、流式重试（`runProviderStreamWithRetry`）、上下文压缩（`runCompaction`）和用量记录。

OpenCode Go 订阅中的 `gemini-4-argon` 原生暴露在 `https://opencode.ai/inference/go/google/v1beta`，采用 Google Gemini `v1beta` `generateContent` / `streamGenerateContent` 协议。同时，用户也可能直连 Google AI Studio（`https://generativelanguage.googleapis.com/v1beta`）或其他兼容 Gemini 协议的网关。Gemini 3 / 4 推理模型在多轮工具调用时要求将模型响应 part 上的 `thoughtSignature` 原样回传，否则后续请求会被 API 拒绝。

## Goals / Non-Goals

**Goals:**
- 新增原生 `gemini` provider 适配器（`src/agent/gemini/`），支持 SSE 流式输出、工具定义与调用、图片附件、`thinkingConfig` 推理档位映射、`usageMetadata` 统计以及统一流式重试。
- 新增 `gemini_thinking` transcript extension record，完整保存并回放 Gemini 思考块与工具调用关联的 `thoughtSignature`。
- 新增 `gemini-compatible-api` 与 `opencode-go-gemini` 两个 provider preset，并在 `/config` 模型枚举与 `/status` OpenCode Go 配额查询中打通支持。

**Non-Goals:**
- 不引入 `@google/genai` 第三方 npm 依赖（该包要求 Node >= 22、在当前 CommonJS `tsconfig` 下无顶层 `types`，且自动拼接 `/v1beta` 与已带版本前缀的网关 `baseURL` 冲突）。
- 不实现 Google 服务端内置工具（如 Google Search grounding、远端 code execution）或 Vertex AI IAM 鉴权。

## Decisions

1. **使用轻量内置 `GeminiClient` + Node.js 原生 `fetch` 实现 SSE 流式传输**
   - **理由**：现有 OpenAI / Anthropic 适配器仅使用 SDK 的 HTTP POST + SSE 反序列化能力，请求与事件类型均在 `echo-tui` 内部定义。用内置 `fetch` + SSE 行解析器实现默认 `GeminiClient`，同时保留 `createClient` 依赖注入接口，既与现有测试模式完全一致，又避免了 `@google/genai` 的 Node 版本限制、CommonJS 类型解析问题和多余依赖，且能直接按 `<baseURL>/models/<model>:streamGenerateContent?alt=sse` 精确拼接端点。
   - **备选方案**：引入 `@google/genai` SDK。因 `package.json` 无顶层 `types`、`engines.node >= 22` 以及 `baseUrl`/`apiVersion` 拼接冲突而放弃。

2. **统一使用 `x-goog-api-key` 发送 API Key 并合并 provider 自定义 headers**
   - **理由**：Google 官方 `generativelanguage.googleapis.com` 仅接受 `x-goog-api-key` 作为 API key 认证（将 `Authorization: Bearer` 视为 OAuth2 access token），而 OpenCode Go 的 `/inference/go/google/v1beta` 网关（面向 `@ai-sdk/google` 设计）同样原生支持 `x-goog-api-key`。统一发送 `x-goog-api-key` 并合并 preset/provider 的 `headers`（如 `User-Agent: echo-tui/1.0` 和 `x-opencode-session`），可同时无缝兼容官方端点与 OpenCode Go。

3. **通过 `gemini_thinking` 扩展记录持久化思考块与 `thoughtSignature`**
   - **理由**：Gemini 3/4 推理模型在返回 `thought: true` 文本块、普通文本块或 `functionCall` 块时可能附带 `thoughtSignature`，并在下一轮 `role: 'model'` 消息中校验该签名（尤其是首个 `functionCall` 块）。在 `TranscriptExtension` 中新增 `gemini_thinking`，记录按顺序排列的 `{ text?, thought?, thoughtSignature?, toolCallId? }` 条目：
     - 思考块与空文本签名块直接还原为 `model` turn 前导 parts；
     - `toolCallId` 关联的 `thoughtSignature` 在还原同轮 `tool_call` record 时附加到对应 `functionCall` part 上；
     - 若历史 `tool_call` 来自其他无签名 provider，同一 `model` turn 首个未签名 `functionCall` 自动回退 `thoughtSignature: "skip_thought_signature_validator"`，遵循 Google 官方跨来源历史兼容约定。

4. **区分通用 Gemini 与 OpenCode Go 的远端模型枚举端点**
   - **理由**：标准 Gemini API 通过 `GET <baseURL>/models` 返回 `{ models: [{ name: "models/...", supportedGenerationMethods: [...] }] }`；而 OpenCode Go 的 `/inference/go/google/v1beta/models` 返回 404，其统一模型目录位于 `GET https://opencode.ai/inference/go/v1/models`。当 `baseURL` 命中 `opencode.ai/inference/go/` 时，`listProviderModels` 请求 `/inference/go/v1/models` 并筛选 `api['generate-content']` 可用的模型（如 `gemini-4-argon`），保证 `/config` 中“列出模型”开箱即用。

## Risks / Trade-offs

- **[不同 Gemini 模型对 `thinkingConfig` 字段形态支持不同]** → Gemini 2.5 系列使用 `thinkingBudget`，而 Gemini 3/4 系列（如 `gemini-4-argon`）使用 `thinkingLevel`。适配器按模型名区分：Gemini 2.5 模型在 `none` 时发送 `thinkingBudget: 0`，非 `none` 时映射 budget；Gemini 3/4 及默认模型在 `none` 时不请求思考，在配置 effort 时发送 `includeThoughts: true` 与对应 `thinkingLevel`（`gemini-4-argon` 将 `xhigh`/`max` 钳制到其支持的最高档 `'high'`），未配置 effort 时仅发送 `includeThoughts: true` 以保留默认思考摘要输出。
- **[Gemini `functionCall` 可能不带 `id` 字段]** → 当流式响应中的 `functionCall` 未提供 `id` 时，按 turn 内序号生成稳定的合成 `callId`，并在 `functionResponse` 中成对回传 `id` 与 `name`。
