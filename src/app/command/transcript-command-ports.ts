import type {CommandHostApp, CopyableMessageRecord, TranscriptSessionLoadOutcome} from '../../types/command';
import type {TranscriptRecord} from '../../types/transcript';
import type {AppContext} from '../state/app-context';

type TranscriptCommandContext = Pick<AppContext,
  'backgroundTasks' |
  'clearContextUsage' |
  'clearTranscriptRecords' |
  'deleteTranscriptSession' |
  'forkTranscriptSession' |
  'loadTranscriptSession' |
  'transcriptContext'
>;

type TranscriptCommandPortOptions = {
  appContext: TranscriptCommandContext;
  claimSession?: (sessionId: string) => boolean; // 已打开的 session 不再加载第二份；返回 true 表示入口已完成。
  isSessionHeldByOther?: (sessionId: string) => boolean; // 目标是否被另一个标签持有；持有期间不允许删除它的 journal。
  renderRecords: (records: TranscriptRecord[]) => void;
  renderResizeRecovery: () => void;
};

/** 停止离开会话的后台任务;没有管理器或没有会话身份时无事可做。 */
async function stopLeavingSessionTasks(appContext: TranscriptCommandContext, sessionId: string | null): Promise<void> {
  if (!appContext.backgroundTasks || !sessionId) {
    return;
  }

  await appContext.backgroundTasks.stopSessionTasks(sessionId);
}

/**
 * 创建 transcript 查询、追加、清理和恢复端口。
 */
function createTranscriptCommandPort(options: TranscriptCommandPortOptions): CommandHostApp['transcript'] {
  const {appContext, renderRecords, renderResizeRecovery} = options;

  return {
    clear() {
      appContext.clearTranscriptRecords();
      appContext.clearContextUsage();
      renderResizeRecovery();
    },
    forkSession() {
      return appContext.forkTranscriptSession();
    },
    getCurrentSessionId() {
      return appContext.transcriptContext.getCurrentSessionId();
    },
    loadSession(sessionId: string): TranscriptSessionLoadOutcome {
      // 去重优先于加载：目标已由某个标签持有时只切换焦点，不重放 journal。
      if (options.claimSession?.(sessionId)) {
        return 'claimed';
      }

      if (!appContext.loadTranscriptSession(sessionId)) {
        return 'failed';
      }

      appContext.clearContextUsage();
      renderResizeRecovery();
      return 'loaded';
    },
    stopSessionTasks(sessionId: string | null) {
      return stopLeavingSessionTasks(appContext, sessionId);
    },
    deleteSession(sessionId: string) {
      // 删除与恢复对称：被其他标签持有的 journal 一旦删掉，持有方后续 append 会重建出
      // 没有 session_start 头的文件，整段历史因此无法恢复。
      if (options.isSessionHeldByOther?.(sessionId)) {
        return {ok: false, reason: 'in-use'};
      }

      return appContext.deleteTranscriptSession(sessionId);
    },
    append(record: TranscriptRecord) {
      renderRecords([appContext.transcriptContext.appendRecord(record)]);
    },
    listCopyableRecords() {
      const records = appContext.transcriptContext.getCompleteRecords();

      // 历史读取失败时返回 null，由命令 handler 展示不可用 surface，不伪造空列表。
      return records ? createCopyableRecords(records) : null;
    },
    listSessionSummaries() {
      return appContext.transcriptContext.listSessionSummaries();
    },
    loadSessionPreview(candidate) {
      return appContext.transcriptContext.loadSessionPreview(candidate);
    }
  };
}

function createCopyableRecords(records: TranscriptRecord[]): CopyableMessageRecord[] {
  return records
    .map((record, index) => ({record, index}))
    .filter(({record}) => record.role === 'user' || record.role === 'assistant')
    .map(({record, index}) => ({
      createdAt: record.createdAt,
      id: `message-${index}`,
      role: record.role as CopyableMessageRecord['role'],
      text: record.text
    }));
}

export {
  createCopyableRecords,
  createTranscriptCommandPort
};

export type {
  TranscriptCommandPortOptions
};
