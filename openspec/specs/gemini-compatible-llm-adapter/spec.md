# gemini-compatible-llm-adapter Specification

## Purpose
定义 `echo_tui` 的 Google Gemini GenerateContent / StreamGenerateContent 协议适配器行为，包括 transcript/tool schema 转换、内置 fetch + SSE 流式请求、思考块与 `thoughtSignature` 多轮续传、工具调用聚合、usage 统计和错误脱敏。

## Requirements
### Requirement: Gemini GenerateContent transcript 转换
系统 SHALL 在 `gemini` provider 边界内把本地 `TranscriptRecord[]` 转换为 Gemini `v1beta` GenerateContent API 所需的 `systemInstruction` 和 `contents`。转换器 SHALL 保留内置 system prompt、AGENTS 指令、skill catalog、user、assistant、tool_call、tool_result、shell 和 `gemini_thinking` 的多轮语义，并 SHALL 过滤本地错误、compaction notice、local notice、reasoning summary 及其他 provider 私有扩展记录。

#### Scenario: 转换 system records 为顶层 systemInstruction
- **WHEN** transcript records 包含一个或多个非空 `system` record
- **THEN** Gemini 转换器 SHALL 将这些 records 的文本按顺序合并到顶层 `systemInstruction.parts`
- **THEN** 转换器 SHALL NOT 把 `system` record 放入 Gemini `contents`

#### Scenario: 转换普通 user 与 assistant records
- **WHEN** transcript records 包含普通 `user` 或 `assistant` record
- **THEN** Gemini 转换器 SHALL 分别生成 `role: "user"` 或 `role: "model"` 的 content
- **THEN** content `parts` SHALL 包含来自 transcript record `text` 的文本 part
- **THEN** `user` record 携带有效图片附件时，转换器 SHALL 在同一 user content 的 `parts` 中按顺序追加 `inlineData` 图片 part

#### Scenario: 聚合同一轮 thinking、正文与并行工具调用
- **WHEN** transcript records 在同一模型回合内包含 `gemini_thinking` extension record、`assistant` 文本 record 和一个或多个具备有效 JSON object 参数的 `tool_call` record
- **THEN** Gemini 转换器 SHALL 将它们聚合进同一条 `role: "model"` content 的 `parts`
- **THEN** `tool_call` record SHALL 转换为 `functionCall` part，包含 `id`、`name` 和解析后的 `args` object
- **THEN** 当 `gemini_thinking` 记录了该 `toolCallId` 对应的 `thoughtSignature` 时，转换后的 `functionCall` part SHALL 原样携带该 `thoughtSignature`

#### Scenario: 跨 provider 无签名历史工具调用补齐跳过校验签名
- **WHEN** transcript records 中的模型回合包含 `tool_call` record，但该回合不存在任何已签名的 `functionCall`
- **THEN** Gemini 转换器 SHALL 为该回合首个未签名的 `functionCall` part 设置 `thoughtSignature: "skip_thought_signature_validator"`
- **THEN** 后续请求 SHALL NOT 因历史工具调用缺少 Gemini 原生签名而被服务端拒绝

#### Scenario: 工具签名按模型回合隔离
- **WHEN** transcript records 中两个模型回合都包含相同 `toolCallId` 的 `tool_call` record，且各自携带不同的 `thoughtSignature`
- **THEN** Gemini 转换器 SHALL 只在所属模型回合内为 `functionCall` part 回填该回合记录的签名
- **THEN** 转换器 SHALL NOT 把后续回合的签名回填到前序回合的 `functionCall`
- **THEN** 转换器 SHALL NOT 让没有签名的回合复用其他回合记录的 `thoughtSignature`

#### Scenario: 转换工具结果为 functionResponse part
- **WHEN** transcript records 包含与已知 `tool_call` 配对的 `tool_result` record
- **THEN** Gemini 转换器 SHALL 将相邻 `tool_result` 聚合进同一条 `role: "user"` content 的 `parts`
- **THEN** 每个 `tool_result` SHALL 转换为 `functionResponse` part，保留 `id`、`name` 以及 `response` 对象（成功时使用 `content`，`ok: false` 时使用 `error`）
- **THEN** 当 `tool_result` 携带有效图片附件时，`functionResponse.parts` SHALL 按顺序包含对应的 `inlineData` 图片 part

