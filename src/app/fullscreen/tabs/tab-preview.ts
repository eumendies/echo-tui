/**
 * 悬停预览的快照来源：决定「现在该不该有预览」，并为同一段悬停冻结一份行。
 *
 * 只有 hover 身份、活动标签、排版列宽或主题对象变化时才重新投影。因此后台标签在
 * 悬停期间继续产生记录、继续流式输出，预览行都不动——快照回答「刚才是什么样」，
 * 不是第二个实时视图；指针移开再移回才会得到新内容。
 *
 * 不成立时连快照一起丢掉：目标标签一旦变成活动标签，它在活动期间还会继续产生记录，
 * 留着旧快照会让「切走再悬停」看到过期的画面。
 */
import { parseTabHoverTarget } from '../../../input/tab-hover';
import { DEFAULT_RENDER_PREFERENCES } from '../../../config/app-settings-config';
import { renderTabPreviewText } from '../../../render-fullscreen/overlay/tab-preview';

import type { TuiTheme } from '../../../config/theme-config';
import type { TranscriptRecord } from '../../../types/transcript';
import type { TabPreviewSnapshot } from '../../../types/tabs';

/** 一份已排版的快照；四个字段一起构成「这行属于谁、按什么宽度和主题排的」。 */
type CachedTabPreview = {
  key: string; // hover 区域身份与活动标签身份的组合；两者变化都意味着悬停语义变了。
  columns: number; // 排版时的终端列数；行与宽度绑定，换宽度必须重排。
  theme: TuiTheme; // 排版时的主题对象；主题切换会换成新对象，按引用比较即可。
  lines: string[]; // 已排版并已应用样式的会话尾部行。
};

type TabPreviewOptions = {
  getHoveredRegionId: () => string | null; // 指针路由记录的 hover 区域身份。
  getActiveTabId: () => string | null; // 当前活动标签；活动标签不预览自己。
  getColumns: () => number; // 当前终端列数。
  getRows: () => number; // 当前终端行数；正文预算随它变化。
  getTheme: () => TuiTheme; // 当前主题对象，按引用比较。
  getRecords: (id: string) => TranscriptRecord[] | null; // 目标标签的驻留记录；标签已关闭时返回 null。
  getShowReasoningSummary: () => boolean; // 预览只跟随这一项用户设置，其余渲染偏好取默认值。
};

/**
 * 创建预览来源；返回的读取函数每次绘制调用一次，但只在键变化时真正排版。
 *
 * 预览只对非活动标签的 `activate` 区域生效：关闭位、新建与溢出入口的 hover
 * 仍只是普通的悬停高亮。
 */
function createTabPreviewSource(options: TabPreviewOptions): () => TabPreviewSnapshot | undefined {
  let snapshot: CachedTabPreview | null = null;

  return function current(): TabPreviewSnapshot | undefined {
    const hoveredRegionId = options.getHoveredRegionId();
    const target = parseTabHoverTarget(hoveredRegionId ?? undefined);
    const activeTabId = options.getActiveTabId();

    if (target === null || target.action !== 'activate' || target.id === activeTabId) {
      snapshot = null;
      return undefined;
    }

    const columns = options.getColumns();
    const rows = options.getRows();
    const theme = options.getTheme();
    const key = `${hoveredRegionId}|${activeTabId || ''}|${rows}`;

    if (snapshot === null || snapshot.key !== key || snapshot.columns !== columns || snapshot.theme !== theme) {
      const records = options.getRecords(target.id) ?? [];
      const lines = renderTabPreviewText(records, columns, rows, theme, {
        ...DEFAULT_RENDER_PREFERENCES,
        showReasoningSummary: options.getShowReasoningSummary()
      });
      snapshot = {key, columns, theme, lines};
    }

    // 目标标签已被关闭时这里拿到的是一份空行快照，帧层据此不画卡片。
    return {id: target.id, lines: snapshot.lines};
  };
}

export { createTabPreviewSource };
