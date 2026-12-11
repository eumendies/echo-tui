import fs from 'node:fs';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import {splitGraphemes} from '../input/graphemes';

import {
  createTranscriptJournalEntry,
  createTranscriptJournalStart,
  createRepairedJournalText,
  parseTranscriptJournalStart,
  replayTranscriptJournalFile,
  replayTranscriptJournalStream,
  serializeTranscriptJournalLine
} from './transcript-journal';
import {createProjectKey} from './project-key';

import type {
  LoadedTranscriptSession,
  SubagentTranscriptRecord,
  TranscriptRecord,
  TranscriptJournalOperation,
  TranscriptProjectMetadata,
  TranscriptSessionIndex,
  TranscriptSessionIndexState,
  TranscriptSessionSummary,
  TranscriptSessionPreview,
  TranscriptSessionJournalReference,
  TranscriptSessionDeleteResult,
  TranscriptSessionRelocateResult,
  TranscriptStore
} from '../types/transcript';

const STORE_SCHEMA_VERSION = 1 as const;
const SESSION_TITLE_MAX_CHARS = 60; // 会话标题的 grapheme 上限；与标题生成模块共用同一预算。
const SESSION_INDEX_SCHEMA_VERSION = 1 as const;
const SESSION_PREVIEW_TEXT_LIMIT = 500;
const SESSION_START_MAX_BYTES = 16 * 1024;

type TranscriptStoreOptions = {
  rootDir?: string;
  fsImpl?: typeof fs;
  osImpl?: Pick<typeof os, 'homedir'>;
  cryptoImpl?: Pick<typeof crypto, 'randomBytes'>;
};

/**
 * 创建 transcript store，负责按 cwd 分区追加和重放 session journal。
 */
