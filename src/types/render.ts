import type { ComposerState } from './composer';
import type { CommandSurface, CommandSurfaceOption, StatusCommandPage, SurfaceViewSnapshot } from './command';
import type { CompactionState, TranscriptRecord } from './transcript';
import type { TuiTheme } from '../config/theme-config';
import type { ContextUsage, ReasoningEffort } from './agent';
import type { PointerRegion, PointerRegionHover } from './pointer';
import type { AppRenderPreferences } from '../config/app-settings-config';
import type { SubagentViewSnapshot } from './subagent-view';
import type { ConversationReferenceProjectionMode } from './transcript';
import type { PointerFrame } from './pointer';

/** 当前接管可见投影的 owner；子 Agent 窗口优先于 BTW，都不活跃时为主会话。 */
export type RenderOwner = 'view' | 'btw' | 'main';
import type { TabBarRenderState, TabOverlayRenderState, TabPreviewSnapshot } from './tabs';

export type TerminalSize = {
  columns: number;
  rows: number;
};

export type BannerContext = {
  cwd: string;
  nodeVersion: string;
  appVersion: string; // echo-tui 自身版本号，来自 package.json，展示在 banner 的运行时信息中。
  terminalSize: TerminalSize;
  mode: string;
  variant?: 'main' | 'btw'; // 选择主启动 banner 或 BTW 紧凑 workspace banner。
  parentActivity?: string; // BTW banner 展示的后台主 turn 有界状态摘要。
};

/**
 * 首字响应前的 thinking 状态，用于展示模型思考中。
 * elapsedMs 由 turn-context 在序列化时根据当前时钟计算，渲染层用其推导 spinner 帧。
 */
export type ThinkingPendingState = {
  kind: 'thinking';
  elapsedMs: number;
};

/**
 * Reasoning 流式状态，仅在完成边界到达前展示可读推理摘要。
 */
export type ReasoningStreamingPendingState = {
  kind: 'reasoning_streaming'; // 表示当前 assistant turn 正在输出可见 reasoning preview。
  text: string; // 当前可读 reasoning 全文草稿。
  historyText?: string; // 仅由 renderer 补充，表示已经移入终端历史区的部分。
};

/**
 * 正文流式输出状态，用于展示模型响应。
 */
export type StreamingPendingState = {
  kind: 'streaming'; // 表示当前 assistant turn 已进入可见流式 preview。
  text: string; // 当前 assistant 正文草稿。
  reasoningText?: string; // 正文开始时仍需先写完的 reasoning 草稿。
  historyText?: string; // 仅由 renderer 补充，表示已经移入终端历史区的正文。
};

/**
 * 工具调用预览状态，用于展示模型调用的工具
 */
export type ToolCallPendingState = {
  kind: 'tool_call';
  toolName: string;
  argumentsText: string;
};

export type PendingToolCall = {
  callId: string; // 当前 assistant turn 内用于关联稳定 result 的 provider call identity。
  toolName: string; // 选择专属 pending renderer 的 provider-neutral 工具名。
  argumentsText: string; // 交给工具 preview renderer 的原始 JSON 参数文本。
};

export type ToolCallsPendingState = {
  kind: 'tool_calls'; // 表示多个只读工具正在同一 assistant turn 内重叠执行。
  calls: PendingToolCall[]; // 按 provider 原始顺序保留的运行中调用快照。
};

/**
 * shell mode 命令运行中的本地投影状态，完成后才会落成 transcript record。
 */
export type ShellOutputPendingState = {
  kind: 'shell_output'; // 表示本地 shell 命令正在运行。
  commandLine: string; // 运行期 echo 的完整命令行文本；与最终 shell record 首行同源（由 app 层生成）。
  output: string; // 已到达的运行期合并输出原始文本（保留 CR 进度语义）。
  historyRawLength?: number; // 仅由 renderer 注入：已确定投影对应的原始输出前缀长度。
};

