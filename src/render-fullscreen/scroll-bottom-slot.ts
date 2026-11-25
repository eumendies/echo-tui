/**
 * fullscreen footer 首行槽位：跟随态是空行，回看态是「回到底部」控件。
 *
 * 共享布局把 footer 组织为 `[spacer, 输入 surface, 状态行]`；全屏抑制 pending 预览后
 * spacer 恒为首行。本模块只替换这一行的文本并自行产出区域，因此 footer 行数、
 * 会话窗口高度与 footer 的屏幕首行位置都不随回看态变化。
 */
import * as ansi from '../terminal/ansi';
import {activeBackground, resolveFooterTheme, tokenText} from '../render/colors';
import {clampPlainText} from '../render/footer/text';
import {displayWidth, safeRenderWidth} from '../render/layout';
import {createPointerRegionKey} from '../render/pointer-frame';

import type {TuiTheme} from '../render/colors';
import type {PointerClickTarget, PointerRegion} from '../types/pointer';

// 控件文本两侧各留一格背景，形成可点击的胶囊；不加箭头，避免窄终端下挤掉文案。
const SCROLL_BOTTOM_LABEL = ' 回到底部 ';
const SCROLL_BOTTOM_OWNER = 'composer';
const SCROLL_BOTTOM_TARGET: PointerClickTarget = {kind: 'composer', control: 'scroll_bottom'};

/** 控件区域身份；渲染层用它比较 `RenderState.hoveredRegionId`，不复制键格式。 */
export const SCROLL_BOTTOM_REGION_KEY = createPointerRegionKey({owner: SCROLL_BOTTOM_OWNER, kind: 'click', target: SCROLL_BOTTOM_TARGET});

export type ScrollBottomSlotOptions = {
  scrollBack: boolean; // 是否处于回看态（视口偏移大于 0）。
  hovered: boolean; // 指针是否停在该控件上；只影响视觉，不改变任何业务状态。
  mouseInteractionEnabled: boolean; // 关闭时只显示文本，不产出可命中区域。
  theme: TuiTheme; // 终端主题，决定背景与前景色。
};

export type ScrollBottomSlot = {
  line: string; // 覆盖 footer 首行的整行文本（单行）。
  region: PointerRegion | null; // 文本区间的可命中区域；行号相对 footer 且恒为 0。
};

/**
 * 生成 footer 首行槽位；跟随态返回 null，表示沿用共享布局的空行。
 *
 * 先按安全宽度裁剪纯文本再套样式：全屏关闭了自动换行，超宽行会被终端截断，
 * 因此命中区间必须由裁剪后的可见文本推导，才能与用户看到的内容一致。
 */
export function renderScrollBottomSlot(width: number, options: ScrollBottomSlotOptions): ScrollBottomSlot | null {
  if (!options.scrollBack) {
    return null;
  }

  const theme = resolveFooterTheme(options.theme);
  // clampPlainText 保证裁剪结果非空且不超过 safeRenderWidth，居中差值因此不会为负；
  // max(0) 只是防御：raw mode + alternate screen 下若让负值进入 ' '.repeat 抛 RangeError，
  // 整个 TUI 会当场挂死，宁可控件位置错位也不要在这条渲染路径上崩。
  const label = clampPlainText(SCROLL_BOTTOM_LABEL, width);
  const labelWidth = displayWidth(label);
  const start = Math.max(0, Math.floor((safeRenderWidth(width) - labelWidth) / 2));
  const rendered = options.hovered
    ? activeBackground(theme, ansi.bold(tokenText(theme, 'accentStrong', label)))
    : activeBackground(theme, tokenText(theme, 'muted', label));

  return {
    line: `${' '.repeat(start)}${rendered}`,
    region: options.mouseInteractionEnabled
      ? {
        kind: 'click',
        space: 'footer',
        owner: SCROLL_BOTTOM_OWNER,
        target: SCROLL_BOTTOM_TARGET,
        rowStart: 0,
        rowEnd: 0,
        columnStart: start + 1,
        columnEnd: start + labelWidth,
        hover: 'highlight'
      }
      : null
  };
}
