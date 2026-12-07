import type {ContextUsage} from './agent';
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

/** 瞬态通知浮层：不参与输入仲裁或 transcript 记录，可在启用鼠标时点击卡片。 */
export type NoticePopoverSnapshot = {
  kind: 'notice'; // 与菜单浮层区分：不接管焦点、不压暗会话，仅卡片可点击。
  level: NoticeLevel; // 决定卡片竖条颜色与驻留时长语义。
  text: string; // 卡片主行原始文本；渲染层负责净化、折行与截断。
  detail?: string; // 可选补充说明；只有在卡片还有行数时才绘制。
};

/**
 * 只读信息卡片：通栏接管焦点但没有选项、提交与滚轮，整卡与遮罩共用同一个关闭语义。
 */
export type ContextUsagePopoverSnapshot = {
  kind: 'context-usage'; // 供 fullscreen 帧布局选择浮层实现。
  title: string; // 卡片标题，例如「上下文占用」。
  usage: ContextUsage; // 当前生效的 provider usage；渲染层只读，不缓存。
};

/** 一帧至多投影一个浮层；新的布局只需在此增加快照变体。 */
export type FullscreenPopoverSnapshot = ListPopoverSnapshot | NoticePopoverSnapshot | ContextUsagePopoverSnapshot;

export type ActiveFullscreenPopover = {
  owner: string; // 输入仲裁选中的消费者身份，也用于标记本帧的浮层命中区域。
  snapshot: FullscreenPopoverSnapshot; // 控制器提供的绘制数据，不含回调和屏幕坐标。
  instance?: number; // 通知的瞬时代次，用于区分新旧卡片；不写入持久化记录。
};