export type SubagentPendingState = {
  kind: 'subagent'; // 区分主 assistant pending 与隔离子 Agent 活动。
  agentName: string; // 当前内置或自定义子 Agent 的目录名称，渲染前仍需安全格式化。
  argumentsText?: string; // 内部工具参数，供现有工具 preview renderer 生成摘要。
  draft?: string; // reasoning 或 assistant 的瞬时完整草稿。
  elapsedMs: number; // 从当前子运行 start 开始计算的毫秒数。
  phase: 'thinking' | 'reasoning' | 'streaming' | 'tool' | 'waiting_approval' | 'waiting_question'; // 当前活动阶段。
  runId: string; // 当前子运行身份，仅用于本地渲染隔离。
  task: string; // 当前委派任务摘要来源。
  model?: string; // 子运行实际使用的模型名；旧记录缺省时窗口回退主模型显示。
  reasoningEffort?: ReasoningEffort; // 解析 effortPolicy 后实际生效的推理强度。
  toolName?: string; // tool 阶段的内部工具名称。
};

export type SubagentsPendingState = {
  kind: 'subagents'; // 并行子 Agent 群组的 footer 紧凑活动块。
  runs: SubagentPendingState[]; // 按 start 顺序排列的全部活跃并行子运行。
};

export type PendingState = ThinkingPendingState | ReasoningStreamingPendingState | StreamingPendingState | ToolCallPendingState | ToolCallsPendingState | ShellOutputPendingState | SubagentPendingState | SubagentsPendingState;

export type WorkingState = {
  elapsedMs: number;
};

export type SlashSuggestionState = {
  options: CommandSurfaceOption[];
  selectedIndex: number;
};

export type StatusLineMode = 'idle' | 'command' | 'thinking' | 'streaming' | 'tool' | 'plan' | 'shell' | 'shell-local' | 'mcp' | 'btw' | 'subagent_view';

export type StatusLineModelState = {
  modelLabel: string;
  reasoningEffort?: ReasoningEffort;
  skillOverride?: boolean;
};

export type StatusLineModelRenderState = {
  label: string; // 当前 session 展示用模型名；空串由渲染层替换为占位文案。
  effort?: ReasoningEffort; // 有效推理强度；缺省表示该 profile 没有显式 effort。
  skillOverride?: boolean; // 该模型来自显式 skill 覆盖，渲染时追加 override 标记。
};

export type StatusLineActivityState = {
  kind: 'thinking' | 'working';
  elapsedMs: number;
};

export type StatusLineState = {
  projectName: string;
  sessionTitle?: string; // 当前会话标题；窄终端下允许被现有裁剪策略丢弃。
  model: StatusLineModelRenderState;
  mode: StatusLineMode;
  allowAllTools?: boolean;
  contextUsage?: ContextUsage;
  detail?: string;
  activity?: StatusLineActivityState;
  outputRatePerSecond?: number; // 当前 assistant turn 的每秒估算输出 token 数；缺省表示不渲染速率段。
  keyHint?: string;
};

export type RenderPreferences = AppRenderPreferences;

export type ConversationReferenceRenderState = {
  preparing?: boolean; // 指示长引用总结正在运行，footer 会切换取消提示。
  projectionMode: ConversationReferenceProjectionMode; // 指示引用卡片展示全文或总结标签。
  title: string; // 引用卡片中展示的历史会话标题。
};

export type PendingMessageRenderState = {
  preview: string; // 已压成单行但尚未按终端宽度裁剪的待发送文本。
  status?: 'preparing' | 'ready' | 'failed'; // 缺省为下一轮排队，否则只表示未应用引导的素材准备状态，不携带运行阶段。
  error?: string; // 准备失败的有界展示来源，不进入 transcript 或 provider 请求。
};

export type MainTranscriptRenderState = {
  records: TranscriptRecord[]; // 主会话当前驻留后缀；renderer 仅在本次调用中读取，不缓存数组。
  baseRecordIndex: number; // 后缀首条的完整历史位置，用于检测前缀逐出，而不是终端清屏信号。
  compaction: CompactionState | null; // 当前摘要元数据，仅主会话恢复投影使用，不写入展示记录。
};

