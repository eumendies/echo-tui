import {DEFAULT_TUI_THEME, type TuiTheme} from '../../config/theme-config';
import * as ansi from '../../terminal/ansi';
import {sanitizeTerminalText} from '../../terminal/control-chars';
import {markdownStyle} from '../colors';

export type TextStyle = (text: string) => string;

export type StyledSpan = {
  text: string;
  style?: TextStyle;
  link?: string; // 已校验的 OSC 8 目标；仅在第 1 层可见文本组装时应用。
};

type InlineMatch = {
  start: number;
  end: number;
  text: string;
  style: TextStyle;
  link?: string; // 已校验的 OSC 8 目标，非法目标不设置。
};

const SENTENCE_PUNCTUATION = new Set(['.', ',', ';', ':', '!', '?', '。', '，', '；', '：', '！', '？']);
const BARE_URL_PATTERN = /https?:\/\/[^\s<>"'`。，、；：！？）]+/u;
const ALLOWED_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);
const CONTROL_OR_WHITESPACE = /[\s\u0000-\u001f\u007f-\u009f]/u;
const MAX_HYPERLINK_TARGET_LENGTH = 2048;

type InlineScanState = {
  links: InlineMatch[]; // 已识别的 Markdown link，按 start 升序。
  linkIndex: number; // 下一个待检查 link 下标；随解析位置单调推进。
  bareUrls: InlineMatch[]; // 已通过校验的裸 URL，按 start 升序。
  bareUrlIndex: number; // 下一个待检查裸 URL 下标；随解析位置单调推进。
};

/**
 * 解析普通文本中的 inline Markdown span；不支持时保留原文。
 *
 */
export function parseInlineSpans(text: string, theme: TuiTheme = DEFAULT_TUI_THEME): StyledSpan[] {
  const spans: StyledSpan[] = [];
  const scan = createInlineScanState(text, theme);
  let index = 0;

  function pushPlain(end: number): void {
    if (end > index) {
      spans.push({ text: text.slice(index, end) });
    }
  }

  while (index < text.length) {
    const match = findNextInline(text, index, theme, scan);

    if (!match) {
      spans.push({ text: text.slice(index) });
      break;
    }

    pushPlain(match.start);
    spans.push({ text: match.text, style: match.style, ...(match.link ? {link: match.link} : {}) });
    index = match.end;
  }

  return spans.length > 0 ? spans : [{ text }];
}

/**
 * 合并同样式的相邻 span，避免重复打开/关闭 ANSI 样式。
 *
 */
export function mergeAdjacentSpans(spans: StyledSpan[]): StyledSpan[] {
  const merged: StyledSpan[] = [];

  for (const span of spans) {
    const previous = merged[merged.length - 1];

    if (previous && previous.style === span.style && previous.link === span.link) {
      previous.text += span.text;
    } else {
      merged.push({ ...span });
    }
  }

  return merged;
}

/**
 * 查找下一个保守可识别 inline Markdown 片段。
 *
 */
function findNextInline(text: string, from: number, theme: TuiTheme, scan: InlineScanState): InlineMatch | null {
  const candidates = [findInlineCode(text, from, theme), findInlineLink(scan, from), findBareUrl(scan, from), findInlineStrikethrough(text, from), findInlineBold(text, from, theme), findInlineItalic(text, from, theme)].filter(
    (candidate): candidate is InlineMatch => Boolean(candidate)
  );

  candidates.sort((left, right) => left.start - right.start || left.end - right.end);
  return candidates[0] ?? null;
}

function findInlineCode(text: string, from: number, theme: TuiTheme): InlineMatch | null {
  const start = text.indexOf('`', from);
  if (start < 0) {
    return null;
  }

  const end = text.indexOf('`', start + 1);
  if (end < 0 || end === start + 1) {
    return null;
  }

  return { start, end: end + 1, text: text.slice(start + 1, end), style: (value) => markdownStyle(theme, 'inlineCode', value) };
}

function findInlineStrikethrough(text: string, from: number): InlineMatch | null {
  const start = text.indexOf('~~', from);
  if (start < 0) {
    return null;
  }

  const end = text.indexOf('~~', start + 2);
  if (end < 0 || end === start + 2) {
    return null;
  }

  return { start, end: end + 2, text: text.slice(start + 2, end), style: ansi.strikethrough };
}

function findInlineBold(text: string, from: number, theme: TuiTheme): InlineMatch | null {
  const start = text.indexOf('**', from);
  if (start < 0) {
    return null;
  }

  const end = text.indexOf('**', start + 2);
  if (end < 0 || end === start + 2) {
    return null;
  }

  return { start, end: end + 2, text: text.slice(start + 2, end), style: (value) => markdownStyle(theme, 'bold', value) };
}

function findInlineItalic(text: string, from: number, theme: TuiTheme): InlineMatch | null {
  const start = findSingleAsterisk(text, from);
  if (start < 0) {
    return null;
  }

  const end = findSingleAsterisk(text, start + 1);
  if (end < 0 || end === start + 1) {
    return null;
  }

  return { start, end: end + 1, text: text.slice(start + 1, end), style: (value) => markdownStyle(theme, 'italic', value) };
}

/**
 * 预扫描 Markdown link 与裸 URL，避免每处理一个 inline span 都重新遍历剩余文本。
 */
