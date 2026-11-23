import {LlmAgentError, normalizeError, redactSensitiveText} from '../agent-errors';
import {ProviderError, classifyProviderError, createProviderError, readRetryAfterMs} from '../provider-error';
import {runProviderStreamWithRetry} from '../provider-stream-retry';
import {convertToolDefinitionsToGeminiTools} from './tool-converter';
import {convertTranscriptToGeminiContents, createGeminiThinkingRecord} from './transcript-converter';

import {AgentAbortError, isAbortError, throwIfAborted} from '../../types/agent';
import type {AgentTurnCallbacks, AgentTurnOptions, AgentTurnResult, GeminiAgentDependencies, LlmConfig, ProviderAgent, ProviderUsage, ReasoningEffort} from '../../types/agent';
import type {GeminiThinkingEntry, TranscriptRecord} from '../../types/transcript';
import type {ToolCall, ToolRegistry} from '../../types/tool';
import type {GeminiContent, GeminiTextPart} from './transcript-converter';
import type {GeminiTool} from './tool-converter';
import type {ProviderStreamAttemptObserver} from '../provider-stream-retry';

type GeminiThinkingLevel = 'low' | 'medium' | 'high';

type GeminiThinkingConfig = {
  includeThoughts?: boolean; // 是否请求服务端返回可读思考摘要。
  thinkingBudget?: number; // Gemini 2.5 系列的思考 token 预算；0 表示禁用。
  thinkingLevel?: GeminiThinkingLevel; // Gemini 3/4 系列的思考档位。
};

type GeminiGenerateContentRequest = {
  contents: GeminiContent[]; // 按对话顺序排列的 turn 列表。
  generationConfig?: {
    thinkingConfig?: GeminiThinkingConfig; // 思考档位与可见思考摘要开关。
  };
  systemInstruction?: {
    parts: GeminiTextPart[]; // 已合并的系统指令文本块。
  };
  toolConfig?: {functionCallingConfig: {mode: 'NONE'}}; // 摘要请求禁止触发工具调用。
  tools?: GeminiTool[]; // 与本地 registry 同源的工具声明。
};

type GeminiStreamRequest = {
  body: string; // 已序列化的 GenerateContent 请求体。
  headers: Record<string, string>; // 已合并 preset/provider headers 的最终请求头。
  url: string; // 已拼接 model 与 streamGenerateContent 的完整端点。
};

type GeminiClient = {
  streamGenerateContent: (request: GeminiStreamRequest, options?: {signal?: AbortSignal}) => Promise<AsyncIterable<unknown>>; // 发起流式请求并返回事件流；必须随 signal 中断底层连接。
};

/** fetch 响应体的最小读取契约；只依赖 getReader，便于测试直接注入字节分片。 */
type GeminiByteStream = {
  getReader: () => {
    read: () => Promise<{done: boolean; value?: Uint8Array}>; // 读取下一段字节；done 表示响应体结束。
    releaseLock?: () => void;
  }; // 返回顺序读取视图，不暴露取消或分流能力。
};

type GeminiPartPayload = {
  functionCall?: unknown; // 存在时表示工具调用 part。
  text?: unknown; // 答案正文或思考文本分片。
  thought?: unknown; // true 表示该分片属于思考块。
  thoughtSignature?: unknown; // 与当前 part 绑定的原生签名。
};

type GeminiEvent = {
  candidates?: unknown; // 候选数组；当前只消费第一个候选。
  error?: unknown; // 流内错误对象，出现即终止本次 turn。
  promptFeedback?: unknown; // 提示词级拦截反馈；出现 blockReason 时不会有候选。
  usageMetadata?: unknown; // token 统计，服务端可能在多个事件里累计下发。
};

type GeminiStreamState = {
  draft: string; // 累计的答案正文。
  finishReason?: string; // 服务端停止原因；出现即表示 provider turn 已完整结束。
  thinkingParts: GeminiThinkingEntry[]; // 按 part 顺序排列的思考与签名事实。
  toolCalls: ToolCall[]; // 按 part 顺序排列的工具调用。
  usedCallIds: Set<string>; // 本轮已占用的 call id，用于合成 id 避让服务端同名 id。
  usage?: ProviderUsage; // 最近一次 usageMetadata 归一化结果。
  usageInputTokens?: number; // 供上下文用量锚点使用的输入 token 数。
};