function createTranscriptStore(options: TranscriptStoreOptions = {}): TranscriptStore {
  const fsImpl = options.fsImpl || fs;
  const osImpl = options.osImpl || os;
  const cryptoImpl = options.cryptoImpl || crypto;
  const rootDir = options.rootDir || path.join(osImpl.homedir(), '.echo', 'echo_tui');

  /**
   * 返回默认 transcript store 根目录，便于文档和测试复用同一来源。
   */
  function getDefaultRootDir(): string {
    return rootDir;
  }

  /**
   * 生成当前 cwd 对应的稳定项目 key，避免真实路径直接出现在目录层级里。
   */
  function getProjectKey(cwd: string): string {
    return createProjectKey(cwd);
  }

  /**
   * 返回当前 cwd 在 store 中的项目目录路径。
   */
  function getProjectDir(cwd: string): string {
    return path.join(rootDir, 'projects', getProjectKey(cwd));
  }

  /**
   * 返回项目 metadata，便于调试和后续展示真实 cwd。
   */
  function getProjectMetadata(cwd: string): TranscriptProjectMetadata {
    return {
      schemaVersion: STORE_SCHEMA_VERSION,
      cwd: String(cwd),
      cwdHash: getProjectKey(cwd)
    };
  }

  /**
   * 返回当前 cwd 下 session journal 的路径。
   */
  function getSessionFilePath(cwd: string, sessionId: string): string {
    return path.join(getProjectDir(cwd), 'sessions', `${sessionId}.jsonl`);
  }

  /** 返回当前项目轻量 session index 的固定路径。 */
  function getSessionIndexFilePath(cwd: string): string {
    return path.join(getProjectDir(cwd), 'sessions', 'index.json');
  }

  /**
   * 原子创建包含首个操作的 journal，避免中断时留下只有 header 的空 session。
   */
  function createSession(cwd: string, operation: TranscriptJournalOperation, now = createTimestamp()): TranscriptSessionJournalReference {
    const createdAt = now;
    const sessionId = createSessionId(createdAt, cryptoImpl);
    const normalizedCwd = String(cwd);
    const reference: TranscriptSessionJournalReference = {
      sessionId,
      cwd: normalizedCwd,
      createdAt,
      updatedAt: now,
      sequence: 1
    };
    const projectDir = getProjectDir(normalizedCwd);
    const sessionsDir = path.join(projectDir, 'sessions');
    const targetPath = getSessionFilePath(normalizedCwd, sessionId);
    const tmpPath = `${targetPath}.tmp-${process.pid}-${Date.now()}`;
    const journal = [
      serializeTranscriptJournalLine(createTranscriptJournalStart(sessionId, normalizedCwd, createdAt)),
      serializeTranscriptJournalLine(createTranscriptJournalEntry(operation, reference.sequence, now)),
      ''
    ].join('\n');

    fsImpl.mkdirSync(sessionsDir, {recursive: true});
    ensureProjectMetadata(projectDir, normalizedCwd);
    fsImpl.writeFileSync(tmpPath, journal, 'utf8');
    fsImpl.renameSync(tmpPath, targetPath);

    return reference;
  }

  /**
   * 向既有 journal 追加一个完整操作行；调用方持有 seq，避免为写入反复扫描历史。
   */
  function appendSession(cwd: string, reference: TranscriptSessionJournalReference, operation: TranscriptJournalOperation, now = createTimestamp()): TranscriptSessionJournalReference {
    const normalizedCwd = String(cwd);

    if (reference.cwd !== normalizedCwd) {
      throw new Error('Session cwd does not match append cwd.');
    }

    const nextSequence = reference.sequence + 1;
    const entry = createTranscriptJournalEntry(operation, nextSequence, now);
    const targetPath = getSessionFilePath(normalizedCwd, reference.sessionId);

    fsImpl.appendFileSync(targetPath, `${serializeTranscriptJournalLine(entry)}\n`, 'utf8');

    return {
      ...reference,
      updatedAt: now,
      sequence: nextSequence
    };
  }

  /**
   * 读取轻量 index 并与 journal 文件指纹对账；正常路径不读取任何 journal 正文。
   */
  function listSessionSummaries(cwd: string): TranscriptSessionSummary[] {
    const normalizedCwd = String(cwd);
    const sessionsDir = path.join(getProjectDir(normalizedCwd), 'sessions');

    if (!fsImpl.existsSync(sessionsDir)) {
      return [];
    }

    const journalNames = fsImpl.readdirSync(sessionsDir).filter((fileName) => fileName.endsWith('.jsonl'));
    const persisted = readSessionIndex(normalizedCwd);
    const indexedById = new Map((persisted?.sessions || []).map((session) => [session.sessionId, session]));
    const sessions: TranscriptSessionSummary[] = [];
    let dirty = persisted === null || indexedById.size !== journalNames.length;

    for (const fileName of journalNames) {
      const sessionId = fileName.slice(0, -'.jsonl'.length);
      const filePath = path.join(sessionsDir, fileName);
      const stat = safelyStatJournal(filePath);
      const indexed = indexedById.get(sessionId);

      if (stat && indexed && indexed.cwd === normalizedCwd && fingerprintMatches(indexed, stat)) {
        sessions.push(cloneSessionSummary(indexed));
        continue;
      }

      dirty = true;
      const loaded = safelyReadJournal(filePath, normalizedCwd, false);
      const refreshedStat = safelyStatJournal(filePath);
      if (!loaded || !refreshedStat || loaded.session.sessionId !== sessionId) {
        continue;
      }

      sessions.push(createSessionSummary(loaded.reference, {
        messageCount: loaded.session.records.length,
        // 生成标题不随 records 变化；派生标题必须跟随首条用户消息重算，否则 truncate 后会残留旧标题。
        ...resolveRebuiltTitle(indexed, loaded.session.records)
      }, refreshedStat));
    }

    sessions.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
    if (dirty) {
      safelyWriteSessionIndex(normalizedCwd, sessions);
    }

    return sessions.map(cloneSessionSummary);
  }

  /**
   * 在 journal 已成功提交后用完整计数及缓存标题原子更新摘要，不重放历史；调用方决定失败是否影响业务写入。
   */
  function updateSessionIndex(cwd: string, reference: TranscriptSessionJournalReference, state: TranscriptSessionIndexState): void {
    const normalizedCwd = String(cwd);
    const stat = fsImpl.statSync(getSessionFilePath(normalizedCwd, reference.sessionId));
    const current = readSessionIndex(normalizedCwd)?.sessions || [];
    const existing = current.find((session) => session.sessionId === reference.sessionId);
    const next = current.filter((session) => session.sessionId !== reference.sessionId);
    next.push(createSessionSummary(reference, resolveUpdatedTitle(existing, state), stat));
    next.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
    writeSessionIndex(normalizedCwd, next);
  }

  /** 异步只读重放一个 journal，并只返回右栏需要的有界预览；按行读取，读取期间不阻塞事件循环。 */
  function loadSessionPreview(cwd: string, sessionId: string): Promise<TranscriptSessionPreview | null> {
    const normalizedCwd = String(cwd);
    const filePath = getSessionFilePath(normalizedCwd, sessionId);

    return replayTranscriptJournalStream(fsImpl.createReadStream(filePath))
      .then((loaded) => {
        if (!loaded || loaded.session.cwd !== normalizedCwd || loaded.session.sessionId !== sessionId) {
          return null;
        }

        return {
          sessionId,
          previewRecords: createSessionPreviewRecords(loaded.session.records)
        };
      })
      .catch(() => null);
  }

  /**
   * 加载一个 session journal 并重放为 app 可使用的 session 与 journal 引用。
   */
  function loadSession(cwd: string, sessionId: string): LoadedTranscriptSession | null {
    const loaded = safelyReadJournal(getSessionFilePath(cwd, sessionId), cwd, true);

    return loaded?.session.sessionId === sessionId ? loaded : null;
  }

  /**
   * 只读重放一个 session，不修复或改写源 journal。
   */
  function loadSessionReadOnly(cwd: string, sessionId: string): LoadedTranscriptSession | null {
    const loaded = safelyReadJournal(getSessionFilePath(cwd, sessionId), cwd, false);

    return loaded?.session.sessionId === sessionId ? loaded : null;
  }

  /**
   * 删除当前项目中已验证的历史 journal；journal 是提交点，index 仅作为可重建缓存尽力同步。
   */
  function deleteSession(cwd: string, sessionId: string): TranscriptSessionDeleteResult {
    const normalizedCwd = String(cwd);

    if (!isSafeSessionId(sessionId)) {
      return {ok: false, reason: 'missing'};
    }

    const filePath = getSessionFilePath(normalizedCwd, sessionId);
    if (!hasMatchingSessionStart(filePath, normalizedCwd, sessionId)) {
      return {ok: false, reason: 'missing'};
    }

    try {
      fsImpl.rmSync(filePath);
    } catch (error: unknown) {
      if (isNodeErrorCode(error, 'ENOENT')) {
        return {ok: false, reason: 'missing'};
      }

      return {ok: false, reason: 'failed', error: '无法删除会话'};
    }

    const persisted = readSessionIndex(normalizedCwd);
    if (persisted) {
      safelyWriteSessionIndex(
        normalizedCwd,
        persisted.sessions.filter((session) => session.sessionId !== sessionId)
      );
    }

    return {ok: true, sessionId};
  }

  /**
   * 把已验证 session 搬到另一个 cwd 的项目分区。
   *
   * 只改写首行 session_start 的 cwd，其余行按原字节搬运：subagent 记录里的工作目录与项目归属
   * 描述的是那次子运行的事实，改写会让历史失真。
   *
   * 搬迁分两步：先在原路径原子改写首行，再用一次 rename 把文件搬到目标分区。所有项目分区共用一个
   * rootDir，同一文件系统内的 rename 是原子的，因此「源消失 + 目标出现」不可分割，
   * 不存在两个分区同时可见该 journal 的窗口。
   */
  function relocateSession(fromCwd: string, toCwd: string, sessionId: string): TranscriptSessionRelocateResult {
    const normalizedFrom = String(fromCwd);
    const normalizedTo = String(toCwd);

    // 先挡路径逃逸，再派生任何文件路径。
    if (!isSafeSessionId(sessionId)) {
      return {ok: false, reason: 'missing'};
    }

    const sourcePath = getSessionFilePath(normalizedFrom, sessionId);
    const targetPath = getSessionFilePath(normalizedTo, sessionId);

    if (!hasMatchingSessionStart(sourcePath, normalizedFrom, sessionId)) {
      return {ok: false, reason: 'missing'};
    }

    // 同一分区内 rename 会把文件搬到自己身上，必须在触碰磁盘前短路。
    if (normalizedFrom === normalizedTo) {
      return {ok: true, sessionId, fromCwd: normalizedFrom, toCwd: normalizedTo};
    }

    if (fsImpl.existsSync(targetPath)) {
      return {ok: false, reason: 'conflict'};
    }

    let journal: string;
    try {
      journal = fsImpl.readFileSync(sourcePath, 'utf8');
    } catch {
      return {ok: false, reason: 'failed', error: '无法读取会话记录'};
    }

    const lineEnd = journal.indexOf('\n');
    const start = lineEnd < 0 ? null : parseTranscriptJournalStart(journal.slice(0, lineEnd));
    // 首段身份已由 hasMatchingSessionStart 校验，这里重解析只为在同一个结构上替换 cwd。
    if (!start || start.sessionId !== sessionId) {
      return {ok: false, reason: 'missing'};
    }

    const relocatedJournal = `${serializeTranscriptJournalLine({...start, cwd: normalizedTo})}${journal.slice(lineEnd)}`;

    if (!rewriteJournalInPlace(sourcePath, relocatedJournal)) {
      return {ok: false, reason: 'failed', error: '无法改写会话记录'};
    }

    try {
      fsImpl.mkdirSync(path.dirname(targetPath), {recursive: true});
      ensureProjectMetadata(getProjectDir(normalizedTo), normalizedTo);
      fsImpl.renameSync(sourcePath, targetPath);
    } catch {
      // 此时源文件已带新 cwd 停在旧分区：既不能从旧分区加载，也不会被旧分区枚举，
      // 必须改回原身份，否则这个会话会从两侧同时消失。
      if (!rewriteJournalInPlace(sourcePath, journal)) {
        return {ok: false, reason: 'failed', error: '会话记录已改写但未能移动，请检查会话分区'};
      }

      return {ok: false, reason: 'failed', error: '无法移动到目标会话目录'};
    }

    relocateSessionIndex(normalizedFrom, normalizedTo, sessionId, targetPath);
    return {ok: true, sessionId, fromCwd: normalizedFrom, toCwd: normalizedTo};
  }

  /**
   * 用同目录临时文件原子替换一个 journal；失败时原文件保持调用前的字节内容。
   * 迁移路径依赖这个语义：改写成功但搬迁失败时还要按原文回滚。
   */
  function rewriteJournalInPlace(filePath: string, text: string): boolean {
    const tmpPath = `${filePath}.rewrite-${process.pid}-${Date.now()}`;

    try {
      fsImpl.writeFileSync(tmpPath, text, 'utf8');
      fsImpl.renameSync(tmpPath, filePath);
      return true;
    } catch {
      try {
        fsImpl.rmSync(tmpPath, {force: true});
      } catch {
        // 清理临时文件失败不能覆盖原始写入错误。
      }

      return false;
    }
  }

  function ensureProjectMetadata(projectDir: string, cwd: string): void {
    const metadataPath = path.join(projectDir, 'project.json');

    if (!fsImpl.existsSync(metadataPath)) {
      fsImpl.writeFileSync(metadataPath, JSON.stringify(getProjectMetadata(cwd), null, 2), 'utf8');
    }
  }

  function safelyReadJournal(filePath: string, cwd: string, repairTail: boolean): LoadedTranscriptSession | null {
    try {
      const loaded = replayTranscriptJournalFile(filePath, fsImpl);

      if (!loaded || loaded.session.cwd !== String(cwd)) {
        return null;
      }

      if (repairTail && loaded.requiresRepair) {
        // 修复文本只在确实需要修复时按需重建，代价是重读一次文件。
        repairJournal(filePath, createRepairedJournalText(filePath, fsImpl, loaded.reference.sequence));
      }

      return {
        session: loaded.session,
        reference: loaded.reference
      };
    } catch {
      return null;
    }
  }

  /**
   * 只读取 journal 首行验证删除目标身份，避免用户确认删除大历史会话时同步 replay 全部 records。
   */
  function hasMatchingSessionStart(filePath: string, cwd: string, sessionId: string): boolean {
    let descriptor: number | undefined;

    try {
      descriptor = fsImpl.openSync(filePath, 'r');
      const buffer = Buffer.alloc(SESSION_START_MAX_BYTES);
      const bytesRead = fsImpl.readSync(descriptor, buffer, 0, buffer.length, 0);
      const lineEnd = buffer.subarray(0, bytesRead).indexOf(0x0a);
      if (lineEnd < 0) {
        return false;
      }

      const start = parseTranscriptJournalStart(buffer.toString('utf8', 0, lineEnd));
      return start?.sessionId === sessionId && start.cwd === cwd;
    } catch {
      return false;
    } finally {
      if (descriptor !== undefined) {
        try {
          fsImpl.closeSync(descriptor);
        } catch {
          // 关闭读取 descriptor 失败不得改变删除前的文件状态。
        }
      }
    }
  }

  function safelyStatJournal(filePath: string): import('node:fs').Stats | null {
    try {
      return fsImpl.statSync(filePath);
    } catch {
      return null;
    }
  }

  function readSessionIndex(cwd: string): TranscriptSessionIndex | null {
    try {
      const parsed: unknown = JSON.parse(fsImpl.readFileSync(getSessionIndexFilePath(cwd), 'utf8'));
      return isSessionIndex(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }

  function safelyWriteSessionIndex(cwd: string, sessions: TranscriptSessionSummary[]): void {
    try {
      writeSessionIndex(cwd, sessions);
    } catch {
      // index 是可重建缓存，失败不能影响 journal 查询或恢复。
    }
  }

  function writeSessionIndex(cwd: string, sessions: TranscriptSessionSummary[]): void {
    const targetPath = getSessionIndexFilePath(cwd);
    const tmpPath = `${targetPath}.tmp-${process.pid}-${Date.now()}`;
    const index: TranscriptSessionIndex = {
      schemaVersion: SESSION_INDEX_SCHEMA_VERSION,
      sessions: sessions.map(cloneSessionSummary)
    };

    fsImpl.mkdirSync(path.dirname(targetPath), {recursive: true});
    try {
      fsImpl.writeFileSync(tmpPath, `${JSON.stringify(index, null, 2)}\n`, 'utf8');
      fsImpl.renameSync(tmpPath, targetPath);
    } finally {
      try {
        fsImpl.rmSync(tmpPath, {force: true});
      } catch {
        // 清理失败不能覆盖原始 index 写入错误。
      }
    }
  }

  /**
   * 尽力把 index 摘要在两个分区之间搬家：源分区摘除条目，目标分区写入带新 cwd 与指纹的同一摘要。
   * 源摘要缺失时留给目标分区的惰性重建，因为标题来源只存在于摘要里，不能从 journal 反推。
   */
  function relocateSessionIndex(fromCwd: string, toCwd: string, sessionId: string, targetPath: string): void {
    const sourceIndex = readSessionIndex(fromCwd);
    const summary = sourceIndex?.sessions.find((session) => session.sessionId === sessionId);
    const stat = safelyStatJournal(targetPath);

    if (sourceIndex) {
      safelyWriteSessionIndex(
        fromCwd,
        sourceIndex.sessions.filter((session) => session.sessionId !== sessionId)
      );
    }

    if (!summary || !stat) {
      return;
    }

    const targetIndex = readSessionIndex(toCwd);
    const next = (targetIndex?.sessions || []).filter((session) => session.sessionId !== sessionId);
    next.push({
      ...cloneSessionSummary(summary),
      cwd: toCwd,
      fingerprint: {size: stat.size, mtimeMs: stat.mtimeMs}
    });
    next.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
    safelyWriteSessionIndex(toCwd, next);
  }

  function repairJournal(filePath: string, text: string): void {
    const tmpPath = `${filePath}.repair-${process.pid}-${Date.now()}`;

    fsImpl.writeFileSync(tmpPath, text, 'utf8');
    fsImpl.renameSync(tmpPath, filePath);
  }

  return {
    appendSession,
    createSession,
    getDefaultRootDir,
    getProjectDir,
    getProjectMetadata,
    getSessionIndexFilePath,
    getSessionFilePath,
    listSessionSummaries,
    deleteSession,
    loadSession,
    loadSessionReadOnly,
    loadSessionPreview,
    relocateSession,
    updateSessionIndex
  };
}

function createSessionSummary(
  reference: TranscriptSessionJournalReference,
  state: TranscriptSessionIndexState,
  stat: Pick<import('node:fs').Stats, 'mtimeMs' | 'size'>
): TranscriptSessionSummary {
  return {
    sessionId: reference.sessionId,
    createdAt: reference.createdAt,
    updatedAt: reference.updatedAt,
    cwd: reference.cwd,
    messageCount: state.messageCount,
    title: state.title,
    titleSource: state.titleSource,
    fingerprint: {size: stat.size, mtimeMs: stat.mtimeMs}
  };
}

/**
 * 重建过期条目时决定标题：生成标题永久保留，派生标题必须跟随当前 records 重算，
 * 否则 truncate 掉首条用户消息后会残留旧标题。
 */
function resolveRebuiltTitle(
  indexed: TranscriptSessionSummary | undefined,
  records: TranscriptRecord[]
): Required<Pick<TranscriptSessionIndexState, 'title' | 'titleSource'>> {
  if (indexed?.titleSource === 'generated') {
    return {title: indexed.title, titleSource: 'generated'};
  }

  return {title: createSessionTitle(records), titleSource: 'derived'};
}

/**
 * 合并一次 index 更新：index 中已有的生成标题不被派生更新覆盖，其余情况以调用方值为准。
 * 该保护用于跨进程与恢复路径：调用方可能只持有派生值，不能据此把生成标题降级。
 */
function resolveUpdatedTitle(
  existing: TranscriptSessionSummary | undefined,
  state: TranscriptSessionIndexState
): TranscriptSessionIndexState {
  if (existing?.titleSource === 'generated' && state.titleSource !== 'generated') {
    return {messageCount: state.messageCount, title: existing.title, titleSource: 'generated'};
  }

  return state;
}

function cloneSessionSummary(session: TranscriptSessionSummary): TranscriptSessionSummary {
  return {...session, fingerprint: {...session.fingerprint}};
}

function fingerprintMatches(session: TranscriptSessionSummary, stat: Pick<import('node:fs').Stats, 'mtimeMs' | 'size'>): boolean {
  return session.fingerprint.size === stat.size && session.fingerprint.mtimeMs === stat.mtimeMs;
}

/** 仅接受单个 session 文件名片段，阻止删除 API 通过 sessionId 逃逸出 sessions 目录。 */
function isSafeSessionId(sessionId: string): boolean {
  return typeof sessionId === 'string' && sessionId.length > 0 &&
    sessionId !== '.' && sessionId !== '..' &&
    !sessionId.includes('/') && !sessionId.includes('\\');
}

function isNodeErrorCode(error: unknown, code: string): boolean {
  return Boolean(error && typeof error === 'object' && 'code' in error && (error as {code?: unknown}).code === code);
}

function isSessionIndex(value: unknown): value is TranscriptSessionIndex {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }

  const index = value as Record<string, unknown>;
  if (index.schemaVersion !== SESSION_INDEX_SCHEMA_VERSION || !Array.isArray(index.sessions) || !index.sessions.every(isSessionSummary)) {
    return false;
  }

  const ids = index.sessions.map((session) => session.sessionId);
  return new Set(ids).size === ids.length;
}

function isSessionSummary(value: unknown): value is TranscriptSessionSummary {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }

  const session = value as Record<string, unknown>;
  const fingerprint = session.fingerprint;
  return typeof session.sessionId === 'string' && session.sessionId.length > 0 &&
    typeof session.createdAt === 'string' && session.createdAt.length > 0 &&
    typeof session.updatedAt === 'string' && session.updatedAt.length > 0 &&
    typeof session.cwd === 'string' &&
    Number.isInteger(session.messageCount) && Number(session.messageCount) >= 0 &&
    typeof session.title === 'string' && session.title.length > 0 &&
    (session.titleSource === undefined || session.titleSource === 'derived' || session.titleSource === 'generated') &&
    Boolean(fingerprint && typeof fingerprint === 'object' && !Array.isArray(fingerprint) &&
      typeof (fingerprint as Record<string, unknown>).size === 'number' && Number.isFinite((fingerprint as Record<string, unknown>).size) && Number((fingerprint as Record<string, unknown>).size) >= 0 &&
      typeof (fingerprint as Record<string, unknown>).mtimeMs === 'number' && Number.isFinite((fingerprint as Record<string, unknown>).mtimeMs) && Number((fingerprint as Record<string, unknown>).mtimeMs) >= 0);
}

