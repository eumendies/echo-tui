import fs from 'node:fs';
import path from 'node:path';

import type { TabLayout, TabLayoutEntry, TabLayoutInput, TabLayoutStore } from '../types/tab-layout';
import type { TranscriptStore } from '../types/transcript';

const TAB_LAYOUT_SCHEMA_VERSION = 1 as const;
const TAB_LAYOUT_FILE_NAME = 'tabs.json';

/**
 * 创建标签布局 store：文件落在该项目分区的顶层，与会话 journal 同域但互不依赖。
 *
 * 路径复用 transcript store 的项目分区推导，因此同一目录启动读写同一份布局；
 * 标签各自 `/cd` 到别的目录时，条目的 cwd 让会话仍能从它自己的分区加载。
 */
function createTabLayoutStore(transcriptStore: Pick<TranscriptStore, 'getProjectDir' | 'getSessionFilePath'>): TabLayoutStore {
  function getLayoutFilePath(cwd: string): string {
    return path.join(transcriptStore.getProjectDir(cwd), TAB_LAYOUT_FILE_NAME);
  }

  /** 容错读取：缺失、损坏、版本不符与字段非法一律按「没有布局」返回 null。 */
  function read(cwd: string): TabLayout | null {
    try {
      // 读取与解析的失败语义相同，合成一次 try 即可。
      return normalizeTabLayout(JSON.parse(fs.readFileSync(getLayoutFilePath(cwd), 'utf8')));
    } catch {
      return null;
    }
  }

  /**
   * 原子写入：先写进程级临时文件再替换目标，避免半份布局被下一次启动读到。
   * 失败静默丢弃——布局不是会话事实，不能因为它阻断提交、切换或退出。
   */
  function write(input: TabLayoutInput): void {
    const targetPath = getLayoutFilePath(input.cwd);
    const tempPath = `${targetPath}.${process.pid}.tmp`;
    const layout: TabLayout = {
      schemaVersion: TAB_LAYOUT_SCHEMA_VERSION,
      cwd: input.cwd,
      activeIndex: input.activeIndex,
      entries: input.entries
    };

    try {
      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
      fs.writeFileSync(tempPath, `${JSON.stringify(layout, null, 2)}\n`);
      fs.renameSync(tempPath, targetPath);
    } catch {
      try {
        // force 只覆盖「文件不存在」；权限类失败会抛错，而写入契约要求永不抛错。
        fs.rmSync(tempPath, { force: true });
      } catch {
        // 清理失败同样吞掉：调用方只关心这次快照有没有写成功。
      }
    }
  }

  /** 存在性检查只看 journal 文件本身；内容是否可重放由真正载入时判定。 */
  function sessionExists(cwd: string, sessionId: string): boolean {
    return fs.existsSync(transcriptStore.getSessionFilePath(cwd, sessionId));
  }

  return {
    read,
    sessionExists,
    write
  };
}

/** 严格解析布局根节点：只有顶层不可信时整份作废，单个条目非法只丢弃自己。 */
function normalizeTabLayout(value: unknown): TabLayout | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }

  const record = value as Record<string, unknown>;
  const cwd = record.cwd;
  const activeIndex = record.activeIndex;
  const entries = record.entries;

  if (record.schemaVersion !== TAB_LAYOUT_SCHEMA_VERSION) return null;
  if (typeof cwd !== 'string' || cwd === '') return null;
  // 只接受整数：截断会把「1.7」悄悄修成 1，而范围夹取是恢复计划的语义决策点。
  if (typeof activeIndex !== 'number' || !Number.isInteger(activeIndex)) return null;
  if (!Array.isArray(entries)) return null;

  return {
    schemaVersion: TAB_LAYOUT_SCHEMA_VERSION,
    cwd,
    activeIndex,
    entries: entries.map(normalizeTabLayoutEntry).filter((entry): entry is TabLayoutEntry => entry !== null)
  };
}

/** 单条条目：目录必须是非空字符串，会话身份与标题只接受字符串或 null。 */
function normalizeTabLayoutEntry(value: unknown): TabLayoutEntry | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }

  const record = value as Record<string, unknown>;
  const { cwd, sessionId, title } = record;

  if (typeof cwd !== 'string' || cwd === '') return null;
  if (sessionId !== null && (typeof sessionId !== 'string' || sessionId === '')) return null;
  if (title !== null && typeof title !== 'string') return null;

  return { cwd, sessionId, title };
}

export {createTabLayoutStore};
