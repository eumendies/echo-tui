## 1. 协议类型、预设与配置扩展

- [x] 1.1 在 `src/types/agent.ts` 中为 `AgentType` 增加 `'gemini'` 并补充 `GeminiAgentDependencies` 类型，在 `src/types/transcript.ts` 与 `src/persistence/transcript-journal.ts` 中新增 `GEMINI_THINKING_EXTENSION_KIND`（`gemini_thinking`）扩展记录类型及 journal replay 结构校验
- [x] 1.2 在 `src/config/provider-presets.ts` 中新增 `gemini-compatible-api` 与 `opencode-go-gemini` 两个预设，在 `src/config/llm-config.ts` 中支持 `gemini` 协议的 `reasoning.effort` 解析与 `gemini-4-argon` 等模型上下文窗口映射
- [x] 1.3 在 `src/config/opencode-usage.ts` 中扩展 `isOpencodeGoBaseUrl` 以识别 `/inference/go/` 路径前缀，在 `src/config/provider-model-list.ts` 中支持通用 Gemini `<baseURL>/models` 与 OpenCode Go `/inference/go/v1/models` 模型枚举

## 2. Gemini 原生协议适配器实现

- [x] 2.1 创建 `src/agent/gemini/tool-converter.ts`，将本地 `ToolDefinition[]` 转换为 Gemini `functionDeclarations`（使用 `parametersJsonSchema` 保留完整 JSON Schema）
- [x] 2.2 创建 `src/agent/gemini/transcript-converter.ts`，将 `TranscriptRecord[]` 转换为 `systemInstruction` 与 `contents`，聚合同一模型回合的 `gemini_thinking`、正文、`tool_call`（回填 `thoughtSignature` 或跨 provider `skip_thought_signature_validator` 哨兵签名）及相邻 `tool_result`（含图片附件 `inlineData`）
- [x] 2.3 创建 `src/agent/gemini/agent.ts`，实现基于内置 `fetch` + SSE 解析的 `GeminiClient`、`createGeminiRequest`（含 `thinkingConfig` 与压缩摘要 `toolConfig`）、`readGeminiStream`（思考草稿/完成摘要、`thoughtSignature` 持久化、工具调用提取、`usageMetadata` 统计、finishReason 与错误分类重试）
- [x] 2.4 在 `src/agent/agent-setup.ts` 的 `createConfiguredAgent` 中接入 `case 'gemini': return createGeminiAgent(config, registry)`

## 3. 测试与文档验证

- [x] 3.1 为 preset、配置解析、模型列表枚举、OpenCode Go 用量 URL 判定与 journal `gemini_thinking` 扩展记录补充单元测试
- [x] 3.2 新增 `test/agent/gemini-agent.test.js` 并更新 `test/agent/agent-setup.test.js`，覆盖 Gemini tool/transcript 转换、`thoughtSignature` 多轮回传、SSE 流式消费、错误分类重试及取消处理
- [x] 3.3 更新 `docs/tui-architecture.md` 中的模块说明，并运行 `npm run typecheck`、`npm test` 和 JS 语法检查完成验证
