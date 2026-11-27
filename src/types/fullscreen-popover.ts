import type {NoticeLevel} from './notice';

export type ListPopoverItem = {
  label: string; // 主文本：模型名、推理强度或会话标题。
  meta?: string; // 右对齐的次要信息：模型 provider 或会话更新时间。
  badge?: string; // 行尾状态徽标，例如会话浮层标出的「当前」。
};

/**
 * 通用的列表浮层快照：模型、推理强度与会话切换共用同一份渲染。
 *
 * 浮层语义（提交到哪、如何取候选）留在各自控制器里，渲染器只消费标题与条目。
 */
export type ListPopoverSnapshot = {
  kind: 'list-picker'; // 供 fullscreen 帧布局选择浮层实现。
  title: string; // 卡片标题，例如 选择模型 / 推理强度 / 切换会话。
  items: ListPopoverItem[]; // 顺序与选择区域的下标一致。
  selectedIndex: number; // 键盘焦点下标，移动焦点不提交。
};

/** 瞬态通知浮层：只覆盖显示，不参与输入仲裁、指针命中与 transcript 记录。 */
export type NoticePopoverSnapshot = {
  kind: 'notice'; // 与菜单浮层区分：合成方式、降焦与遮挡语义都不同。
  level: NoticeLevel; // 决定卡片竖条、图标与驻留时长语义。
  text: string; // 卡片主行原始文本；渲染层负责净化、折行与截断。
  detail?: string; // 可选补充说明；只有在卡片还有行数时才绘制。
};

/** 一帧至多投影一个浮层；新的布局只需在此增加快照变体。 */
export type FullscreenPopoverSnapshot = ListPopoverSnapshot | NoticePopoverSnapshot;

export type ActiveFullscreenPopover = {
  owner: string; // 输入仲裁选中的消费者身份，也用于标记本帧的浮层命中区域。
  snapshot: FullscreenPopoverSnapshot; // 控制器提供的绘制数据，不含回调和屏幕坐标。
};
