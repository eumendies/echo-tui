import {INPUT_EVENTS} from '../../input/event-types';

import type {InputEvent} from '../../types/input';
import type {
  ResumeBrowserAction,
  ResumeCommandSurface,
  ResumeCommandSurfacePreviewRecord
} from '../../types/command';
import {resolveSelectionIndex, selectionIdAt} from '../../types/command';
import type {TranscriptSessionSummary} from '../../types/transcript';

// /resume 与 /reference 共用该纯状态控制器，业务 handler 只保留文案和确认动作。

type SessionBrowserSession = Pick<TranscriptSessionSummary, 'messageCount' | 'sessionId' | 'updatedAt'>;

type SessionBrowserPreviewState = {
  sessionId: string; // 预览状态所属候选，禁止跨选择复用迟到结果。
  status: 'loading' | 'ready' | 'error'; // 右栏当前加载状态。
  records: ResumeCommandSurfacePreviewRecord[]; // ready 状态下可滚动的全量预览记录，上界由渲染层钳制。
  error?: string; // error 状态下可直接展示的稳定文案。
};

type SessionBrowserData<TSession extends SessionBrowserSession = TranscriptSessionSummary> = {
  notice?: string; // 当前浏览器的临时用户提示，随下一次主动导航或业务动作清除。
  selectedId: string; // 当前候选的会话 id；候选刷新后不复用位置。
  sessions: TSession[]; // 当前 cwd 下可供业务 handler 选择的会话摘要。
  previewState?: SessionBrowserPreviewState; // 当前选中项的异步预览状态。
};

type SessionBrowserSurfaceOptions<TSession extends SessionBrowserSession> = {
  action: ResumeBrowserAction; // 该浏览器的确认语义，决定底部提示中的 Enter 动作名。
  createSessionItem: (session: TSession) => string; // 把业务会话摘要转换为左侧列表标签。
  emptyPreviewHint: string; // 当前会话没有可见记录时的预览占位文案。
  title: string; // 双栏 surface 顶部展示的业务标题。
};

type SessionBrowserNavigationResult<TSession extends SessionBrowserSession = TranscriptSessionSummary> = {
  changed: boolean; // 指示本次导航是否改变了列表选中项或预览来源。
  data: SessionBrowserData<TSession>; // 经过边界归一化后的下一份浏览状态。
  focusPane?: 'list' | 'content'; // 本次导航要求切换的焦点区域；省略表示保持。
  handled: boolean; // 指示输入事件是否属于共享浏览器负责的导航事件。
};

/** 为新选中的候选创建空 loading 状态；空列表不保留无归属预览。 */
function createLoadingSessionPreviewState(sessionId: string | undefined): SessionBrowserPreviewState | undefined {
  return sessionId ? {sessionId, status: 'loading', records: []} : undefined;
}

/** 格式化列表时间；无效持久化值原样降级，避免候选项消失。 */
function formatSessionUpdatedAt(updatedAt: string): string {
  const date = new Date(updatedAt);

  if (Number.isNaN(date.getTime())) {
    return String(updatedAt || 'unknown time');
  }

  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  const hour = String(date.getHours()).padStart(2, '0');
  const minute = String(date.getMinutes()).padStart(2, '0');

  return `${year}-${month}-${day} ${hour}:${minute}`;
}

/**
 * 会话分组标签：只按本地自然日切「今天 / 昨天 / 更早」，用于页面左栏的分组标题。
 * 渲染层不解析时间，分组语义完全由 command 层决定。
 */
function formatSessionGroup(updatedAt: string, now: Date): string {
  const date = new Date(updatedAt);

  if (Number.isNaN(date.getTime())) {
    return '更早';
  }

  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const timestamp = date.getTime();

  if (timestamp >= startOfToday) {
    return '今天';
  }

  return timestamp >= startOfToday - 24 * 60 * 60 * 1000 ? '昨天' : '更早';
}

/**
 * 归一化会话浏览状态，统一选中项和预览滚动下界；可见窗口与预览上界由渲染层投影。
 */
function normalizeSessionBrowserData<TSession extends SessionBrowserSession>(data: Partial<SessionBrowserData<TSession>> | null | undefined): SessionBrowserData<TSession> {
  const source = data || {};
  const sessions = Array.isArray(source.sessions) ? source.sessions : [];
  // 选中标识缺失或实体已消失时回落到首个候选，作为删除或重新列举后的稳定边界值。
  const selectedIndex = resolveSelectionIndex(sessions, sessionIdOf, source.selectedId);
  return {
    ...(typeof source.notice === 'string' && source.notice.trim() !== '' ? {notice: source.notice} : {}),
    selectedId: sessions.length > 0 ? sessionIdOf(sessions[selectedIndex]) : '',
    sessions,
    ...(source.previewState ? {previewState: source.previewState} : {})
  };
}

