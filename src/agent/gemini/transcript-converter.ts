import {
  consumeInvalidToolResultFeedback,
  formatInvalidToolCallFeedback,
  formatShellRecordForProvider,
  getValidImageAttachments,
  parseJsonObjectText,
  shouldIncludeRecordInProviderContext
} from '../transcript-converter-common';
import {GEMINI_THINKING_EXTENSION_KIND} from '../../types/transcript';

import type {GeminiThinkingEntry, ToolResultTranscriptRecord, TranscriptExtensionRecord, TranscriptRecord, UserTranscriptRecord} from '../../types/transcript';

// 跨 provider 历史工具调用没有 Gemini 原生签名时使用的官方哨兵值；服务端据此跳过签名校验。
const SKIP_THOUGHT_SIGNATURE_VALIDATOR = 'skip_thought_signature_validator';

export type GeminiTextPart = {
  text: string; // part 原文；仅承载签名时为空字符串。
  thought?: boolean; // true 表示这是模型的可读思考块，而不是答案正文。
  thoughtSignature?: string; // 与 part 绑定的原生签名，多轮续传必须原样回传。
};

export type GeminiInlineDataPart = {
  inlineData: {
    data: string; // base64 图片字节。
    mimeType: string; // 受支持的图片 MIME 类型。
  };
};

export type GeminiFunctionCallPart = {
  functionCall: {
    args: Record<string, unknown>; // 由 argumentsText 解析出的 JSON object。
    id: string; // provider-neutral call id，与本地 tool_call record 一致。
    name: string; // provider-neutral 工具名。
  };
  thoughtSignature?: string; // 该 functionCall 的原生签名或跨 provider 哨兵签名。
};

export type GeminiFunctionResponsePart = {
  functionResponse: {
    id: string; // 与 functionCall 成对回传的 call id。
    name: string; // 与 functionCall 相同的工具名。
    response: Record<string, unknown>; // 成功为 `{content}`，失败为 `{error}`。
    parts?: GeminiInlineDataPart[]; // 工具结果附带的图片，按记录顺序排列。
  };
};

export type GeminiPart = GeminiTextPart | GeminiInlineDataPart | GeminiFunctionCallPart | GeminiFunctionResponsePart;

export type GeminiContent = {
  parts: GeminiPart[]; // 同一 turn 内按协议顺序排列的 part。
  role: 'user' | 'model'; // Gemini 只有用户与模型两种 turn 角色。
};

export type GeminiTranscriptProjection = {
  contents: GeminiContent[]; // 按对话顺序排列的 turn 列表，不包含 system 记录。
  systemInstruction?: {parts: GeminiTextPart[]}; // 合并后的顶层系统指令。
};

/**
 * 把本地 transcript 投影为 Gemini GenerateContent 请求上下文。
 * 同一模型回合的思考块、答案正文与并行 functionCall 聚合成一条 `model` content，
 * 相邻 tool_result 缓冲成一条 `user` content；拆散会让签名与 functionCall 分离并被服务端拒绝。
 */
function convertTranscriptToGeminiContents(records: TranscriptRecord[]): GeminiTranscriptProjection {
  const contents: GeminiContent[] = [];
  const systemParts: string[] = [];
  const knownToolCallNames = new Map<string, string>();
  const invalidToolCallFeedback = new Map<string, string>();
  let currentModel: GeminiContent | null = null;
  let currentTurnSignatures = new Map<string, string>();
  let pendingToolResults: GeminiContent | null = null;

  /**
   * 关闭当前模型 turn：先用本 turn 自己的签名条目回填 functionCall，再判定哨兵签名。
   * 签名必须按 turn 隔离：历史上存在跨轮重复的 call id（例如两轮都没有服务端 id 时的合成 id），
   * 全局收集后统一回填会把后一轮的签名写到前一轮的 functionCall 上，服务端会判定签名不匹配。
   */
  const closeModelTurn = (): void => {
    if (currentModel === null) {
      return;
    }

    applyToolCallSignatures(currentModel.parts, currentTurnSignatures);
    applySignatureFallback(currentModel.parts);
    currentModel = null;
    currentTurnSignatures = new Map();
  };

  /**
   * 写出缓冲的 functionResponse 文本。工具结果是 `user` turn，必须整体落在上一段模型 turn 之后；
   * 只有真正写出时才结束当前模型 turn，让思考 + 正文 + 并行 functionCall 保持同一条 content。
   */
  const flushToolResults = (): void => {
    if (pendingToolResults === null) {
      return;
    }

    closeModelTurn();
    contents.push(pendingToolResults);
    pendingToolResults = null;
  };

  /** 取得当前模型 turn；若上一段工具结果尚未写出，先写出以保持 turn 顺序。 */
  const modelTurn = (): GeminiContent => {
    flushToolResults();

    if (currentModel === null) {
      currentModel = {parts: [], role: 'model'};
      contents.push(currentModel);
    }

    return currentModel;
  };

  for (const record of records) {
    if (!shouldIncludeRecordInProviderContext(record)) {
      continue;
    }

    switch (record.role) {
      case 'system':
        // system 记录只进 systemInstruction，不打断工具结果缓冲。
        if (record.text.trim() !== '') {
          systemParts.push(record.text);
        }
        break;
      case 'user':
        closeModelTurn();
        flushToolResults();
        contents.push({parts: createUserParts(record), role: 'user'});
        break;
      case 'shell':
        if (record.includeInContext === false) {
          break;
        }
        closeModelTurn();
        flushToolResults();
        contents.push({parts: [{text: formatShellRecordForProvider(record)}], role: 'user'});
        break;
      case 'assistant':
        // 文本可能出现在思考或工具调用之前，因此并入当前模型 turn 而不是新建一条。
        if (record.text !== '') {
          modelTurn().parts.push({text: record.text});
        }
        break;
      case 'extension':
        if (record.extension.kind !== GEMINI_THINKING_EXTENSION_KIND) {
          // 其他 provider 的私有扩展只服务各自协议，不得发给 Gemini。
          break;
        }
        appendThinkingParts(modelTurn().parts, record.extension.parts, currentTurnSignatures);
        break;
      case 'tool_call': {
        const args = parseJsonObjectText(record.argumentsText);

        if (args === null) {
          // 参数不是合法 JSON object 时无法构造 functionCall，改为在下一轮用文本反馈要求重试。
          invalidToolCallFeedback.set(record.toolCallId, formatInvalidToolCallFeedback(record));
          closeModelTurn();
          flushToolResults();
          break;
        }

        modelTurn().parts.push({functionCall: {args, id: record.toolCallId, name: record.toolName}});
        knownToolCallNames.set(record.toolCallId, record.toolName);
        break;
      }
      case 'tool_result': {
        const feedback = consumeInvalidToolResultFeedback(record, invalidToolCallFeedback);

        if (feedback !== null) {
          closeModelTurn();
          flushToolResults();
          contents.push({parts: [{text: feedback}], role: 'user'});
          break;
        }

        const toolName = knownToolCallNames.get(record.toolCallId);

        if (toolName === undefined) {
          // 没有配对 functionCall 的历史结果不能进入请求，否则整个 turn 结构非法。
          closeModelTurn();
          flushToolResults();
          break;
        }

        if (pendingToolResults === null) {
          pendingToolResults = {parts: [], role: 'user'};
        }
        pendingToolResults.parts.push(createFunctionResponsePart(record, toolName));
        break;
      }
      default:
        break;
    }
  }

  flushToolResults();
  closeModelTurn();

  return {
    contents,
    ...(systemParts.length > 0 ? {systemInstruction: {parts: systemParts.map((text) => ({text}))}} : {})
  };
}