export type RenderState = {
  mainTranscript?: Omit<MainTranscriptRenderState, 'records'>; // 主投影的边界与摘要提示；记录只从 renderRecords/renderDestructive 的 records 接收，其他窗口不得携带。
  composer: ComposerState;
  footerInteractionId?: string | null; // 当前 footer 可鼠标交互消费者的稳定身份；省略时所有命中区域仅作布局投影。
  hoveredRegionId?: string; // 当前被 hover 的指针区域身份；自绘控件据此加高亮，两种后端共用。
  streamingOwner?: string; // 区分主会话与各个 BTW 会话独立的流式显示进度。
  conversationReference?: ConversationReferenceRenderState | null; // composer 上方展示的瞬时历史会话引用卡片。
  pendingMessage?: PendingMessageRenderState | null; // composer 上方展示的单条 transient 待发送消息。
  commandSurface: CommandSurface | null;
  commandView?: SurfaceViewSnapshot; // 当前 command session 的视图态；普通输入态省略。
  slashSuggestions?: SlashSuggestionState | null;
  subagentView?: SubagentViewSnapshot; // 子 Agent 窗口语义事实；索引与状态栏由渲染侧按当前主题和尺寸生成。
  pending: PendingState | null;
  working: WorkingState | null;
  theme: TuiTheme;
  renderPreferences: RenderPreferences;
  statusLine?: StatusLineState;
  rows?: number; // 终端总行数（不是 footer、窗口或可用内容高度）；inline 由它推 footer 上限 rows-2，fullscreen 推 rows-3 且窗口占其余部分。缺省按 24。
  width: number;
};

/**
 * fullscreen 后端的呈现状态：在共享投影之上补只有 alternate screen 才有的帧行。
 *
 * 这些都是整帧绘制与屏幕绝对命中区域的输入，inline 从不读取。放在这里而不是共享
 * `RenderState` 上，是为了让 fullscreen 加字段时不必给 inline 留一个永不生效的可选属性。
 */
export type FullscreenRenderState = RenderState & {
  mainTurnActive: boolean; // 主会话正在执行模型轮次，当前过程只记录范围，不折叠。
  mouseInteractionEnabled?: boolean; // 是否允许暴露可鼠标交互区域；视口滚轮与状态栏 hover 据此决定是否产出区域。
  tabBar?: TabBarRenderState; // 标签栏首行快照；由外壳每帧现取，缺省时首行留空。
  tabOverlay?: TabOverlayRenderState; // 当前打开的标签浮层；优先于会话浮层，缺省表示没有。
  tabPreview?: TabPreviewSnapshot; // 悬停预览的快照；优先级最低，缺省表示本帧没有预览。
};

export type FooterMouseTarget =
  | {
      kind: 'slash_suggestion'; // 普通 composer 中当前可见 slash 建议项。
      index: number; // 建议在完整匹配列表中的绝对索引。
    }
  | {
      kind: 'choice_option'; // choice card 中当前可见的 option。
      index: number; // option 在调用方完整 option 数组中的绝对索引。
      inlineInput: boolean; // 是否为只聚焦、不直接确认的内联文本输入项。
    }
  | {
      kind: 'choice_tab'; // choice card 顶部的多题导航 tab。
      index: number; // tab 在调用方完整 tab 数组中的绝对索引。
    }
  | {
      kind: 'file_picker_entry'; // file picker 左栏中当前可见的路径 entry。
      id: string; // entry 的绝对路径；过滤或换目录后不复用位置。
    }
  | {
      kind: 'command_select_option'; // command select surface 中当前可见的 option。
      index: number; // option 在 command handler 完整候选集合中的绝对索引。
    }
  | {
      kind: 'command_resume_session'; // /resume 左栏中当前可见的会话。
      id: string; // 会话 id；刷新候选后不复用位置。
    }
  | {
      kind: 'command_copy_message'; // /copy 左栏中当前可见的可复制消息。
      id: string; // 消息 id；重新读取历史后不复用位置。
    }
  | {
      kind: 'command_diff_file'; // /diff 左栏中当前可见的文件。
      id: string; // 文件的 path；重新读取 diff 后不复用位置。
    }
  | {
      kind: 'command_usage_day'; // /usage 日期列表中当前可见的一天。
      id: string; // 该日的 localDay；账本变化后可失效，失效命中不改变选择。
    }
  | {
      kind: 'command_status_page'; // /status 面板中当前可见的页面页签。
      page: StatusCommandPage; // 目标页面；状态面板据此切换 page。
    }
  | {
      kind: 'command_effort_index'; // fullscreen /effort 轨道或档位标签。
      index: number; // 目标档位在 effort options 中的绝对索引。
    };

/** footer 空间的可点候选：还没有归属身份与坐标空间标签，由 footer 组合层盖章成 PointerRegion。 */
export type FooterClickCandidate = {
  target: FooterMouseTarget; // 命中后交给输入消费者的语义目标；归属身份由组合层补齐。
  rowStart: number; // 相对 footer 的 0-based 起始可见行，含端点。
  rowEnd: number; // 相对 footer 的 0-based 结束可见行，含端点。
  columnStart: number; // 相对终端行的 1-based 起始列，含端点。
  columnEnd: number; // 相对终端行的 1-based 结束列，含端点。
  hover?: PointerRegionHover; // 该候选自己的 hover 语义；缺省继承所在布局的声明。
};

