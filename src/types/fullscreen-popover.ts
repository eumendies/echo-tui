export type StatusLinePopoverItem = {
  label: string; // 左栏展示的模型名或推理强度。
  provider?: string; // 仅模型选项的右栏辅助信息。
};

export type StatusLinePopoverSnapshot = {
  kind: 'status-line-picker'; // 供 fullscreen 帧布局选择浮层实现。
  menu: 'model' | 'effort'; // 同一个列表面板支持两类会话设置。
  items: StatusLinePopoverItem[]; // 顺序与选择区域的下标一致。
  selectedIndex: number; // 键盘焦点下标，移动焦点不提交。
};

/** 一帧至多投影一个浮层；新的布局只需在此增加快照变体。 */
export type FullscreenPopoverSnapshot = StatusLinePopoverSnapshot;

export type ActiveFullscreenPopover = {
  owner: string; // 输入仲裁选中的消费者身份，也用于标记本帧的浮层命中区域。
  snapshot: FullscreenPopoverSnapshot; // 控制器提供的绘制数据，不含回调和屏幕坐标。
};