type GeminiStreamContext = {
  reservedCallIds?: readonly string[]; // 同一会话历史已占用的 call id；合成 id 必须避让以保持跨轮唯一。
  secrets?: readonly string[]; // 错误消息需要抹除的真实凭据。
};

const GEMINI_DEFAULT_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';

// Gemini 2.5 只接受 thinkingBudget；档位到预算的映射遵循其支持的最大预算区间。
const GEMINI_BUDGET_BY_EFFORT: Readonly<Record<Exclude<ReasoningEffort, 'none'>, number>> = {
  low: 1024,
  medium: 4096,
  high: 16384,
  xhigh: 24576,
  max: 32768
};

// Gemini 3/4 的 thinkingLevel 只暴露 low/medium/high；更高的 effort 一律钳制到服务端最高档。
const GEMINI_LEVEL_BY_EFFORT: Readonly<Record<Exclude<ReasoningEffort, 'none'>, GeminiThinkingLevel>> = {
  low: 'low',
  medium: 'medium',
  high: 'high',
  xhigh: 'high',
  max: 'high'
};

// Google 的 error.status 是 gRPC 风格码；先映射到共享错误码表再进入统一分类链。
const GEMINI_ERROR_CODE_ALIASES: Readonly<Record<string, string>> = {
  ABORTED: 'api_error',
  DEADLINE_EXCEEDED: 'timeout',
  FAILED_PRECONDITION: 'invalid_request',
  INTERNAL: 'internal_error',
  INVALID_ARGUMENT: 'invalid_request_error',
  PERMISSION_DENIED: 'permission_denied',
  RESOURCE_EXHAUSTED: 'rate_limit_exceeded',
  UNAUTHENTICATED: 'authentication_error',
  UNAVAILABLE: 'api_error'
};

/**
 * 收集必须从错误消息中抹除的凭据：API key 与 provider 隐藏 header 值。
 * 过短的值（如空 key 占位）替换后会破坏文案可读性，因此跳过。
 */
function collectSecrets(config: LlmConfig): string[] {
  return [config.apiKey, ...Object.values(config.headers || {})].filter((value) => value.trim().length >= 4);
}