export type FooterWheelPane = 'list' | 'secondary';

/** footer 空间的可滚候选：与可点候选同样只描述范围与语义，身份由组合层补齐。 */
export type FooterWheelCandidate = {
  pane: FooterWheelPane; // 滚轮命中后由处理器解释的栏位语义：左侧可选中列表或右侧预览/详情主体。
  rowStart: number; // 相对 footer 的 0-based 可见起始行，含端点。
  rowEnd: number; // 相对 footer 的 0-based 可见结束行，含端点。
  columnStart: number; // 相对终端的 1-based 可见起始列，含端点。
  columnEnd: number; // 相对终端的 1-based 可见结束列，含端点。
};

export type FooterLayout = {
  lines: string[];
  cursorRow: number;
  cursorColumn: number;
  showCursor: boolean;
  hover?: PointerRegionHover; // 本布局可点区域的 hover 语义；缺省为 footer 面板的 `select`。
  clickCandidates?: FooterClickCandidate[]; // surface 产出的可点候选（footer 相对、无身份）。
  wheelCandidates?: FooterWheelCandidate[]; // surface 产出的可滚候选，独立于可点候选。
  regions?: PointerRegion[]; // 已绑定 owner 的区域；footer 相对行以当前布局的首行为原点。
};

export type ComposerLayout = Omit<FooterLayout, 'showCursor' | 'regions'>;

export type RenderInitialOptions = RenderState & {
  bannerContext: BannerContext;
};

export type RenderRecordsOptions = RenderState & {
  records: TranscriptRecord[];
};

export type RenderDestructiveOptions = RenderState & {
  bannerContext: BannerContext;
  records: TranscriptRecord[];
  skipParallelSubagentFilter?: boolean; // subagent 会话窗口 body 专用：调用方已按 runId 选定记录，跳过主窗口的并行 run 过滤，否则窗口内容会被自己的过滤规则滤空。
};

export type FullscreenRenderInitialOptions = FullscreenRenderState & {
  bannerContext: BannerContext;
};

export type FullscreenRenderRecordsOptions = FullscreenRenderState & {
  records: TranscriptRecord[];
};

export type FullscreenRenderDestructiveOptions = FullscreenRenderState & {
  bannerContext: BannerContext;
  records: TranscriptRecord[];
  mainTurnStartIndex?: number; // 运行中重排主会话时，原始提问在未过滤历史中的全局下标。
  skipParallelSubagentFilter?: boolean; // subagent 会话窗口 body 专用：调用方已按 runId 选定记录，跳过主窗口的并行 run 过滤。
};

/** 拖拽指针相对会话窗口的越界意图；null 表示指针仍在窗口内。 */
export type TranscriptSelectionEdge = 'up' | 'down' | null;

/**
 * 会话窗口文本选区端口：只有 fullscreen 后端实现。
 *
 * 坐标一律是屏幕 1-based 行列，renderer 自己换算成缓冲行与显示列，
 * 因此调用方不需要知道滚动位置、缓冲结构或列宽。
 */
export type TranscriptSelectionPort = {
  beginSelection: (row: number, column: number) => void; // 开始拖拽；落点不可选时清除既有选区。
  updateSelection: (row: number, column: number) => TranscriptSelectionEdge; // 更新终点并回报越界意图；越界坐标钳制到最近可选位置。
  endSelection: (row: number, column: number) => string | null; // 先按释放坐标更新终点，再结束拖拽并返回纯文本；空选区返回 null。
  /** 按已记录的终点结束拖拽，不用鼠标坐标重算；空选区返回 null。 */
  finishSelection: () => string | null; // 丢失释放事件时保留当前选区并返回纯文本。
  clearSelection: () => void; // 清除选区；不改变视口与内容。
  hasSelection: () => boolean; // 是否存在可复制的非空选区。
};

export type FooterRenderer = {
  append: (content: string, options: RenderState) => PointerFrame;
  clear: () => void;
  rememberLayout: (layout: FooterLayout, footerTopStable?: boolean) => PointerFrame;
  render: (options: RenderState) => PointerFrame;
};
