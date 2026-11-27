/**
 * 确认 surface 的整屏页面呈现。
 *
 * 通用外壳：产品名、待执行动作标题、正文、键位提示。页面不携带来源信息，
 * 因此不同命令的确认页共享同一套外观，语义仍由 surface 正文表达。
 */
import * as ansi from '../../terminal/ansi';
import { resolveFooterTheme, tokenText, type FooterTheme } from '../../render/colors';
import { clampPlainText } from '../../render/footer/text';
import { displayWidth, safeRenderWidth, wrapText } from '../../render/layout';
import { calculatePageColumns, isPageTooSmall } from '../../render/footer/page-columns';
import { createPageLayout, pageKeyHint, ROW_HEADER, ROW_RULE_TOP, ROW_TITLE, rowBodyBottom, rowHints, rowRuleBottom } from './page';

import type { ConfirmCommandSurface } from '../../types/command';
import type { FooterLayout } from '../../types/render';
import type { PageSurfaceRenderOptions } from './page';

/** 渲染确认页面。 */
export function renderConfirmPage(surface: ConfirmCommandSurface, options: PageSurfaceRenderOptions): FooterLayout {
  const theme = resolveFooterTheme(options.theme);
  const rows = Math.max(1, options.rows);
  const lines = Array.from({length: rows}, () => '');

  if (isPageTooSmall(options.width, rows)) {
    lines[0] = clampPlainText('Resize terminal · Esc', Math.max(1, safeRenderWidth(options.width)));
    return createPageLayout(lines);
  }

  const {margin, contentWidth} = calculatePageColumns(options.width);
  const indent = ' '.repeat(margin);
  const bodyBottom = rowBodyBottom(rows);
  const bodyBudget = Math.max(0, bodyBottom - (ROW_RULE_TOP + 2) + 1);

  lines[ROW_HEADER] = indent + tokenText(theme, 'accent', ansi.bold('echo'));
  lines[ROW_TITLE] = indent + tokenText(theme, 'white', ansi.bold(clampPlainText(surface.title, contentWidth)));
  lines[ROW_RULE_TOP] = indent + tokenText(theme, 'frame', '─'.repeat(contentWidth));
  lines[rowRuleBottom(rows)] = indent + tokenText(theme, 'frame', '─'.repeat(contentWidth));
  lines[rowHints(rows)] = indent + renderHints(surface, contentWidth, theme);

  const bodyRows = surface.bodyLines.flatMap((line) => wrapText(line, contentWidth, '  '));
  bodyRows.slice(0, bodyBudget).forEach((row, index) => {
    lines[ROW_RULE_TOP + 2 + index] = indent + row;
  });

  return createPageLayout(lines);
}

/** 键位提示只列出该状态可用动作，并在窄终端收起次要说明。 */
function renderHints(surface: ConfirmCommandSurface, width: number, theme: FooterTheme): string {
  const key = (name: string, label: string, token?: keyof FooterTheme['colors']): string => pageKeyHint(theme, name, label, token);
  const confirm = key('Enter', surface.confirmLabel, 'accentStrong');
  const cancel = key('Esc', surface.cancelLabel);
  const full = `${confirm}  ${cancel}`;

  return displayWidth(full) <= width ? full : cancel;
}