/** 先按共享模式脱敏，再替换本 provider 的真实凭据字面值：网关可能原样回显未标注形态的 key。 */
function redactProviderSecrets(message: string, secrets: readonly string[]): string {
  let redacted = redactSensitiveText(message);

  for (const secret of secrets) {
    redacted = redacted.replace(new RegExp(escapeRegExp(secret), 'gu'), '<redacted>');
  }

  return redacted;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

/**
 * adapter 边界的最后一道凭据擦除：注入 client 或网关回显都可能把凭据带进消息。
 * 原地改写 message 以保留错误类型与结构化字段（kind/status/code）。
 */
function redactAgentError<T extends Error>(error: T, secrets: readonly string[]): T {
  const message = redactProviderSecrets(error.message, secrets);

  if (message !== error.message) {
    error.message = message;
  }

  return error;
}

function createGeminiEndpoint(config: LlmConfig): string {
  const baseURL = (config.baseURL || GEMINI_DEFAULT_BASE_URL).replace(/\/+$/u, '');
  // 模型名可能自带 models/ 前缀（模型枚举结果），归一化为单层前缀避免端点出现双层 models。
  const model = String(config.model).replace(/^(?:models\/)+/u, '').trim();

  return `${baseURL}/models/${model}:streamGenerateContent?alt=sse`;
}

function createGeminiHeaders(config: LlmConfig): Record<string, string> {
  // 官方端点只接受 x-goog-api-key 作为 API key 认证；OpenCode Go 网关同样支持该 header。
  return {
    'Content-Type': 'application/json',
    ...(config.headers || {}),
    'x-goog-api-key': config.apiKey
  };
}

/** 收集历史 transcript 已占用的 call id；合成 id 在同一会话内必须唯一，否则签名与配对键会跨轮串用。 */
function collectToolCallIds(records: readonly TranscriptRecord[]): string[] {
  const ids: string[] = [];

  for (const record of records) {
    if (record.role === 'tool_call' && record.toolCallId !== '') {
      ids.push(record.toolCallId);
    }
  }

  return ids;
}

/**
 * 把 reasoning effort 映射为 Gemini thinkingConfig。
 * 未配置 effort 时仍请求思考摘要以获得可见 reasoning；显式 none 表示不请求思考。
 */
function resolveThinkingConfig(config: LlmConfig): GeminiThinkingConfig | undefined {
  const effort = config.reasoningEffort;
  const model = String(config.model).toLowerCase();

  if (/gemini-2\.5/u.test(model)) {
    if (effort === 'none') {
      return {thinkingBudget: 0};
    }

    return {
      includeThoughts: true,
      ...(effort ? {thinkingBudget: GEMINI_BUDGET_BY_EFFORT[effort]} : {})
    };
  }

  if (effort === 'none') {
    return undefined;
  }

  return {
    includeThoughts: true,
    ...(effort ? {thinkingLevel: GEMINI_LEVEL_BY_EFFORT[effort]} : {})
  };
}

/**
 * 根据当前 transcript 快照创建 GenerateContent 请求；摘要请求按 `includeToolDefinitions`
 * 决定是否携带工具定义（携带以对齐前缀缓存），并用 `toolConfig` 禁止摘要期间触发工具调用。
 */
function createGeminiRequest(records: TranscriptRecord[], config: LlmConfig, registry?: ToolRegistry, options: AgentTurnOptions = {}): GeminiGenerateContentRequest {
  const projection = convertTranscriptToGeminiContents(records);
  const thinkingConfig = resolveThinkingConfig(config);
  const request: GeminiGenerateContentRequest = {
    contents: projection.contents,
    ...(projection.systemInstruction ? {systemInstruction: projection.systemInstruction} : {}),
    ...(thinkingConfig ? {generationConfig: {thinkingConfig}} : {})
  };
  const includeToolDefinitions = !options.isCompaction || options.includeToolDefinitions === true;
  const tools = includeToolDefinitions && registry && !registry.isEmpty()
    ? convertToolDefinitionsToGeminiTools(registry.listDefinitions())
    : [];

  if (tools.length > 0) {
    request.tools = tools;

    if (options.isCompaction) {
      request.toolConfig = {functionCallingConfig: {mode: 'NONE'}};
    }
  }

  return request;
}

/**
 * 解析 SSE 字节流为 Gemini 事件对象。
 * 只按空行分隔事件，并忽略注释与 event/id 行；尾部不完整事件在流结束时一并提交。
 * 行结束符按 SSE 实践只处理 LF 与 CRLF：CR-only 已无现实流量，且跨 chunk 归一化会误判事件边界。
 */
async function* parseGeminiSseStream(stream: GeminiByteStream): AsyncGenerator<unknown> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let dataLines: string[] = [];

  const takeEvent = (): unknown => {
    const payload = dataLines.join('\n');
    dataLines = [];

    if (payload.trim() === '') {
      return null;
    }

    try {
      return JSON.parse(payload);
    } catch {
      throw new ProviderError({kind: 'stream_incomplete', message: '模型响应流包含无效的事件负载'});
    }
  };

  try {
    while (true) {
      const {done, value} = await reader.read();
      buffer += value ? decoder.decode(value, {stream: true}) : '';

      if (done) {
        buffer += decoder.decode();
      }

      let boundary = buffer.indexOf('\n');

      while (boundary >= 0) {
        const line = buffer.slice(0, boundary).replace(/\r$/u, '');
        buffer = buffer.slice(boundary + 1);

        if (line === '') {
          const event = takeEvent();

          if (event !== null) {
            yield event;
          }
        } else if (line.startsWith('data:')) {
          dataLines.push(line.slice(5).trimStart());
        }

        boundary = buffer.indexOf('\n');
      }

      if (done) {
        break;
      }
    }

    if (buffer.startsWith('data:')) {
      dataLines.push(buffer.slice(5).replace(/\r$/u, '').trimStart());
    }

    const tail = takeEvent();

    if (tail !== null) {
      yield tail;
    }
  } finally {
    reader.releaseLock?.();
  }
}

