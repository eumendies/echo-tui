import type {InputEvent} from './input';
import type {UpdateCheckResult} from '../update/update-check';
import type {RenderOwner} from './render';
import type {TranscriptRecord} from './transcript';

export type TerminalController = {
  getSize: () => {columns: number; rows: number};
  setMouseTracking: (mode: MouseTrackingMode) => void;
  requestCursorPosition: () => boolean;
  writeSequence: (sequence: string) => boolean; // 写一条零宽序列（如 OSC 52）；非 TTY 或已清理时返回 false。
  cleanup: () => void;
};

/** 终端鼠标报告模式：off 关闭，buttons 只报按键/滚轮，move 额外追踪 hover 移动。 */
export type MouseTrackingMode = 'off' | 'buttons' | 'move';

export type AppController = {
  exit: () => void;
  handleChunk: (chunk: string | Buffer) => Promise<void>;
  handleEvent: (event: InputEvent) => Promise<void> | void;
  render: () => void;
  renderResizeRecovery: () => void;
  start: () => void;
};

/**
 * 一次会话绘制的推进入口：两个后端的协调器都实现这组方法，共享的会话运行时只按
 * 会话事实决定何时调用它们。
 *
 * 协调器负责的是「这一帧该不该画、画完还要记什么账」；真正写终端在各自的渲染后端，
 * 因此运行时内部不出现任何后端判别。
 */
export type RenderCoordinator = {
  readonly usesConfiguredHistoryBudget: boolean; // 主会话重绘是否受用户配置的历史行数影响。
  clearFooter: () => void; // 终端交还前擦掉 footer 占位。
  currentOwner: () => RenderOwner; // 当前接管可见投影的 owner。
  handleResize: () => void; // 尺寸变化时按需做破坏性恢复；未变化时不重复绘制。
  render: (finalizeRecord?: Extract<TranscriptRecord, {role: 'assistant' | 'reasoning_summary'}>, owner?: 'main' | 'btw') => void; // 提交流式稳定前缀；非可见 owner 的流式结果只重绘 footer。
  renderFullSnapshot: () => void; // 整屏重建当前 owner 的投影；不记 resize 事实，由调用点决定要不要记。
  renderInitial: () => void; // 启动首帧：banner 与 footer，并建立鼠标校准尺寸。
  renderRecords: (records: TranscriptRecord[], owner: 'main' | 'btw') => void; // 增量投影已落入会话状态的记录。
  renderResizeRecovery: () => void; // 尺寸变化后清屏重建，并记一条 resize 恢复事实。
  renderTimedActivity: () => void; // 仅当可见 owner 仍有计时活动时周期重绘。
};

/**
 * 启动更新流程的可替换端口。
 *
 * 两个 app 外壳与 `main.ts` 共用同一份签名：缺省时由外壳执行真实的 npm 全局安装与
 * registry 查询，测试与 headless 路径可以整体替换掉这两个副作用。
 */
export type UpdateAppDependencies = {
  applyUpdate?: (latestVersion: string) => Promise<number>; // 前台更新与重启的替换缝；缺省执行真实 npm 全局安装。
  checkUpdate?: () => Promise<UpdateCheckResult>; // 启动检查的替换缝；缺省访问 npm registry。
};