/**
 * 生成新的 session id，兼顾时间可读性和同秒内唯一性。
 */
function createSessionId(timestamp: string, cryptoImpl: Pick<typeof crypto, 'randomBytes'>): string {
  return `${String(timestamp).replace(/[:.]/g, '-')}-${cryptoImpl.randomBytes(3).toString('hex')}`;
}

/**
 * 生成 ISO 时间戳，统一 session 与 journal 操作的时间来源。
 */
function createTimestamp(): string {
  return new Date().toISOString();
}

function createSessionPreviewRecords(records: TranscriptRecord[]): import('../types/transcript').TranscriptSessionPreviewRecord[] {
  const previewRecords: import('../types/transcript').TranscriptSessionPreviewRecord[] = [];
  let index = records.length - 1;

  while (index >= 0) {
    const record = records[index];
    if (record.role === 'subagent') {
      let startIndex = index;
      while (startIndex > 0) {
        const previous = records[startIndex - 1];
        if (previous.role !== 'subagent' || previous.runId !== record.runId) {
          break;
        }
        startIndex -= 1;
      }
      const runRecords = records.slice(startIndex, index + 1) as SubagentTranscriptRecord[];
      previewRecords.push(createSubagentPreviewRecord(runRecords));
      index = startIndex - 1;
      continue;
    }

    const text = normalizePreviewText(createRecordPreviewText(record)).slice(0, SESSION_PREVIEW_TEXT_LIMIT);

    if (text.length === 0) {
      index -= 1;
      continue;
    }

    previewRecords.push({
      role: record.role,
      text,
      ...(record.createdAt ? {createdAt: String(record.createdAt)} : {})
    });
    index -= 1;
  }

  return previewRecords.reverse();
}