/**
 * 内置 fetch 客户端：建连放在生成器内部，使连接期失败同样进入共享的流式分类与重试链。
 */
async function* readGeminiEventStream(request: GeminiStreamRequest, secrets: readonly string[], signal?: AbortSignal): AsyncGenerator<unknown> {
  const response = await fetch(request.url, {
    body: request.body,
    headers: request.headers,
    method: 'POST',
    signal
  });

  if (!response.ok) {
    const detail = await readResponseDetail(response, secrets);

    throw createProviderError({
      message: `Gemini 请求失败：HTTP ${response.status}${detail === '' ? '' : `：${detail}`}`,
      retryAfterMs: readRetryAfterMs(response.headers),
      status: response.status
    });
  }

  if (!response.body) {
    throw new ProviderError({kind: 'stream_incomplete', message: 'Gemini 响应缺少事件流'});
  }

  yield* parseGeminiSseStream(response.body);
}

async function readResponseDetail(response: Response, secrets: readonly string[]): Promise<string> {
  try {
    return redactProviderSecrets((await response.text()).trim(), secrets).slice(0, 500);
  } catch {
    return '';
  }
}

function createDefaultGeminiClient(secrets: readonly string[]): GeminiClient {
  return {
    streamGenerateContent(request, options = {}) {
      return Promise.resolve(readGeminiEventStream(request, secrets, options.signal));
    }
  };
}