function createUserParts(record: UserTranscriptRecord): GeminiPart[] {
  return [
    {text: record.text},
    ...getValidImageAttachments(record).map(createInlineDataPart)
  ];
}

function createInlineDataPart(attachment: {dataBase64: string; mediaType: string}): GeminiInlineDataPart {
  return {inlineData: {data: attachment.dataBase64, mimeType: attachment.mediaType}};
}

/**
 * 还原一条 gemini_thinking 记录：思考块与空文本签名块成为模型 turn 的前导 part，
 * 绑定 callId 的签名只登记到当前 turn 的映射表，turn 关闭时按 id 回填。
 */
function appendThinkingParts(parts: GeminiPart[], entries: GeminiThinkingEntry[], turnSignatures: Map<string, string>): void {
  for (const entry of entries) {
    if (entry.toolCallId !== undefined) {
      if (entry.thoughtSignature) {
        turnSignatures.set(entry.toolCallId, entry.thoughtSignature);
      }
      continue;
    }

    const text = entry.text ?? '';
    const thoughtSignature = entry.thoughtSignature;

    if (text === '' && !thoughtSignature) {
      continue;
    }

    parts.push({
      text,
      ...(entry.thought ? {thought: true} : {}),
      ...(thoughtSignature ? {thoughtSignature} : {})
    });
  }
}

function createFunctionResponsePart(record: ToolResultTranscriptRecord, toolName: string): GeminiFunctionResponsePart {
  const images = getValidImageAttachments(record).map(createInlineDataPart);

  return {
    functionResponse: {
      id: record.toolCallId,
      name: toolName,
      response: record.ok === false ? {error: record.text} : {content: record.text},
      ...(images.length > 0 ? {parts: images} : {})
    }
  };
}

function applyToolCallSignatures(parts: GeminiPart[], signatures: Map<string, string>): void {
  for (const part of parts) {
    if (!isFunctionCallPart(part) || part.thoughtSignature !== undefined) {
      continue;
    }

    const signature = signatures.get(part.functionCall.id);

    if (signature !== undefined) {
      part.thoughtSignature = signature;
    }
  }
}

/**
 * 同一模型 turn 内没有任何已签名 functionCall 时，为第一个补齐哨兵签名。
 * 历史工具调用可能来自其他 provider，服务端会因缺少 Gemini 原生签名直接拒绝请求。
 */
function applySignatureFallback(parts: GeminiPart[]): void {
  const functionCalls = parts.filter(isFunctionCallPart);

  if (functionCalls.length === 0 || functionCalls.some((part) => part.thoughtSignature !== undefined)) {
    return;
  }

  functionCalls[0].thoughtSignature = SKIP_THOUGHT_SIGNATURE_VALIDATOR;
}

function isFunctionCallPart(part: GeminiPart): part is GeminiFunctionCallPart {
  return 'functionCall' in part;
}

function createGeminiThinkingRecord(parts: GeminiThinkingEntry[]): TranscriptExtensionRecord {
  return {
    role: 'extension',
    text: '',
    extension: {
      kind: GEMINI_THINKING_EXTENSION_KIND,
      parts
    }
  };
}

export {
  SKIP_THOUGHT_SIGNATURE_VALIDATOR,
  convertTranscriptToGeminiContents,
  createGeminiThinkingRecord
};
