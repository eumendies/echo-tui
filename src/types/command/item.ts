// command surface 的内容协议：handler 只描述「有哪些事实、开关、条目与动作」，
// 具体列布局、折行与裁剪由 render 层决定，新增视觉效果不需要改 handler。

/**
 * 条目与开关的状态标识。
 * 各 surface 只使用自己语义下的取值，渲染层按已知值本地化：
 * `/memory`、`/mcp` 用启停轴（enabled/disabled），`/agents` 用定义状态轴（active…stale）。
 */
export type SurfaceStatus =
  | 'enabled'
  | 'disabled'
  | 'active'
  | 'shadowed'
  | 'invalid'
  | 'reserved'
  | 'diagnostic'
  | 'stale';

/** 条目附加标记：渲染层按 kind 本地化，command 层只提供领域取值，不写界面文案。 */
export type SurfaceBadge = {
  kind: 'source' | 'capability' | 'enablement'; // 标记维度。
  value: string; // 领域取值，例如 builtin/project/user、readonly/general、enabled/disabled/unavailable。
};

/** 只读事实行：展示当前上下文的字段值，不承载领域实体。 */
export type SurfaceFact = {
  id: string; // 稳定标识；与条目 id 同域，同一 surface 内不得重复。
  label: string; // 字段名。
  value: string; // 字段当前值；空串由渲染层按「未设置」处理。
  note?: string; // 字段的次级说明，渲染为缩进备注行。
  readonly?: boolean; // true 表示只能查看、不能进入编辑；渲染层据此弱化。
  tone?: 'danger' | 'warning'; // 诊断等字段的强调语气，不改变 Enter 行为。
};

/** 可聚焦条目：指向一个领域实体。 */
export type SurfaceItem = {
  id: string; // 领域身份；焦点定位与动作分派都按它解析。
  title: string; // 主文本：实体名称或内容单行预览。
  detail?: string; // 右侧次要文本：描述、计数等。
  note?: string; // 条目下方的次级说明，渲染为缩进备注行。
  status?: SurfaceStatus; // 条目状态；缺省表示该条目没有状态语义。
  badges?: SurfaceBadge[]; // 状态之后的附加标记，按数组顺序展示。
  selected?: boolean; // 多选列表中的选中态；缺省表示该条目不是多选项。
};

/** 可执行动作：执行一次命令，不指向领域实体。 */
export type SurfaceAction = {
  id: string; // 稳定标识；动作分派按它定位。
  title: string; // 动作文案。
  detail?: string; // 动作的右侧提示，例如计数或下一步说明。
  tone?: 'danger'; // 破坏性动作的危险语气，不改变 Enter 行为。
  disabled?: boolean; // 动作当前不可执行；仍可聚焦，但不响应 Enter。
};

/** 当前实体的启停开关；承载状态而非命令，因此与动作分开。 */
export type SurfaceToggle = {
  id: string; // 稳定标识；切换命令按它分派。
  label: string; // 开关名称。
  status: SurfaceStatus; // 当前状态；状态文案由渲染层生成。
};

/**
 * surface 的内容集合。
 *
 * 只表达「有哪些事实、开关、条目与动作，按什么顺序出现」，不含列位置、列宽与行原语选择：
 * 同一份内容在不同宽度下如何排版由渲染层决定。
 * 顺序仍由 command 层给出，因为层级结构本身是领域语义
 * （例如 MCP server 视图的启停开关位于名称之后、transport 之前）。
 */
export type SurfaceContent = {
  entries: SurfaceFocusEntry[]; // 按视觉与导航顺序排列的全部可聚焦项。
};

/**
 * 展开后的可聚焦项；四种成员共用 `entry.id`，消费方无需再写一层 switch 取 id。
 * `group` 是可选的语义分区标识，渲染层决定是否呈现分区标题以及标题文案。
 */
export type SurfaceFocusEntry = {
  group?: string; // 分区标识，例如 /agents 的 identity/policy/capability/actions。
} & (
  | {kind: 'fact'; entry: SurfaceFact}
  | {kind: 'toggle'; entry: SurfaceToggle}
  | {kind: 'item'; entry: SurfaceItem}
  | {kind: 'action'; entry: SurfaceAction}
);

/**
 * 可聚焦项 id 序列，供 handler 做方向键走位、失效回退与焦点存在性判断。
 * 渲染层直接遍历 `content.entries`，两边共用同一顺序来源。
 */
export function surfaceFocusIds(content: SurfaceContent): string[] {
  return content.entries.map((focus) => focus.entry.id);
}
