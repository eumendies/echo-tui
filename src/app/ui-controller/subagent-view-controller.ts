import {INPUT_EVENTS} from '../../input/event-types';

import type {InputEvent} from '../../types/input';
import type {SubagentRunActivity, SubagentViewRun, SubagentViewSnapshot} from '../../types/subagent-view';
import type {SubagentTranscriptRecord, TranscriptRecord} from '../../types/transcript';
import type {UiInputController} from './ui-controller';

type SubagentViewDependencies = {
  getRecords: () => TranscriptRecord[] | null; // 仅打开窗口时读取完整主历史；读取失败返回 null，不打开窗口。
  getActivity: (runId: string) => SubagentRunActivity | null; // 活跃 run 的瞬时活动；已结束或未知 run 返回 null。
  hasActiveRuns: () => boolean; // 活跃 run 注册表探测；供计时重绘判断免扫 transcript。
  repaint: () => void; // 进入、切换与 body 变化时的 destructive 全屏重绘。
};

/**
 * 管理 Ctrl+O 打开的 subagent 会话窗口：按 runId 过滤主 transcript 做只读全屏投影。
 * 打开时优先定位最近一个仍在活动的 run；↑/↓ 始终在 transcript 内全部 run（活跃与已完成）之间循环切换。
 * 窗口不持有 turn 或工具状态；Esc 只关窗口，绝不触达父 turn 的中断路径。
 */
class SubagentViewController implements UiInputController<SubagentViewSnapshot> {
  readonly id = 'subagent-view';
  readonly viewKind = 'session-view' as const;
  private readonly dependencies: SubagentViewDependencies;
  private activeRunId: string | null = null;
  private readonly recordsByRun = new Map<string, SubagentTranscriptRecord[]>(); // 仅窗口打开期间持有各 run 的稳定记录。

  constructor(dependencies: SubagentViewDependencies) {
    this.dependencies = dependencies;
  }

  /** 返回窗口当前是否接管 app 可见投影。 */
  isActive(): boolean {
    return this.activeRunId !== null;
  }

  /** 返回当前投影的 run 身份；窗口关闭时为 null。 */
  getActiveRunId(): string | null {
    return this.activeRunId;
  }

  /** Ctrl+O 入口：打开时只读取一次完整历史并缓存子 Agent 记录；优先定位最近活动 run，关闭时释放缓存并重绘。 */
  toggle(): void {
    if (this.activeRunId !== null) {
      this.closeAndRepaint();
      return;
    }
    const records = this.dependencies.getRecords();
    // 完整历史读不到时保持关闭：没有可用 body 的窗口比静默失败更糟。
    if (!records) return;
    this.ingestRecords(records);
    const runIds = Array.from(this.recordsByRun.keys());
    const activeRunIds = runIds.filter((runId) => this.dependencies.getActivity(runId) !== null);
    const targetRunIds = activeRunIds.length > 0 ? activeRunIds : runIds;
    if (targetRunIds.length === 0) {
      this.close();
      return;
    }
    this.activeRunId = targetRunIds[targetRunIds.length - 1];
    this.dependencies.repaint();
  }

  /** 静默关闭并释放所有历史缓存；exit 收尾与 /btw 打开前的互斥清理由调用方统一重绘。 */
  close(): void {
    this.activeRunId = null;
    this.recordsByRun.clear();
  }

  /** 窗口内输入：Esc/Ctrl+O 关闭，↑/↓ 循环切换 run；EXIT 放行退出，其余输入只读吞掉。 */
  handleEvent(event: InputEvent): boolean {
    if (this.activeRunId === null) {
      return false;
    }
    if (event.type === INPUT_EVENTS.ESCAPE || event.type === INPUT_EVENTS.OPEN_SUBAGENT_VIEW) {
      this.closeAndRepaint();
      return true;
    }
    if (event.type === INPUT_EVENTS.MOVE_UP || event.type === INPUT_EVENTS.MOVE_DOWN) {
      this.switchRun(event.type === INPUT_EVENTS.MOVE_UP ? -1 : 1);
      return true;
    }
    if (event.type === INPUT_EVENTS.EXIT) {
      return false;
    }
    return true;
  }

  /** 打开期间增量摄取主 transcript 的追加批次，更新所有 run；返回当前 body 是否变化。调用方不得传入 BTW 批次。 */
  appendRecords(records: TranscriptRecord[]): boolean {
    return this.activeRunId !== null && this.ingestRecords(records);
  }

  /** 读取窗口语义快照；索引与正文共用缓存和每个 run 的一次活动读取，不复制完整历史。 */
  getView(): SubagentViewSnapshot | null {
    if (this.activeRunId === null) return null;

    const runs: SubagentViewRun[] = Array.from(this.recordsByRun, ([runId, records]) => {
      const start = records.find((record) => record.event.kind === 'start') ?? null;
      let terminal: SubagentTranscriptRecord | null = null;
      for (let index = records.length - 1; index >= 0; index -= 1) {
        const kind = records[index].event.kind;
        if (kind === 'completed' || kind === 'failed' || kind === 'cancelled') {
          terminal = records[index];
          break;
        }
      }
      return {runId, start, terminal, activity: this.dependencies.getActivity(runId)};
    });
    // 活跃 run 只会从已有缓存选择；关闭时同步清空身份与缓存。
    const selectedRun = runs.find((run) => run.runId === this.activeRunId)!;
    return {selectedRun, runs, records: this.recordsByRun.get(selectedRun.runId)!};
  }

  /** 单遍摄取已按 append-only 顺序提交的记录，只缓存子 Agent；Map 插入序保留 run 顺序，不做批次去重。 */
  private ingestRecords(records: TranscriptRecord[]): boolean {
    let currentBodyChanged = false;
    for (const record of records) {
      if (record.role !== 'subagent') {
        continue;
      }
      const runRecords = this.recordsByRun.get(record.runId);
      if (runRecords) {
        runRecords.push(record);
      } else {
        this.recordsByRun.set(record.runId, [record]);
      }
      if (record.runId === this.activeRunId) currentBodyChanged = true;
    }
    return currentBodyChanged;
  }

  /** 共享 activity timer 钩子：窗口打开且存在活跃 run 时持续重绘；探测走活跃注册表，不扫 transcript。 */
  hasTimedActivity(): boolean {
    return this.activeRunId !== null && this.dependencies.hasActiveRuns();
  }

  /** 释放历史窗口后请求 destructive 重绘，恢复主会话当前驻留投影。 */
  private closeAndRepaint(): void {
    this.close();
    this.dependencies.repaint();
  }

  /** ↑/↓ 在缓存中的全部 run 之间循环切换并重绘；单 run 保持原位，不回读历史。 */
  private switchRun(direction: 1 | -1): void {
    if (this.activeRunId === null) {
      return;
    }
    const runIds = Array.from(this.recordsByRun.keys());
    if (runIds.length <= 1) {
      return;
    }
    const currentIndex = runIds.indexOf(this.activeRunId);
    this.activeRunId = runIds[(currentIndex + direction + runIds.length) % runIds.length];
    this.dependencies.repaint();
  }
}

export {SubagentViewController};
export type {SubagentViewDependencies};
