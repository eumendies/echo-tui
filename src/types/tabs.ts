/**
 * 标签栏与标签浮层的纯协议类型。
 *
 * 这里只描述「一个标签此刻如何展示」与浮层快照，不含控制器、运行时与屏幕坐标：
 * 渲染层按快照画槽位，外壳按同一份快照决定焦点与命中，两边不各自缓存一份状态。
 */

/** 标签的展示状态；标题已由调用方归一化为单行。 */
export type TabBarItem = {
  id: string; // 标签稳定身份，跨帧不变。
  title: string; // 槽位主文本；会话尚未产生标题时是占位标题。
  active: boolean; // 是否为唯一活动标签。
  running: boolean; // 该标签是否有运行中的 assistant turn 或 shell 命令。
  unread: boolean; // 是否有用户尚未查看的完成或失败结果。
  waiting: boolean; // 是否正在等待工具审批或用户回答。
};

/** 整条标签栏的绘制输入；槽位窗口与降级由渲染层按可用宽度推导。 */
export type TabBarRenderState = {
  items: TabBarItem[]; // 按标签集合顺序；渲染层只显示其中一段连续窗口。
  shimmerStep: number; // 运行中亮带的步进；没有运行中标签时不再推进。
  listOpen?: boolean; // 溢出列表是否正打开；入口据此保持强调态，作为「已展开」反馈。
  hoveredRegionId?: string; // 当前 hover 的指针区域身份，与 footer 共用同一份回填。
};

/** 标签栏浮层：溢出列表与关闭确认；两者自身的焦点与选择只走鼠标，标签快捷键按同名动作执行。 */
export type TabOverlayRenderState =
  | {
    kind: 'tab-list'; // 溢出列表：全部标签与当前标记。
    items: TabBarItem[]; // 与标签栏同源；渲染层按选中项推导可见窗口。
    selectedIndex: number; // 滚轮与 hover 共用的焦点下标。
    hoveredId?: string; // 指针当前悬停的行所对应的标签 id；有值时覆盖 selectedIndex 的高亮。
  }
  | {
    kind: 'close-confirm'; // 关闭确认：贴住关闭按钮的卡片，逐条说明会中断什么。
    reasons: string[]; // 关闭风险条目；渲染层逐条展示，最多 3 行。
    focusedAction: 'cancel-close' | 'confirm-close'; // 键盘焦点所在按钮；默认落在安全的一侧。
    hoveredAction?: 'cancel-close' | 'confirm-close'; // 指针悬停的按钮；强调弱于键盘焦点，且不改变 Enter 含义。
  };

/** 一帧的标签栏投影：条带与浮层一起交给整帧布局，缺省表示后端没有标签栏。 */
export type TabFrameRender = {
  tabBar: TabBarRenderState; // 首行条带内容。
  tabOverlay: TabOverlayRenderState | null; // 当前打开的标签浮层；没有时为 null。
  preview?: TabPreviewSnapshot; // 悬停预览的已排版快照；只在悬停非活动标签时提供。
};

/**
 * 标签悬停预览的快照。
 *
 * 行是**已渲染**的会话尾部（含主题 ANSI），与主窗口共用同一套投影；因此它与排版宽度绑定，
 * 列宽变化后必须重排而不是缩放（排版宽度是外壳缓存键的一部分）。外壳只在悬停发生时算一次，
 * 帧层只负责摆放。
 */
export type TabPreviewSnapshot = {
  id: string; // 目标标签身份；帧层据此从标签栏区域里取锚点。
  lines: string[]; // 会话尾部行，按屏幕顺序，不含流式尾部与 banner。
};
