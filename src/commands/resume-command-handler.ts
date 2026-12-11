import {INPUT_EVENTS} from '../input/event-types';
import {
  createLoadingSessionPreviewState,
  createSessionBrowserSurface,
  formatSessionUpdatedAt,
  navigateSessionBrowser,
  normalizeSessionBrowserData,
  sessionIdOf
} from './session/session-browser';
import {SessionBrowserPreviewController} from './session/session-browser-preview-controller';

import {resolveSelectionIndex, selectionIdAt} from '../types/command';
import type {CommandHandler, CommandHost, CommandSession, ConfirmCommandSurface, InfoCommandSurface, ResumeCommandSurface} from '../types/command';
import type {InputEvent, MouseWheelDirection} from '../types/input';
import type {FooterMouseTarget, FooterWheelPane} from '../types/render';
import type {TranscriptSessionDeleteResult, TranscriptSessionSummary} from '../types/transcript';
import type {SessionBrowserData} from './session/session-browser';

type ResumeData = SessionBrowserData<TranscriptSessionSummary> & {
  deleteError?: string; // 确认提交失败后保留给用户的稳定中文原因。
  deleteTarget?: TranscriptSessionSummary; // 进入确认时冻结的删除目标，禁止确认期间跟随列表变化漂移。
};

// 列表每行一个会话，PageUp/PageDown 按「一屏的量级」移动选中项；真实窗口高度由渲染层决定，
// handler 不读取终端尺寸。
const RESUME_LIST_PAGE_STEP = 10;

/** 在共享浏览器归一化结果上保留仅属于 /resume 删除确认的命令状态。 */
function normalizeResumeData(data: Partial<ResumeData> | null | undefined): ResumeData {
  const source = data || {};
  const normalized = normalizeSessionBrowserData(source);
  const deleteTarget = source.deleteTarget;

  return {
    ...normalized,
    ...(deleteTarget ? {deleteTarget: {...deleteTarget, fingerprint: {...deleteTarget.fingerprint}}} : {}),
    ...(typeof source.deleteError === 'string' && source.deleteError.trim() !== '' ? {deleteError: source.deleteError} : {})
  };
}

function createResumeSurfaceFromData(data: ResumeData): ResumeCommandSurface {
  return createSessionBrowserSurface(data, {
    action: 'restore',
    title: `/resume 恢复会话 (${data.sessions.length})`,
    // 左栏只放标题，把宽度全部让给它；时间与消息数由右栏标题展示。
    createSessionItem: (session) => session.title,
    emptyPreviewHint: '没有可预览消息'
  });
}

/** 将当前选中目标投影为独立确认界面，避免不可逆删除直接作用于浏览器列表。 */
function createDeleteConfirmSurface(data: ResumeData): ConfirmCommandSurface {
  const target = data.deleteTarget;
  if (!target) {
    throw new Error('Resume 删除确认缺少目标会话');
  }

  return {
    kind: 'confirm',
    title: '/resume 删除会话',
    bodyLines: [
      `将永久删除：${target.title}`,
      `更新时间：${formatSessionUpdatedAt(target.updatedAt)}`,
      '删除后不可恢复。',
      ...(data.deleteError ? [data.deleteError] : [])
    ],
    confirmLabel: data.deleteError ? '重试删除' : '删除',
    cancelLabel: '返回'
  };
}

function createEmptyResumeSurface(): InfoCommandSurface {
  return {
    kind: 'info',
    title: '/resume',
    lines: [
      '当前目录没有可恢复会话。',
      '发送普通消息后，transcript 会保存到 ~/.echo/echo_tui/。'
    ]
  };
}

async function confirmResumeSelection(session: CommandSession<ResumeData>, host: CommandHost): Promise<void> {
  const data = normalizeSessionBrowserData(session.data);
  await confirmResumeData(data, host);
}

async function confirmResumeData(data: ResumeData, host: CommandHost): Promise<void> {
  const selectedSession = data.sessions[resolveSelectionIndex(data.sessions, sessionIdOf, data.selectedId)];

  if (!selectedSession) {
    return;
  }

  const leavingSessionId = host.transcript.getCurrentSessionId();
  host.session.close();

  // 加载失败时保持原会话与原任务;只有真正加载了目标才停止离开会话的运行任务。
  // 「已由别的标签持有」只切换焦点，当前会话不变，因此同样不该停它的任务。
  if (host.transcript.loadSession(selectedSession.sessionId) === 'loaded') {
    await host.transcript.stopSessionTasks(leavingSessionId);
  }
}

