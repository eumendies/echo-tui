/**
 * choice surface 的共享文本净化与标题拼接。
 *
 * surface 文本可能来自模型参数或子 Agent 名称等外部来源，进入布局前必须剥离控制字符，
 * 避免 CR 覆盖与 ANSI 注入。inline card、question、permission 三个 renderer 共用同一份字段清单，
 * 新增可显示字段时只改这里。
 */
import {sanitizeTerminalText} from '../../../terminal/control-chars';

import type {ChoiceCommandSurface} from '../../../types/command';

/** 净化 choice surface 的全部可显示文本；未提供的可选字段保持原样。 */
export function sanitizeChoiceSurface(surface: ChoiceCommandSurface): ChoiceCommandSurface {
  return {
    ...surface,
    title: sanitizeTerminalText(surface.title),
    ...(surface.source !== undefined ? {source: sanitizeTerminalText(surface.source)} : {}),
    ...(surface.message !== undefined ? {message: sanitizeTerminalText(surface.message)} : {}),
    ...(surface.messageTitle !== undefined ? {messageTitle: sanitizeTerminalText(surface.messageTitle)} : {}),
    ...(surface.messageMeta !== undefined ? {messageMeta: sanitizeTerminalText(surface.messageMeta)} : {}),
    optionsTitle: sanitizeTerminalText(surface.optionsTitle),
    options: surface.options.map((option) => ({
      ...option,
      label: sanitizeTerminalText(option.label),
      ...(option.description !== undefined ? {description: sanitizeTerminalText(option.description)} : {}),
      ...(option.inlineInput ? {
        inlineInput: {
          ...option.inlineInput,
          placeholder: sanitizeTerminalText(option.inlineInput.placeholder),
          ...(option.inlineInput.displayPlaceholder !== undefined
            ? {displayPlaceholder: sanitizeTerminalText(option.inlineInput.displayPlaceholder)}
            : {}),
          text: sanitizeTerminalText(option.inlineInput.text)
        }
      } : {})
    })),
    ...(surface.tabs ? {tabs: surface.tabs.map((tab) => ({...tab, label: sanitizeTerminalText(tab.label)}))} : {}),
    ...(surface.validationMessage !== undefined
      ? {validationMessage: sanitizeTerminalText(surface.validationMessage)}
      : {})
  };
}

/** 卡片/面板标题：来源标签显式拼接，渲染层不再反解析标题字符串。 */
export function formatChoiceSurfaceTitle(surface: ChoiceCommandSurface): string {
  return surface.source ? `${surface.title} · ${surface.source}` : surface.title;
}