#### Scenario: 过滤本地与其他 provider 私有记录
- **WHEN** transcript records 包含 `error`、`compaction_notice`、`local_notice`、`reasoning_summary`、`openai_reasoning`、`openai_chat_reasoning` 或 `anthropic_thinking` record
- **THEN** Gemini 转换器 SHALL NOT 将该 record 放入 Gemini 请求
- **THEN** 后续可发送 records SHALL 继续按顺序参与转换

### Requirement: Gemini tool schema 转换
系统 SHALL 在 `gemini` provider 边界内把 provider-neutral tool definitions 转换为 Gemini GenerateContent API 的 `tools` 结构。转换器 SHALL 使用 `functionDeclarations` 并通过 `parametersJsonSchema` 原样保留工具名称、描述和 JSON Schema。

#### Scenario: 转换本地工具定义
- **WHEN** 本地 tool registry 包含已启用工具定义
- **THEN** Gemini tool 转换器 SHALL 生成 `[{ functionDeclarations: [...] }]`
- **THEN** 每个 declaration SHALL 包含 `name`、`description` 和来自 `ToolDefinition.parameters` 的 `parametersJsonSchema`

#### Scenario: 压缩摘要请求携带工具定义但禁用工具调用
- **WHEN** `gemini` adapter 构造 `isCompaction: true` 且 `includeToolDefinitions: true` 的请求，且本地 tool registry 非空
- **THEN** 请求参数 SHALL 包含转换后的 `tools` 以对齐前缀缓存
- **THEN** 请求参数 SHALL 包含 `toolConfig: { functionCallingConfig: { mode: "NONE" } }` 以禁止摘要生成期间触发工具调用

### Requirement: Gemini SSE 流式请求与连接配置
`gemini` adapter SHALL 向 `<baseURL>/models/<model>:streamGenerateContent?alt=sse` 发起流式请求（未配置 `baseURL` 时默认使用 `https://generativelanguage.googleapis.com/v1beta`）。请求 SHALL 使用 `x-goog-api-key` 发送 provider `apiKey`，合并自定义 `headers`（含运行时注入的 `sessionHeader`），并将取消信号传递给底层请求。

#### Scenario: 构造 Gemini 流式请求与头部
- **WHEN** 当前 provider `agentType` 为 `gemini` 且执行 `runTurn`
- **THEN** adapter SHALL 向 `<baseURL>/models/<model>:streamGenerateContent?alt=sse` 发送 JSON POST 请求
- **THEN** 请求 headers SHALL 包含 `x-goog-api-key: <apiKey>` 及 `config.headers`
- **THEN** 模型名称若带有 `models/` 前缀，请求 URL SHALL 归一化为单层 `models/<model>`

#### Scenario: Gemini reasoning effort 映射为 thinkingConfig
- **WHEN** 当前 Gemini 模型配置未设置 `reasoningEffort`
- **THEN** `generationConfig.thinkingConfig` SHALL 设置 `includeThoughts: true` 以启用默认思考摘要
- **WHEN** 当前 Gemini 3/4 模型配置设置了非 `none` 的 `reasoningEffort`
- **THEN** `generationConfig.thinkingConfig` SHALL 包含 `includeThoughts: true` 和映射后的 `thinkingLevel`
- **WHEN** 当前 Gemini 模型配置设置 `reasoningEffort: "none"`
- **THEN** Gemini 3/4 请求 SHALL NOT 启用 `includeThoughts`，Gemini 2.5 请求 SHALL 发送 `thinkingBudget: 0`

### Requirement: Gemini stream 处理、思考续传与 usage 统计
`gemini` adapter SHALL 消费 SSE 事件流，累积 assistant 文本 draft，实时上报 `thought: true` 思考草稿并在完成时提交 `reasoning_summary`，生成 `gemini_thinking` provider-private 记录保存思考块与 `thoughtSignature`，提取 `functionCall` 工具调用，并从 `usageMetadata` 提取 token 统计。

#### Scenario: 处理 Gemini 思考分片、正文增量与签名持久化
- **WHEN** Gemini stream 返回 `thought: true` 的文本 part 与普通文本 part，且携带 `thoughtSignature`
- **THEN** adapter SHALL 对思考分片触发 `onReasoningUpdate({ kind: "draft" })` 并在流完成时触发 `onReasoningUpdate({ kind: "complete" })`
- **THEN** adapter SHALL 对普通文本分片累积 `draft` 并触发 `onToken` 与 `onStreamDelta`
- **THEN** adapter SHALL 在返回的 `providerRecords` 中包含 `gemini_thinking` extension record，保留思考文本与 `thoughtSignature`

