import {createPromptStore, normalizePromptName} from '../../persistence/prompt-store';
import {sanitizeTerminalText} from '../../terminal/control-chars';

import type {CommandHostApp, SlashCommandDescriptor} from '../../types/command';
import type {UserPrompt} from '../../types/prompt';

// 补全候选需要一段可读说明；未填写描述时退回正文首行，避免多条预设显示成同一句固定文案。
const FALLBACK_DESCRIPTION_MAX_LENGTH = 60;

/**
 * 创建预设提示词受控端口。
 *
 * 存储实例在端口构造时创建一次：它内部的签名缓存让补全这类高频读取不必每帧读盘，
 * 同时仍能发现其它标签或用户手工编辑造成的外部改动。
 */
function createPromptsCommandPort(): CommandHostApp['prompts'] {
  const store = createPromptStore();

  return {
    list() {
      return store.read();
    },
    listDescriptors() {
      const result = store.read();
      // 补全不弹错误：读取失败时安静退化成没有候选，面板会显示真正的原因。
      return result.ok ? result.prompts.map((prompt) => toDescriptor(prompt)) : [];
    },
    save(input) {
      return store.save(input);
    },
    remove(name) {
      return store.remove(name);
    },
    createSubmission(name, argumentsText) {
      const result = store.read();

      if (!result.ok) {
        return {ok: false, reason: 'failed', message: result.error};
      }

      const prompt = result.prompts.find((item) => item.name === normalizePromptName(name));

      if (!prompt) {
        return {ok: false, reason: 'missing'};
      }

      const extra = (argumentsText || '').trim();

      return {
        ok: true,
        text: extra === '' ? prompt.body : `${prompt.body}\n\n${extra}`,
        metadata: {
          promptInvocation: {
            name: prompt.name,
            ...(extra === '' ? {} : {argumentsText: extra})
          }
        }
      };
    }
  };
}

function toDescriptor(prompt: UserPrompt): SlashCommandDescriptor {
  return {
    name: prompt.name,
    // 预设文件允许手工编辑：描述会直接进补全行，必须先剥掉可能混入的终端控制序列。
    description: prompt.description ? sanitizeTerminalText(prompt.description) : createFallbackDescription(prompt.body)
  };
}

/** 取正文首个非空行作为补全说明；截断只影响候选行显示。 */
function createFallbackDescription(body: string): string {
  const line = sanitizeTerminalText(body).split('\n').map((text) => text.trim()).find((text) => text !== '') || '';
  return line.length > FALLBACK_DESCRIPTION_MAX_LENGTH
    ? `${line.slice(0, FALLBACK_DESCRIPTION_MAX_LENGTH)}…`
    : line;
}

export {
  createFallbackDescription,
  createPromptsCommandPort
};
