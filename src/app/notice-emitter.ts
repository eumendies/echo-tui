import type {AppContext} from './state/app-context';
import type {TranscriptRecord} from '../types/transcript';
import type {TransientNotice} from '../types/notice';

/** 待发通知;角色参与落盘,会话身份用于跨会话丢弃。 */
type QueuedNotice = {
  role: 'error' | 'local_notice'; // 本地事实类型,不进入 provider 请求。
  sessionId: string | null; // 入队时的会话身份;切换会话后旧条目直接丢弃。
  text: string; // 已格式化的有界展示文本。
};

type NoticeEmitterOptions = {
  appContext: Pick<AppContext, 'transcriptContext' | 'turnContext'>; // 只读取记录容器与响应占用状态。
  renderRecords: (records: TranscriptRecord[]) => void; // 组合根注入的既有渲染通道,不另开写终端路径。
  noticeSink?: NoticeSink | null; // 瞬时通知出口;为空表示后端没有浮层。
};

/** 瞬时通知出口：只负责覆盖显示，不参与输入仲裁，也不落盘。 */
type NoticeSink = {show: (notice: TransientNotice) => void};

type NoticeEmitter = {
  drain: () => void; // 响应占用结束时排空;仍在响应中则保持排队。
  record: (text: string, role?: QueuedNotice['role']) => void; // 可追溯的本地事实,回复占用期间排队。
  notify: (notice: TransientNotice) => void; // 瞬时反馈,立即投影且不落盘。
};

/**
 * 收拢本地通知的两条通道:可追溯记录与瞬时通知。
 *
 * `record` 保留既有队列语义——响应占用期间只入队,结束后统一追加,因此不需要与 agent loop 的
 * 记录区间同步。`notify` 不碰 transcript,也就不存在插进工具对之间的问题,所以立即投影;
 * 后端没有浮层出口时退化为 `record`,保持原有可见反馈而不是静默丢弃。
 */
function createNoticeEmitter(options: NoticeEmitterOptions): NoticeEmitter {
  let queue: QueuedNotice[] = [];

  /** 响应占用覆盖 assistant turn、shell 执行与手动压缩;期间追加会打乱正文或工具对。 */
  function isBusy(): boolean {
    return options.appContext.turnContext.responding;
  }

  function getCurrentSessionId(): string | null {
    return options.appContext.transcriptContext.getCurrentSessionId();
  }

  function appendNow(notices: QueuedNotice[]): void {
    if (notices.length === 0) {
      return;
    }

    // 一次批量提交,避免逐条 journal 写入。
    const records = options.appContext.transcriptContext.appendRecords(notices.map((notice) => ({
      role: notice.role,
      text: notice.text
    } as TranscriptRecord)));
    options.renderRecords(records);
  }

  function drain(): void {
    if (queue.length === 0 || isBusy()) {
      return;
    }

    const sessionId = getCurrentSessionId();
    // 只提交仍属于当前会话的通知;旧会话条目随会话切换丢弃,不污染新会话。
    const ready = queue.filter((notice) => notice.sessionId === sessionId);
    queue = [];
    appendNow(ready);
  }

  function record(text: string, role: 'error' | 'local_notice' = 'local_notice'): void {
    // 统一先入队再尝试提交:这样积压通知一定排在新通知之前,不会出现 B、A。
    queue.push({role, text, sessionId: getCurrentSessionId()});
    drain();
  }

  function notify(notice: TransientNotice): void {
    if (options.noticeSink) {
      // 瞬时通知是同步投影,不存在跨会话残留;只有回退路径经队列时才需要会话归属校验。
      options.noticeSink.show(notice);
      return;
    }

    // 没有浮层出口时回退为可追溯记录:detail 常常是失败原因本身,不能丢;
    // 警告与错误都按错误语义落盘,避免故障被降级成普通提示。
    const text = notice.detail ? `${notice.text}：${notice.detail}` : notice.text;
    record(text, notice.level === 'success' || notice.level === 'info' ? 'local_notice' : 'error');
  }

  return {drain, notify, record};
}

export {
  createNoticeEmitter
};

export type {
  NoticeEmitter,
  NoticeEmitterOptions,
  NoticeSink
};