#### Scenario: 提取 Gemini functionCall 工具调用与签名
- **WHEN** Gemini stream 返回一个或多个 `functionCall` part
- **THEN** adapter SHALL 提取 `callId`（缺失 `id` 时生成稳定合成 id）、`toolName` 和 JSON 序列化后的 `argumentsText`
- **THEN** 合成 `callId` SHALL 在同一会话内唯一，避让 transcript 历史中已占用的 `toolCallId`
- **THEN** 若 `functionCall` part 携带 `thoughtSignature`，adapter SHALL 将 `{ toolCallId, thoughtSignature }` 记入本轮 `gemini_thinking` extension record

#### Scenario: 工具参数形态非法时判定响应不完整
- **WHEN** `functionCall.args` 存在但不是 JSON object（数组、字符串、数字或布尔）
- **THEN** adapter SHALL 以模型响应不完整失败，SHALL NOT 用空参数执行该工具调用
- **WHEN** `functionCall.args` 缺失或为 `null`
- **THEN** adapter SHALL 按无参调用处理，序列化后的 `argumentsText` 为 `{}`

#### Scenario: 捕获 Gemini usageMetadata
- **WHEN** Gemini stream 事件携带 `usageMetadata`
- **THEN** adapter SHALL 将 `promptTokenCount + (toolUsePromptTokenCount ?? 0)` 作为 `inputTokens` 与 `usageInputTokens` 返回
- **THEN** adapter SHALL 将 `cachedContentTokenCount` 作为 `cacheReadInputTokens` 返回
- **THEN** adapter SHALL 将 `candidatesTokenCount + (thoughtsTokenCount ?? 0)` 作为 `outputTokens` 返回
- **THEN** adapter SHALL 在终止 `finishReason` 之后继续吸收尾部事件的 `usageMetadata`，且 SHALL NOT 重复合并候选内容

#### Scenario: Gemini 错误分类、脱敏与取消处理
- **WHEN** Gemini 请求返回非 2xx HTTP 状态、流内返回 error 对象、`promptFeedback.blockReason` 拦截、finishReason 异常或流未完成结束
- **THEN** adapter SHALL 将错误交由统一的 `ProviderError` 分类链处理以支持可恢复重试，且错误消息 SHALL 脱敏 API key 与自定义凭据
- **THEN** 脱敏 SHALL 按当前 provider 的真实 API key 与自定义 header 值做字面值擦除，而不只依赖通用模式匹配
- **WHEN** 流事件包含非空 `promptFeedback.blockReason`
- **THEN** adapter SHALL 立即以 `content_filter` 分类失败，且 SHALL NOT 按流未完成进入重试
- **WHEN** 请求因调用方 `AbortSignal` 取消而中断
- **THEN** adapter SHALL 抛出 `AgentAbortError` 而不将其包装为普通模型服务失败

### Requirement: Gemini 配置读取与 journal 持久化校验
系统 SHALL 在读取 LLM model profile 时保留 `gemini` provider 的 `reasoning.effort` 并忽略 `reasoning.summary`，为 `gemini-4-argon` 提供内置 `1_048_576` 上下文窗口，并在 transcript journal replay 时校验 `gemini_thinking` 扩展记录结构。

#### Scenario: 读取 Gemini model profile 与内置窗口
- **WHEN** 配置文件中的 `gemini` model profile 配置了 `model: "gemini-4-argon"` 与 `reasoning: { effort: "high", summary: "auto" }`
- **THEN** `resolveLlmConfig` SHALL 返回 `agentType: "gemini"`、`reasoningEffort: "high"` 且不包含 `reasoningSummary`
- **THEN** `resolveContextWindow` 在未显式配置 `contextWindow` 时 SHALL 返回 `1_048_576`

#### Scenario: journal replay 校验 gemini_thinking 记录
- **WHEN** transcript journal 包含结构合法的 `gemini_thinking` extension record
- **THEN** journal replay SHALL 原样恢复该 record
- **WHEN** `gemini_thinking` extension record 的 `parts` 不是合法数组或元素字段类型无效
- **THEN** journal replay SHALL 拒绝该损坏记录