/** 把一段连续子运行压成单条 session preview，避免内部工具过程挤掉主对话摘要。 */
function createSubagentPreviewRecord(records: SubagentTranscriptRecord[]): import('../types/transcript').TranscriptSessionPreviewRecord {
  const first = records[0];
  const start = records.find((record) => record.event.kind === 'start');
  const terminal = [...records].reverse().find((record) =>
    record.event.kind === 'completed' || record.event.kind === 'failed' || record.event.kind === 'cancelled'
  );
  const status = terminal?.event.kind || 'interrupted';
  const task = start?.event.kind === 'start' ? normalizePreviewText(start.event.task) : '';
  const text = normalizePreviewText(`${first.agentName} · ${status}${task ? ` · ${task}` : ''}`).slice(0, SESSION_PREVIEW_TEXT_LIMIT);

  return {
    role: 'subagent',
    text,
    ...(terminal?.createdAt || first.createdAt ? {createdAt: String(terminal?.createdAt || first.createdAt)} : {})
  };
}

function createRecordPreviewText(record: TranscriptRecord): unknown {
  return record.role === 'user' && typeof record.displayText === 'string' ? record.displayText : record.text;
}

function normalizePreviewText(text: unknown): string {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

/**
 * 从第一条用户消息派生稳定标题；列表只需要可辨识摘要，不引入额外模型调用。
 */
// 会话尚无标题时的占位值：会话列表、状态栏与终端标题都据此判断「还没有真标题」。
const DEFAULT_SESSION_TITLE = '未命名对话';

function createSessionTitle(records: TranscriptRecord[]): string {
  const firstUser = records.find((record) => record.role === 'user');
  const text = firstUser && firstUser.role === 'user'
    ? firstUser.displayText || firstUser.text
    : '';
  const normalized = normalizePreviewText(text);

  if (normalized === '') {
    return DEFAULT_SESSION_TITLE;
  }

  const characters = splitGraphemes(normalized);

  return characters.length > SESSION_TITLE_MAX_CHARS
    ? characters.slice(0, SESSION_TITLE_MAX_CHARS).join('')
    : normalized;
}

export {
  DEFAULT_SESSION_TITLE,
  STORE_SCHEMA_VERSION,
  SESSION_TITLE_MAX_CHARS,
  SESSION_PREVIEW_TEXT_LIMIT,
  createSessionTitle,
  createTranscriptStore
};
