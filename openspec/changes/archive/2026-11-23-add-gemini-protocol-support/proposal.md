## Why

`echo-tui` 目前仅支持 OpenAI Responses、OpenAI Chat Completions、Anthropic Messages 和 Codex OAuth 协议，缺少原生 Google Gemini（`generateContent` / `streamGenerateContent`）协议适配器。因此在接入 OpenCode Go 订阅中的 `gemini-4-argon`（原生端点为 `https://opencode.ai/inference/go/google/v1beta`）或直连 Google AI Studio / Gemini 兼容网关时，无法以原生 Gemini 协议完成流式对话、推理档位控制（`thinkingConfig`）以及 Gemini 3/4 多轮工具调用所需的 `thoughtSignature` 签名回传。

## What Changes

- 新增 `gemini` provider 协议类型（`AgentType`）及 `src/agent/gemini/` 原生适配器（基于 Node.js 内置 `fetch` + SSE 流式解析，零新增第三方 SDK 依赖）。
- 支持将本地 `TranscriptRecord[]` 与工具定义转换为 Gemini `v1beta` `generateContent` / `streamGenerateContent` 请求（含 `systemInstruction`、`contents`、`tools.functionDeclarations.parametersJsonSchema`、`toolConfig` 与 `generationConfig.thinkingConfig`）。
- 新增 `gemini_thinking` provider-private transcript extension record，持久化保存模型返回的 `thought` 内容与 `thoughtSignature`（含工具调用关联签名），在多轮工具调用续传时原样回传，并对跨 provider 历史工具调用自动补齐 `skip_thought_signature_validator` 哨兵签名。
- 在 provider preset catalog 中新增 `gemini-compatible-api`（通用 Gemini Compatible API）与 `opencode-go-gemini`（OpenCode Go Gemini 协议预设，固定 `https://opencode.ai/inference/go/google/v1beta` 并注入 `x-opencode-session` 会话亲和 header）。
- 在 `/config` 模型枚举中支持 `gemini` 协议：通用 Gemini 调用 `<baseURL>/models` 并剥离 `models/` 前缀，OpenCode Go Gemini 调用 `https://opencode.ai/inference/go/v1/models` 并筛选支持 `generate-content` 的模型。
- 扩展 `BUILTIN_MODEL_CONTEXT_WINDOWS`（加入 `gemini-4-argon` 等模型上下文窗口）与 `isOpencodeGoBaseUrl`（兼容 `/inference/go/` 前缀以在 `/status` 中展示 OpenCode Go 配额用量）。

## Capabilities

### New Capabilities
- `gemini-compatible-llm-adapter`: 定义 Google Gemini GenerateContent / StreamGenerateContent 协议适配器行为，覆盖 transcript 与 tool schema 转换、SSE 流式响应解析、`thinkingConfig` 推理档位映射、`thoughtSignature` 多轮续传、`usageMetadata` 统计及错误分类与脱敏。

### Modified Capabilities
- `interactive-llm-config-command`: 扩展 provider preset catalog（新增 `gemini-compatible-api` 与 `opencode-go-gemini`）以及 `gemini` 协议的远端模型列表枚举支持。
- `status-command`: 扩展 OpenCode Go baseURL 判定规则以覆盖 `/inference/go/` 路径前缀，使 `opencode-go-gemini` 在 `/status` 中支持订阅配额查询。

## Impact

- `src/types/agent.ts`、`src/types/transcript.ts`、`src/persistence/transcript-journal.ts`：新增 `'gemini'` `AgentType` 与 `gemini_thinking` 扩展记录类型及 journal 校验。
- `src/agent/gemini/`（`agent.ts`、`transcript-converter.ts`、`tool-converter.ts`）与 `src/agent/agent-setup.ts`：新增 Gemini 协议适配器与装配分支。
- `src/config/provider-presets.ts`、`src/config/llm-config.ts`、`src/config/provider-model-list.ts`、`src/config/opencode-usage.ts`：新增预设、模型窗口、模型枚举和用量 URL 识别。
- `docs/tui-architecture.md` 及 `test/` 下对应单元测试。
