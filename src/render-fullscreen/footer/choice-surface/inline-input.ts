/**
 * fullscreen 单行行内输入的光标跟随视窗。
 *
 * 宽度不够时优先展示光标附近的尾部并用 `…` 标记被裁掉的前缀；返回的 `cursorOffset` 是
 * 光标在视窗内的显示列偏移，供 surface 换算 footer 光标列。
 */
import {splitGraphemes} from '../../../input/graphemes';
import {clampPlainText} from '../../../render/footer/text';
import {displayWidth} from '../../../render/layout';

/** 计算单行输入的可见文本与光标列偏移；空文本时展示占位符。 */
export function formatInlineInputViewport(text: string, cursor: number, width: number, placeholder: string): {cursorOffset: number; text: string} {
  const safeWidth = Math.max(1, width);
  if (text === '') {
    return {cursorOffset: 0, text: clampPlainText(placeholder, safeWidth)};
  }

  const chars = splitGraphemes(text);
  const cursorIndex = Math.min(Math.max(0, cursor), chars.length);
  const before = chars.slice(0, cursorIndex);
  const beforeText = displayWidth(before.join('')) > safeWidth - 1
    ? `…${takeTailChars(before, Math.max(1, safeWidth - 2))}`
    : before.join('');
  const offset = displayWidth(beforeText);
  const after = chars.slice(cursorIndex).join('');

  return {
    cursorOffset: offset,
    text: `${beforeText}${clampPlainText(after, Math.max(1, safeWidth - offset))}`
  };
}

/** 从尾部按显示宽度取子串；用于长行内输入的左省略视窗。 */
function takeTailChars(chars: string[], width: number): string {
  let result = '';
  let used = 0;

  for (let index = chars.length - 1; index >= 0; index -= 1) {
    const charWidth = displayWidth(chars[index]);
    if (used + charWidth > width) break;
    result = `${chars[index]}${result}`;
    used += charWidth;
  }

  return result;
}
