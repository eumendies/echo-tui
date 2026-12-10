import {DEFAULT_TUI_THEME, type TuiTheme} from '../../config/theme-config';
import * as ansi from '../../terminal/ansi';
import {markdownStyle} from '../colors';
import {displayWidth, safeRenderWidth, splitGraphemes, stripAnsi, tabCell} from '../layout';
import {mergeAdjacentSpans, type StyledSpan, type TextStyle} from './markdown-inline';

type RenderStyledLineOptions = {
  prefix: string;
  contentPrefix?: string;
  continuationPrefix?: string;
  spans: StyledSpan[];
  width: number;
  lineStyle?: TextStyle;
  theme?: TuiTheme;
};

/**
 * 对 styled spans 做可见宽度换行，再对输出片段应用 ANSI 样式。
 */
function renderStyledLine(options: RenderStyledLineOptions): string[] {
  const theme = options.theme || DEFAULT_TUI_THEME;
  const safeWidth = safeRenderWidth(options.width);
  const visibleContentPrefix = stripAnsi(options.contentPrefix ?? '');
  // continuationPrefix 允许携带 ANSI 样式（如引用竖线着色），宽度计算只取可见字符。
  const visibleContinuationPrefix = stripAnsi(options.continuationPrefix ?? ' '.repeat(displayWidth(visibleContentPrefix)));
  const roleContinuationPrefix = ' '.repeat(displayWidth(options.prefix));
  const firstPrefixWidth = displayWidth(options.prefix) + displayWidth(visibleContentPrefix);
  const continuationPrefixWidth = displayWidth(roleContinuationPrefix) + displayWidth(visibleContinuationPrefix);
  const lines: string[] = [];
  let currentSpans: StyledSpan[] = [];
  let currentWidth = firstPrefixWidth;
  // 当前行的起始列：首行含 role 与内容前缀，续行只含续行前缀。折行判断只读这一份基准。
  let lineBaseWidth = firstPrefixWidth;
  let lineIndex = 0;

  function flushLine(): void {
    const rolePrefix = lineIndex === 0 ? options.prefix : roleContinuationPrefix;
    // 续行优先使用原始 continuationPrefix（可带样式），无则退回纯空白对齐。
    const contentPrefix = lineIndex === 0 ? options.contentPrefix ?? '' : options.continuationPrefix ?? visibleContinuationPrefix;
    lines.push(renderPhysicalLine(rolePrefix, contentPrefix, currentSpans, theme, options.lineStyle));
    currentSpans = [];
    currentWidth = continuationPrefixWidth;
    lineBaseWidth = continuationPrefixWidth;
    lineIndex += 1;
  }

  for (const span of options.spans) {
    for (const char of splitGraphemes(span.text)) {
      // TAB 在这里就展开成空格：渲染行不能留裸 TAB，否则终端展开后列数大于模型。
      let cell = tabCell(char, currentWidth);

      if (currentWidth + cell.width > safeWidth && currentWidth > lineBaseWidth) {
        flushLine();
        // 折行后列号回到新行，制表位要按新列重算。
        cell = tabCell(char, currentWidth);
      }

      currentSpans.push({text: cell.text, style: span.style, link: span.link});
      currentWidth += cell.width;
    }
  }

  flushLine();
  return lines;
}

/**
 * 输出单条物理行，所有 ANSI 样式都在这里闭合。
 */
function renderPhysicalLine(prefix: string, contentPrefix: string, spans: StyledSpan[], theme: TuiTheme, lineStyle?: TextStyle): string {
  const renderedSpans = mergeAdjacentSpans(spans)
    .map((span) => {
      const rendered = span.style ? span.style(span.text) : span.text;
      return span.link ? ansi.hyperlink(span.link, rendered) : rendered;
    })
    .join('');
  const content = `${contentPrefix}${renderedSpans}`;
  return `${styleRolePrefix(prefix, theme)}${lineStyle ? lineStyle(content) : content}`;
}

/**
 * 给 assistant/pending role prefix 上色，缩进行保持原样空格。
 */
function styleRolePrefix(prefix: string, theme: TuiTheme = DEFAULT_TUI_THEME): string {
  return prefix.trim().length > 0 ? markdownStyle(theme, 'rolePrefix', prefix) : prefix;
}

export {renderStyledLine, styleRolePrefix};
export type {RenderStyledLineOptions};