/**
 * 将共享浏览状态投影成双栏会话 surface；业务 handler 只提供标题和行标签。
 * 候选列表输出完整列表与绝对选中索引，可见窗口由渲染层按主体高度投影。
 */
function createSessionBrowserSurface<TSession extends SessionBrowserSession>(data: SessionBrowserData<TSession>, options: SessionBrowserSurfaceOptions<TSession>): ResumeCommandSurface {
  const normalized = normalizeSessionBrowserData(data);
  // 一次构建只取一次「现在」，避免跨零点时同一份 surface 里出现两种分组基准。
  const now = new Date();

  const selectedIndex = resolveSelectionIndex(normalized.sessions, sessionIdOf, normalized.selectedId);
  const selectedSession = normalized.sessions[selectedIndex];
  const asyncPreview = normalized.previewState?.sessionId === selectedSession?.sessionId
    ? normalized.previewState
    : undefined;

  return {
    kind: 'resume',
    action: options.action,
    title: options.title,
    sessions: normalized.sessions.map((session) => ({
      id: sessionIdOf(session),
      label: options.createSessionItem(session),
      group: formatSessionGroup(session.updatedAt, now)
    })),
    // 左栏只保留会话标题；选中项的更新时间与消息数移到右栏标题，避免挤占标题宽度。
    ...(selectedSession
      ? {selectedMeta: `${formatSessionUpdatedAt(selectedSession.updatedAt)} · ${selectedSession.messageCount} 条`}
      : {}),
    selectedId: normalized.selectedId,
    previewStatus: asyncPreview?.status || 'ready',
    previewRecords: asyncPreview?.records || [],
    ...(asyncPreview?.error ? {previewError: asyncPreview.error} : {}),
    ...(normalized.notice ? {notice: normalized.notice} : {}),
    emptyPreviewHint: options.emptyPreviewHint
  };
}

/** 双栏会话浏览器统一以 sessionId 作为领域选中标识。 */
function sessionIdOf(session: SessionBrowserSession): string {
  return session.sessionId;
}

/**
 * 处理双栏会话浏览的方向键和焦点事件，不消费确认、取消等业务事件。
 */
function navigateSessionBrowser<TSession extends SessionBrowserSession>(data: SessionBrowserData<TSession>, event: InputEvent): SessionBrowserNavigationResult<TSession> {
  const current = normalizeSessionBrowserData(data);
  let next: SessionBrowserData<TSession>;

  if (event.type === INPUT_EVENTS.MOVE_UP || event.type === INPUT_EVENTS.MOVE_DOWN) {
    const direction = event.type === INPUT_EVENTS.MOVE_UP ? -1 : 1;
    const currentIndex = resolveSelectionIndex(current.sessions, sessionIdOf, current.selectedId);
    next = normalizeSessionBrowserData({
      ...current,
      selectedId: selectionIdAt(current.sessions, sessionIdOf, currentIndex + direction) ?? current.selectedId
    });

    if (next.selectedId === current.selectedId) {
      // 列表已到边界：事件仍属浏览器导航，但不产生可见变化。
      return {changed: false, data: current, handled: true};
    }

    const selected = next.sessions[resolveSelectionIndex(next.sessions, sessionIdOf, next.selectedId)];
    next = normalizeSessionBrowserData({
      ...next,
      previewState: createLoadingSessionPreviewState(selected?.sessionId)
    });

    return {changed: true, data: next, handled: true};
  }

  if (event.type === INPUT_EVENTS.MOVE_RIGHT || event.type === INPUT_EVENTS.TAB) {
    return {changed: false, data: current, focusPane: 'content', handled: true};
  }

  if (event.type === INPUT_EVENTS.MOVE_LEFT) {
    return {changed: false, data: current, focusPane: 'list', handled: true};
  }

  return {changed: false, data: current, handled: false};
}

export {
  createLoadingSessionPreviewState,
  createSessionBrowserSurface,
  formatSessionUpdatedAt,
  formatSessionGroup,
  navigateSessionBrowser,
  normalizeSessionBrowserData,
  sessionIdOf
};

export type {SessionBrowserData, SessionBrowserPreviewState, SessionBrowserSession};