function assertGeminiClient(value: unknown): asserts value is GeminiClient {
  const candidate = value as {streamGenerateContent?: unknown};

  if (typeof candidate?.streamGenerateContent !== 'function') {
    throw new LlmAgentError('无法启动模型响应');
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readFiniteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function readNonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

/** 归一化 usageMetadata：缓存命中已包含在 promptTokenCount 内，思考 token 计入输出侧。 */
function extractProviderUsage(event: GeminiEvent): ProviderUsage | undefined {
  if (!isRecord(event.usageMetadata)) {
    return undefined;
  }

  const usage = event.usageMetadata;
  const promptTokens = readFiniteNumber(usage.promptTokenCount);
  const toolUsePromptTokens = readFiniteNumber(usage.toolUsePromptTokenCount);
  const cacheReadInputTokens = readFiniteNumber(usage.cachedContentTokenCount);
  const candidatesTokens = readFiniteNumber(usage.candidatesTokenCount);
  const thoughtsTokens = readFiniteNumber(usage.thoughtsTokenCount);
  const inputTokens = promptTokens === undefined && toolUsePromptTokens === undefined
    ? undefined
    : (promptTokens ?? 0) + (toolUsePromptTokens ?? 0);
  const outputTokens = candidatesTokens === undefined && thoughtsTokens === undefined
    ? undefined
    : (candidatesTokens ?? 0) + (thoughtsTokens ?? 0);

  return inputTokens !== undefined || cacheReadInputTokens !== undefined || outputTokens !== undefined ? {
    ...(inputTokens !== undefined ? {inputTokens} : {}),
    ...(cacheReadInputTokens !== undefined ? {cacheReadInputTokens} : {}),
    ...(outputTokens !== undefined ? {outputTokens} : {})
  } : undefined;
}

function mergeThoughtText(state: GeminiStreamState, text: string, callbacks: AgentTurnCallbacks): void {
  const last = state.thinkingParts[state.thinkingParts.length - 1];

  if (last?.thought === true && last.thoughtSignature === undefined) {
    last.text = `${last.text ?? ''}${text}`;
  } else {
    state.thinkingParts.push({text, thought: true});
  }

  callbacks.onStreamDelta?.(text);
  const summary = readReasoningSummary(state.thinkingParts);

  if (summary !== undefined) {
    callbacks.onReasoningUpdate?.({kind: 'draft', text: summary});
  }
}

/** 思考块签名只在该块尚未带签名时回填，否则作为独立的空文本签名块追加。 */
function recordThoughtSignature(state: GeminiStreamState, signature: string): void {
  const last = state.thinkingParts[state.thinkingParts.length - 1];

  if (last?.thought === true && last.thoughtSignature === undefined) {
    last.thoughtSignature = signature;
    return;
  }

  state.thinkingParts.push({thought: true, thoughtSignature: signature});
}

/** 普通文本块携带的签名单独保存为空文本签名块，正文仍由 assistant record 承载。 */
function recordTextSignature(state: GeminiStreamState, signature: string): void {
  state.thinkingParts.push({thoughtSignature: signature});
}

function readReasoningSummary(parts: GeminiThinkingEntry[]): string | undefined {
  const summary = parts
    .filter((part) => part.thought === true && (part.text ?? '').trim() !== '')
    .map((part) => part.text ?? '')
    .join('\n\n')
    .trim();

  return summary === '' ? undefined : summary;
}

/**
 * 合成 id 必须避开本轮已出现的服务端 id，否则 tool_call/tool_result 配对键会冲突。
 */
function synthesizeCallId(usedCallIds: Set<string>, callIndex: number): string {
  let candidate = `gemini-fn-${callIndex}`;
  let attempt = 1;

  while (usedCallIds.has(candidate)) {
    candidate = `gemini-fn-${callIndex}-${attempt}`;
    attempt += 1;
  }

  return candidate;
}

/**
 * 提取一处 functionCall：缺失 id 时按 turn 内序号生成稳定合成 id，
 * 保证 tool_call 与 tool_result 成对、签名按 id 回填。
 */
function extractFunctionCall(part: GeminiPartPayload, callIndex: number, usedCallIds: Set<string>): {call: ToolCall; signature?: string} | null {
  if (!isRecord(part.functionCall)) {
    return null;
  }

  const toolName = readNonEmptyString(part.functionCall.name);

  if (toolName === undefined) {
    return null;
  }

  const rawArgs = part.functionCall.args;

  // 无参工具在协议上省略 args 或返回 null；其他非 object 形态不能被伪装成无参调用去执行工具。
  if (rawArgs !== undefined && rawArgs !== null && !isRecord(rawArgs)) {
    throw new LlmAgentError('模型服务返回不完整工具调用');
  }

  const callId = readNonEmptyString(part.functionCall.id) ?? synthesizeCallId(usedCallIds, callIndex);
  const signature = readNonEmptyString(part.thoughtSignature);
  usedCallIds.add(callId);

  return {
    call: {
      callId,
      toolName,
      argumentsText: JSON.stringify(isRecord(rawArgs) ? rawArgs : {})
    },
    ...(signature !== undefined ? {signature} : {})
  };
}

function mergeCandidateParts(state: GeminiStreamState, parts: unknown[], callbacks: AgentTurnCallbacks, observer?: ProviderStreamAttemptObserver): void {
  for (const part of parts) {
    if (!isRecord(part)) {
      continue;
    }

    const payload = part as GeminiPartPayload;
    const text = typeof payload.text === 'string' ? payload.text : '';
    const signature = readNonEmptyString(payload.thoughtSignature);

    if (payload.thought === true) {
      if (text !== '') {
        mergeThoughtText(state, text, callbacks);
      }

      if (signature !== undefined) {
        recordThoughtSignature(state, signature);
      }
      continue;
    }

    const functionCall = extractFunctionCall(payload, state.toolCalls.length, state.usedCallIds);

    if (functionCall) {
      // functionCall 在一个 part 内完整返回，解析完成即代表该调用不可回滚。
      observer?.markToolCall();
      state.toolCalls.push(functionCall.call);
      // 工具参数同样是模型输出；上报它才能让状态栏在大参数回合（apply_patch、edit_file）算出生速率。
      callbacks.onStreamDelta?.(functionCall.call.argumentsText);

      if (functionCall.signature !== undefined) {
        state.thinkingParts.push({thoughtSignature: functionCall.signature, toolCallId: functionCall.call.callId});
      }
      continue;
    }

    if (text !== '') {
      state.draft += text;
      callbacks.onStreamDelta?.(text);
      callbacks.onToken?.(text, state.draft);
    }

    if (signature !== undefined) {
      recordTextSignature(state, signature);
    }
  }
}

function createProviderErrorFromEvent(error: unknown, secrets: readonly string[]): ProviderError {
  if (!isRecord(error)) {
    return new ProviderError({kind: 'unknown', message: 'Gemini 模型服务返回错误'});
  }

  const status = readNonEmptyString(error.status);
  const message = readNonEmptyString(error.message) ?? 'Gemini 模型服务返回错误';

  return createProviderError({
    code: status === undefined ? undefined : GEMINI_ERROR_CODE_ALIASES[status.toUpperCase()],
    message: `Gemini 模型服务错误：${redactProviderSecrets(message, secrets)}`
  });
}

function readPromptBlockReason(event: GeminiEvent): string | undefined {
  if (!isRecord(event.promptFeedback)) {
    return undefined;
  }

  return readNonEmptyString(event.promptFeedback.blockReason);
}

function assertSupportedFinishReason(state: GeminiStreamState): void {
  switch (state.finishReason) {
    case 'STOP':
      return;
    case 'MAX_TOKENS':
      throw new LlmAgentError('模型响应达到 max_tokens 限制，回答已截断');
    case 'SAFETY':
    case 'RECITATION':
    case 'BLOCKLIST':
    case 'PROHIBITED_CONTENT':
    case 'SPII':
      throw new ProviderError({kind: 'content_filter', message: '模型响应被服务端安全策略拒绝'});
    case 'MALFORMED_FUNCTION_CALL':
      throw new LlmAgentError('模型服务返回格式错误的工具调用');
    case undefined:
      throw new LlmAgentError('模型响应流缺少停止原因');
    default:
      throw new LlmAgentError(`模型响应以不支持的停止原因结束：${redactSensitiveText(state.finishReason)}`);
  }
}

/**
 * 消费一次 Gemini stream：累积答案正文，同时聚合思考块、签名、工具调用与 usage。
 * 只有出现终止 finishReason 才视为 turn 完成，否则由共享重试层按 `stream_incomplete` 处理。
 */
async function readGeminiStream(
  stream: AsyncIterable<unknown>,
  callbacks: AgentTurnCallbacks = {},
  options: AgentTurnOptions = {},
  observer?: ProviderStreamAttemptObserver,
  context: GeminiStreamContext = {}
): Promise<AgentTurnResult> {
  const secrets = context.secrets ?? [];
  let completed = false;
  const state: GeminiStreamState = {
    draft: '',
    thinkingParts: [],
    toolCalls: [],
    usedCallIds: new Set(context.reservedCallIds ?? [])
  };

  try {
    for await (const raw of stream) {
      // 完成标记已确认的响应即使遇到尾部取消，也保留完整结果。
      if (completed && options.abortSignal?.aborted) {
        break;
      }
      throwIfAborted(options.abortSignal);

      if (!isRecord(raw)) {
        continue;
      }

      const event = raw as GeminiEvent;

      if (event.error !== undefined) {
        throw createProviderErrorFromEvent(event.error, secrets);
      }

      const blockReason = readPromptBlockReason(event);

      if (blockReason !== undefined) {
        // 提示词级拦截没有候选与停止原因；按流未完成重试只会重复被拒，必须立即按内容策略终止。
        throw new ProviderError({kind: 'content_filter', message: `模型请求被服务端安全策略拒绝（${redactSensitiveText(blockReason)}）`});
      }

      const usage = extractProviderUsage(event);

      if (usage) {
        state.usage = usage;
        state.usageInputTokens = usage.inputTokens;
      }

      // 终止原因之后只吸收尾部 usage：服务端可能把统计拆到独立事件，候选内容不得重复合并。
      if (completed) {
        continue;
      }

      const [candidate] = Array.isArray(event.candidates) ? event.candidates : [];

      if (!isRecord(candidate)) {
        continue;
      }

      const parts = isRecord(candidate.content) && Array.isArray(candidate.content.parts) ? candidate.content.parts : [];
      mergeCandidateParts(state, parts, callbacks, observer);

      const finishReason = readNonEmptyString(candidate.finishReason);

      if (finishReason !== undefined) {
        state.finishReason = finishReason;
        completed = true;
      }
    }
  } catch (error: unknown) {
    if (isAbortError(error)) {
      if (!completed) {
        throw new AgentAbortError();
      }
    } else {
      throw classifyProviderError(error);
    }
  }

  if (!completed) {
    throwIfAborted(options.abortSignal);
    throw new ProviderError({kind: 'stream_incomplete', message: '模型响应流未完成'});
  }

  // 只有 turn 完整结束才提交一次可持久化的 reasoning 摘要。
  const reasoningSummary = readReasoningSummary(state.thinkingParts);

  if (reasoningSummary !== undefined) {
    callbacks.onReasoningUpdate?.({kind: 'complete', text: reasoningSummary});
  }

  assertSupportedFinishReason(state);

  return {
    draft: state.draft,
    ...(state.thinkingParts.length > 0 ? {providerRecords: [createGeminiThinkingRecord(state.thinkingParts)]} : {}),
    toolCalls: state.toolCalls,
    ...(state.usage ? {usage: state.usage} : {}),
    usageInputTokens: state.usageInputTokens
  };
}

/**
 * 创建基于 Gemini GenerateContent 协议的单次 provider turn agent；tool loop 由外层编排。
 */
class GeminiAgent implements ProviderAgent {
  private readonly client: GeminiClient;
  private readonly config: LlmConfig;
  private readonly registry?: ToolRegistry;
  private readonly secrets: string[];

  constructor(config: LlmConfig, registry: ToolRegistry | undefined, dependencies: GeminiAgentDependencies = {}) {
    const createClient = dependencies.createClient || ((clientConfig: LlmConfig) => createDefaultGeminiClient(collectSecrets(clientConfig)));
    const client = createClient(config);
    assertGeminiClient(client);

    this.client = client;
    this.config = config;
    this.registry = registry;
    this.secrets = collectSecrets(config);
  }

  /**
   * 执行一次 Gemini provider turn；工具循环由外层 runtime 继续编排。
   */
  async runTurn(records: TranscriptRecord[], callbacks: AgentTurnCallbacks = {}, options: AgentTurnOptions = {}): Promise<AgentTurnResult> {
    try {
      const request = createGeminiRequest(records, this.config, this.registry, options);
      const streamRequest: GeminiStreamRequest = {
        body: JSON.stringify(request),
        headers: createGeminiHeaders(this.config),
        url: createGeminiEndpoint(this.config)
      };

      return await runProviderStreamWithRetry({
        createStream: (signal) => this.client.streamGenerateContent(streamRequest, {signal}),
        readStream: (stream, attemptCallbacks, attemptOptions, observer) => readGeminiStream(stream, attemptCallbacks, attemptOptions, observer, {
          reservedCallIds: collectToolCallIds(records),
          secrets: this.secrets
        }),
        callbacks,
        options,
        maxRetries: this.config.streamMaxRetries,
        idleTimeoutMs: this.config.streamIdleTimeoutMs
      });
    } catch (error: unknown) {
      if (isAbortError(error)) {
        throw new AgentAbortError();
      }

      throw redactAgentError(normalizeError(error, '无法启动模型响应'), this.secrets);
    }
  }
}

function createGeminiAgent(config: LlmConfig, registry?: ToolRegistry, dependencies: GeminiAgentDependencies = {}): ProviderAgent {
  return new GeminiAgent(config, registry, dependencies);
}

export {
  createGeminiAgent,
  createGeminiEndpoint,
  createGeminiRequest,
  parseGeminiSseStream,
  readGeminiStream
};