/** 复制存储摘要，避免命令 session 持有 store 或 host 暴露的可变对象。 */
function listResumeSessions(host: CommandHost): TranscriptSessionSummary[] {
  return host.transcript.listSessionSummaries().map((session) => ({
    ...session,
    fingerprint: {...session.fingerprint}
  }));
}

/** 在刷新后的候选中保留领域选中标识，并为新的当前项创建按需预览状态。 */
function createResumeData(sessions: TranscriptSessionSummary[], selectedId?: string, notice?: string): ResumeData {
  const normalized = normalizeSessionBrowserData<TranscriptSessionSummary>({
    selectedId,
    sessions
  });
  const selected = normalized.sessions[resolveSelectionIndex(normalized.sessions, sessionIdOf, normalized.selectedId)];

  return {
    ...normalized,
    ...(notice ? {notice} : {}),
    ...(selected ? {previewState: createLoadingSessionPreviewState(selected.sessionId)} : {})
  };
}

/** 将删除端口的受控结果转换为用户可见文案，不泄露文件系统细节。 */
function createDeleteFailureMessage(result: Exclude<TranscriptSessionDeleteResult, {ok: true}>): string {
  if (result.reason === 'current') {
    return '当前正在使用的会话不能删除。';
  }

  if (result.reason === 'in-use') {
    return '该会话正在另一个标签中使用，请先关闭那个标签。';
  }

  if (result.reason === 'missing') {
    return '目标会话已不存在，请返回列表刷新。';
  }

  return result.error || '无法删除会话，请重试。';
}

export class ResumeCommandHandler implements CommandHandler<ResumeData> {
  name = 'resume';
  description = '恢复历史会话';
  private previewController = new SessionBrowserPreviewController<TranscriptSessionSummary>();

  match(text: string): boolean {
    return text.trimEnd() === '/resume';
  }

  /**
   * 打开可恢复会话浏览器；空列表使用说明 surface。
   */
  start(_text: string, host: CommandHost): void {
    this.previewController.invalidate();
    const sessions = listResumeSessions(host);

    if (sessions.length === 0) {
      host.session.open({
        commandName: 'resume',
        handler: this,
        surface: createEmptyResumeSurface(),
        data: normalizeSessionBrowserData({sessions})
      });
      return;
    }

    const data = createResumeData(sessions);
    host.session.open({commandName: 'resume', handler: this, surface: createResumeSurfaceFromData(data), data});
    this.schedulePreview(data, host, 0);
  }

  /**
   * 复用共享浏览控制器处理导航、恢复和删除确认；该方法运行在 raw-mode 命令 surface，文本 d 不会写入 composer。
   */
  async handleEvent(session: CommandSession<ResumeData>, event: InputEvent, host: CommandHost): Promise<void> {
    const current = normalizeResumeData(session.data);

    if (current.deleteTarget) {
      this.handleDeleteConfirmation(current, event, host);
      return;
    }

    if (event.type === INPUT_EVENTS.TEXT && event.value === 'd') {
      this.beginDelete(current, host);
      return;
    }

    if (event.type === INPUT_EVENTS.PAGE_UP || event.type === INPUT_EVENTS.PAGE_DOWN
      || event.type === INPUT_EVENTS.MOVE_HOME || event.type === INPUT_EVENTS.MOVE_END) {
      this.handlePaging(current, event, session, host);
      return;
    }

    // 内容焦点下方向键只滚动右栏，不移动左侧选中项。
    if ((event.type === INPUT_EVENTS.MOVE_UP || event.type === INPUT_EVENTS.MOVE_DOWN)
      && host.view.focusedPane() === 'content') {
      if (host.view.scrollContent(session.surface, event.type === INPUT_EVENTS.MOVE_UP ? -1 : 1)) {
        host.ui.render();
      }
      return;
    }

    const navigation = navigateSessionBrowser(current, event);

    if (navigation.handled) {
      if (navigation.focusPane && host.view.focusPane(navigation.focusPane)) {
        host.ui.render();
        return;
      }

      if (navigation.changed) {
        const selectionChanged = navigation.data.selectedId !== current.selectedId;
        const next = {...navigation.data};
        delete next.notice;
        if (selectionChanged) {
          host.view.resetContentScroll(session.surface);
        }
        host.session.update({data: next, surface: createResumeSurfaceFromData(next)});
        if (selectionChanged) {
          this.schedulePreview(next, host, 120);
        }
        return;
      }
      return;
    }

    if (event.type === INPUT_EVENTS.SUBMIT) {
      this.previewController.invalidate();
      await confirmResumeSelection(session, host);
      return;
    }

    if (event.type === INPUT_EVENTS.ESCAPE) {
      this.previewController.invalidate();
      host.session.close();
    }
  }