function createInlineScanState(text: string, theme: TuiTheme): InlineScanState {
  return {
    links: collectInlineLinks(text, theme),
    linkIndex: 0,
    bareUrls: collectBareUrls(text, theme),
    bareUrlIndex: 0
  };
}

function findInlineLink(scan: InlineScanState, from: number): InlineMatch | null {
  while (scan.linkIndex < scan.links.length && scan.links[scan.linkIndex].start < from) {
    scan.linkIndex += 1;
  }

  return scan.links[scan.linkIndex] ?? null;
}

function findBareUrl(scan: InlineScanState, from: number): InlineMatch | null {
  while (scan.bareUrlIndex < scan.bareUrls.length && scan.bareUrls[scan.bareUrlIndex].start < from) {
    scan.bareUrlIndex += 1;
  }

  return scan.bareUrls[scan.bareUrlIndex] ?? null;
}

function collectInlineLinks(text: string, theme: TuiTheme): InlineMatch[] {
  const links: InlineMatch[] = [];
  const lastClose = text.lastIndexOf(')');
  let search = 0;

  while (search < text.length) {
    const start = text.indexOf('[', search);
    if (start < 0) break;

    const labelEnd = text.indexOf(']', start + 1);
    if (labelEnd < 0) break;
    if (lastClose < labelEnd + 2) break;

    const newline = text.indexOf('\n', start);
    if (newline >= 0 && newline < labelEnd) {
      search = newline + 1;
      continue;
    }

    if (text[labelEnd + 1] !== '(') {
      search = labelEnd + 1;
      continue;
    }

    const link = parseInlineLinkAt(text, start, labelEnd, theme);
    if (link) {
      links.push(link);
      search = link.end;
    } else {
      search = labelEnd + 1;
    }
  }

  return links;
}

/**
 * 解析单个 Markdown link，目标支持平衡圆括号；无法闭合时返回 null，避免生成截断目标。
 */
function parseInlineLinkAt(text: string, start: number, labelEnd: number, theme: TuiTheme): InlineMatch | null {
  if (labelEnd <= start + 1) {
    return null;
  }

  let depth = 1;
  let cursor = labelEnd + 2;

  for (; cursor < text.length; cursor += 1) {
    const char = text[cursor];

    if (char === '\n') {
      return null;
    }

    if (char === '(') {
      depth += 1;
    } else if (char === ')') {
      depth -= 1;
      if (depth === 0) break;
    }
  }

  if (depth !== 0 || cursor >= text.length) {
    return null;
  }

  const label = text.slice(start + 1, labelEnd);
  const target = text.slice(labelEnd + 2, cursor);
  if (target === '') {
    return null;
  }

  const link = sanitizeHyperlinkTarget(target);
  return {
    start,
    end: cursor + 1,
    text: `${sanitizeTerminalText(label)} (${sanitizeTerminalText(target)})`,
    style: (value) => markdownStyle(theme, 'link', value),
    ...(link ? {link} : {})
  };
}

function collectBareUrls(text: string, theme: TuiTheme): InlineMatch[] {
  const urls: InlineMatch[] = [];
  const pattern = new RegExp(BARE_URL_PATTERN.source, 'gu');

  for (const match of text.matchAll(pattern)) {
    const candidate = trimBareUrlCandidate(match[0]);
    if (!sanitizeHyperlinkTarget(candidate)) {
      continue;
    }

    urls.push({
      start: match.index,
      end: match.index + candidate.length,
      text: candidate,
      style: (value) => markdownStyle(theme, 'link', value),
      link: candidate
    });
  }

  return urls;
}

/**
 * 保守剥离裸 URL 的句末标点，以及没有对应左括号的右括号。
 */
function trimBareUrlCandidate(value: string): string {
  let end = value.length;
  let openParens = 0;
  let closeParens = 0;
  let openBrackets = 0;
  let closeBrackets = 0;

  for (const char of value) {
    if (char === '(') openParens += 1;
    if (char === ')') closeParens += 1;
    if (char === '[') openBrackets += 1;
    if (char === ']') closeBrackets += 1;
  }

  while (end > 0) {
    const char = value[end - 1];

    if (SENTENCE_PUNCTUATION.has(char)) {
      end -= 1;
      continue;
    }

    if (char === ')' && closeParens > openParens) {
      closeParens -= 1;
      end -= 1;
      continue;
    }

    if (char === ']' && closeBrackets > openBrackets) {
      closeBrackets -= 1;
      end -= 1;
      continue;
    }

    break;
  }

  return value.slice(0, end);
}

/**
 * 校验 Markdown 目标是否可以安全写入 OSC 8。只接受可被 URL 解析器识别的
 * http/https/mailto，并拒绝控制字符与空白，避免把外部文本拼成额外控制序列。
 */
function sanitizeHyperlinkTarget(target: string): string | null {
  if (target === '' || target.length > MAX_HYPERLINK_TARGET_LENGTH || CONTROL_OR_WHITESPACE.test(target)) {
    return null;
  }

  try {
    const url = new URL(target);
    return ALLOWED_PROTOCOLS.has(url.protocol) ? target : null;
  } catch {
    return null;
  }
}

function findSingleAsterisk(text: string, from: number): number {
  for (let index = from; index < text.length; index += 1) {
    if (text[index] !== '*') {
      continue;
    }

    if (text[index - 1] === '*' || text[index + 1] === '*') {
      continue;
    }

    return index;
  }

  return -1;
}