  /** 鼠标点击：未选中的会话只切换选中与预览，已选中的会话直接恢复。 */
  handlePointer(session: CommandSession<ResumeData>, target: FooterMouseTarget, activate: boolean, host: CommandHost): void {
    // hover 只做视觉（区域声明 highlight），这里只接收点击。
    if (!activate || target.kind !== 'command_resume_session' || session.surface.kind !== 'resume') {
      return;
    }

    const current = normalizeResumeData(session.data);
    // 命中标识来自当前 surface，若列表已刷新则可能失效；失效时不动选择。
    const selected = current.sessions.find((candidate) => candidate.sessionId === target.id);
    if (!selected || current.deleteTarget) {
      return;
    }

    // 已选中：与「先选中该会话再按 Enter」相同的恢复语义。
    if (current.selectedId === target.id) {
      this.previewController.invalidate();
      confirmResumeData(current, host);
      return;
    }

    // 未选中：只切换选中与预览，不恢复会话。
    const {notice: _notice, ...withoutNotice} = current;
    const next = normalizeResumeData({
      ...withoutNotice,
      selectedId: target.id,
      previewState: createLoadingSessionPreviewState(selected.sessionId)
    });
    host.view.focusPane('list');
    host.view.resetContentScroll(session.surface);
    host.session.update({data: next, surface: createResumeSurfaceFromData(next)});
    this.schedulePreview(next, host, 120);
  }

  /**
   * 翻页与首尾：预览焦点滚动内容，列表焦点移动选中项。
   * 滚动一律经视图端口；选中项变化后重置预览偏移并重新拉取预览。
   */
  private handlePaging(data: ResumeData, event: InputEvent, session: CommandSession<ResumeData>, host: CommandHost): void {
    if (host.view.focusedPane() === 'content') {
      const changed = event.type === INPUT_EVENTS.PAGE_UP || event.type === INPUT_EVENTS.PAGE_DOWN
        ? host.view.scrollContentByPage(session.surface, event.type === INPUT_EVENTS.PAGE_UP ? -1 : 1)
        : host.view.scrollContentToEdge(session.surface, event.type === INPUT_EVENTS.MOVE_HOME ? 'start' : 'end');

      if (changed) {
        host.ui.render();
      }
      return;
    }

    const lastIndex = data.sessions.length - 1;
    if (lastIndex < 0) {
      return;
    }

    const currentIndex = resolveSelectionIndex(data.sessions, sessionIdOf, data.selectedId);
    const step = event.type === INPUT_EVENTS.PAGE_UP ? -RESUME_LIST_PAGE_STEP : RESUME_LIST_PAGE_STEP;
    const targetIndex = event.type === INPUT_EVENTS.MOVE_HOME
      ? 0
      : event.type === INPUT_EVENTS.MOVE_END
        ? lastIndex
        : currentIndex + step;

    this.selectListIndex(data, targetIndex, session, host);
  }

  /** 仅右侧预览接受滚轮；无需预先聚焦，边界不改变会话或预览请求。 */
  handleWheel(session: CommandSession<ResumeData>, pane: FooterWheelPane, direction: MouseWheelDirection, host: CommandHost): void {
    if (session.surface.kind !== 'resume' || !session.data) {
      return;
    }
    const current = normalizeResumeData(session.data);
    if (current.deleteTarget || current.sessions.length === 0) {
      return;
    }

    const step = direction === 'up' ? -1 : 1;

    // 左侧列表列：页面列表没有独立偏移，滚轮与方向键同样逐项移动当前会话。
    if (pane === 'list') {
      const currentIndex = resolveSelectionIndex(current.sessions, sessionIdOf, current.selectedId);
      // 边界上不切焦点、不写 session、不请求预览。
      if (this.selectListIndex(current, currentIndex + step, session, host)) {
        host.view.focusPane('list');
      }
      return;
    }

    if (host.view.scrollContent(session.surface, step)) {
      host.view.focusPane('content');
      host.ui.render();
    }
  }

  /**
   * 列表选中项入口：方向键、翻页与列表滚轮共用同一份边界与预览规则。
   * 返回是否真的换了选中项；边界上不写 session、不请求预览。
   */
  private selectListIndex(data: ResumeData, targetIndex: number, session: CommandSession<ResumeData>, host: CommandHost): boolean {
    const lastIndex = data.sessions.length - 1;
    const currentIndex = resolveSelectionIndex(data.sessions, sessionIdOf, data.selectedId);
    const nextIndex = Math.min(Math.max(0, targetIndex), Math.max(0, lastIndex));

    if (nextIndex === currentIndex) {
      return false;
    }

    const selected = data.sessions[nextIndex];
    const next: ResumeData = {
      ...data,
      selectedId: sessionIdOf(selected),
      previewState: createLoadingSessionPreviewState(selected.sessionId)
    };
    delete next.notice;
    host.view.resetContentScroll(session.surface);
    host.session.update({data: next, surface: createResumeSurfaceFromData(next)});
    this.schedulePreview(next, host, 120);
    return true;
  }

  /** 延迟加载稳定选中项，具体防抖和迟到结果隔离由共享 controller 负责。 */
  private schedulePreview(data: ResumeData, host: CommandHost, delayMs: number): void {
    this.previewController.schedule({
      commandName: 'resume',
      createSurface: createResumeSurfaceFromData,
      data,
      delayMs,
      errorMessage: '无法读取会话预览',
      host,
      loadPreview: (candidate) => host.transcript.loadSessionPreview(candidate)
    });
  }

  /** 开始删除前冻结目标并使预览请求失效；当前 session 仅展示保护提示。 */
  private beginDelete(data: ResumeData, host: CommandHost): void {
    const selected = data.sessions[resolveSelectionIndex(data.sessions, sessionIdOf, data.selectedId)];
    if (!selected) {
      return;
    }

    if (selected.sessionId === host.transcript.getCurrentSessionId()) {
      host.session.update({
        data: {...data, notice: '当前正在使用的会话不能删除。'},
        surface: createResumeSurfaceFromData({...data, notice: '当前正在使用的会话不能删除。'})
      });
      return;
    }

    this.previewController.invalidate();
    const next: ResumeData = {
      ...data,
      deleteTarget: {...selected, fingerprint: {...selected.fingerprint}},
      deleteError: undefined
    };
    host.session.update({data: next, surface: createDeleteConfirmSurface(next)});
  }

  /** 处理确认态的 Enter/Esc；成功后始终通过存储重建候选，失败则保留目标和原因供用户决定。 */
  private handleDeleteConfirmation(data: ResumeData, event: InputEvent, host: CommandHost): void {
    if (event.type === INPUT_EVENTS.ESCAPE) {
      this.previewController.invalidate();
      const sessions = listResumeSessions(host);
      // 取消删除时回到被冻结的目标；目标已消失则由归一化回落到首个候选。
      const restored = createResumeData(sessions, data.deleteTarget?.sessionId ?? data.selectedId);
      // 取消删除不改视图态：焦点区域与预览偏移仍由视图层保留。
      const next = restored;
      host.session.update({
        data: next,
        surface: next.sessions.length > 0 ? createResumeSurfaceFromData(next) : createEmptyResumeSurface()
      });
      if (next.sessions.length > 0) {
        this.schedulePreview(next, host, 0);
      }
      return;
    }

    if (event.type !== INPUT_EVENTS.SUBMIT || !data.deleteTarget) {
      return;
    }

    // 先记下被删项的位置，删除后把焦点交给同一位置的下一个候选，而不是依赖下标延续。
    const deletedIndex = resolveSelectionIndex(data.sessions, sessionIdOf, data.deleteTarget.sessionId);
    const result = host.transcript.deleteSession(data.deleteTarget.sessionId);
    if (!result.ok) {
      const next: ResumeData = {...data, deleteError: createDeleteFailureMessage(result)};
      host.session.update({data: next, surface: createDeleteConfirmSurface(next)});
      return;
    }

    this.previewController.invalidate();
    const sessions = listResumeSessions(host);
    const next = createResumeData(sessions, selectionIdAt(sessions, sessionIdOf, deletedIndex));
    host.session.update({
      data: next,
      surface: next.sessions.length > 0 ? createResumeSurfaceFromData(next) : createEmptyResumeSurface()
    });
    if (next.sessions.length > 0) {
      this.schedulePreview(next, host, 0);
    }
  }
}
