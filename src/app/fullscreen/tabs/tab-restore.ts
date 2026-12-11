/**
 * 标签恢复：恢复计划、待加载登记与布局快照。
 *
 * 三部分放在同一个文件，是因为它们围绕同一条事实——「这个标签还欠着一次会话载入」：
 * 计划产出它，激活时消耗它，落盘时把它写回快照。这里既不碰 SessionRuntime 也不碰文件
 * 系统：重放 journal 由外壳调用运行时，读写布局文件由 persistence 层负责。
 */
import type { TabLayout, TabLayoutEntry } from '../../../types/tab-layout';

/** 待加载标签：布局里记下的会话身份、目录与标题快照，激活那一刻才重放 journal。 */
type PendingTabRestore = {
  sessionId: string; // 待载入会话身份；载入成功前不进入 TranscriptContext。
  cwd: string; // 该会话所在的工作目录；`/cd` 之后仍以快照为准。
  title: string | null; // 布局里的标题快照；未载入期间标签栏显示它。
};

/** 计划里的一步：一个标签的工作目录与（可选）待载入会话。 */
type RestorePlanEntry = {
  cwd: string; // 该标签的初始工作目录；恢复后它继续归这个标签所有。
  sessionId: string | null; // 待载入的会话身份；空标签为 null。
  title: string | null; // 未载入期间的标题快照；没有会话时为 null。
};

/** 一份可执行计划：有序条目与夹取后的活动下标。 */
type RestorePlan = {
  entries: RestorePlanEntry[]; // 顺序即标签栏顺序。
  activeIndex: number; // 活动标签下标，保证落在 `entries` 范围内。
};

/** 恢复计划的输入：本次启动目录与会话存在性判定。 */
type RestorePlanOptions = {
  cwd: string; // 本次启动目录；布局记录必须与它一致，否则视为别人的布局。
  isSessionAvailable: (cwd: string, sessionId: string) => boolean; // 该会话 journal 是否仍在磁盘上。
};

/** 布局快照需要的运行期事实：由外壳从各标签运行时现读。 */
type TabLayoutFacts = {
  cwd: string; // 标签当前的工作目录。
  sessionId: string | null; // 标签当前持有的会话身份；空白标签为 null。
  title: string; // 标签当前显示的标题。
};

/** 待加载登记表：标签身份 → 尚未载入的会话。 */
type TabRestoreRegistry = {
  register: (tabId: string, pending: PendingTabRestore) => void; // 登记一个待载入会话，通常紧接在创建标签之后。
  take: (tabId: string) => PendingTabRestore | null; // 取走待载内容；重复调用返回 null，一次激活只消费一次。
  get: (tabId: string) => PendingTabRestore | null; // 只读视图：标题投影与会话归属要读它。
  captureEntry: (tabId: string, facts: TabLayoutFacts) => TabLayoutEntry; // 单个标签的布局事实。
  forget: (tabId: string) => void; // 标签关闭时释放身份，避免残留占用会话归属。
};

// 启动只重放活动标签，但其余条目仍要进标签栏；上限约束的是最坏情况下的条目数。
const DEFAULT_MAX_RESTORE_ENTRIES = 12;

/**
 * 折算恢复计划；返回 null 表示「没有可用布局」，调用方退回单标签全新启动。
 *
 * 只有整份不可信时才整体作废：布局缺失、启动目录不符、或折算后没有任何可恢复条目。
 * 单个条目则逐条淘汰——会话已删、字段非法、身份重复、超出上限都只影响它自己。
 */
function createRestorePlan(layout: TabLayout | null, options: RestorePlanOptions): RestorePlan | null {
  if (!layout || layout.cwd !== options.cwd) {
    return null;
  }

  const candidates = layout.entries.slice(0, DEFAULT_MAX_RESTORE_ENTRIES);
  const seenSessionIds = new Set<string>();
  const entries: RestorePlanEntry[] = [];

  for (const candidate of candidates) {
    if (candidate.sessionId === null) {
      // 空标签没有 journal 可查：目录照原样恢复，用户上次 `/cd` 过去的位置因此保留。
      entries.push({ cwd: candidate.cwd, sessionId: null, title: null });
      continue;
    }

    // 身份先占位再查存在性：重复条目一律让先出现的那条说了算。
    if (seenSessionIds.has(candidate.sessionId)) {
      continue;
    }

    seenSessionIds.add(candidate.sessionId);

    if (!options.isSessionAvailable(candidate.cwd, candidate.sessionId)) {
      continue;
    }

    entries.push({ cwd: candidate.cwd, sessionId: candidate.sessionId, title: candidate.title });
  }

  if (entries.length === 0) {
    return null;
  }

  return {
    entries,
    activeIndex: Math.min(Math.max(layout.activeIndex, 0), entries.length - 1)
  };
}

/**
 * 创建待加载登记表。
 *
 * 登记表只回答问题，不执行动作：它不知道运行时、不写终端、也不决定文案之外的任何事情，
 * 因此懒加载的判定可以脱离 TTY 单测。
 */
function createTabRestoreRegistry(): TabRestoreRegistry {
  const pending = new Map<string, PendingTabRestore>();

  return {
    register(tabId, entry) {
      pending.set(tabId, entry);
    },
    take(tabId) {
      const entry = pending.get(tabId);

      if (!entry) return null;

      // 无论能否载入，这次激活都消费掉待载内容：失败会降级为空白标签，不留半加载状态。
      pending.delete(tabId);
      return entry;
    },
    get(tabId) {
      return pending.get(tabId) ?? null;
    },
    captureEntry(tabId, facts) {
      const entry = pending.get(tabId);

      // 待加载标签用快照：它还没载入运行时，此刻运行时的目录与身份都不可信。
      if (entry) {
        return { cwd: entry.cwd, sessionId: entry.sessionId, title: entry.title };
      }

      // 标题只对已落盘会话有意义：空白标签写成 null，恢复时才不会凭空造出一个标题。
      return { cwd: facts.cwd, sessionId: facts.sessionId, title: facts.sessionId === null ? null : facts.title };
    },
    forget(tabId) {
      pending.delete(tabId);
    }
  };
}

/** 载入失败的文案；标题的兜底文案由调用方从会话状态取，不在这里再复制一份。 */
function describeRestoreFailure(pending: PendingTabRestore, title: string): string {
  return `无法恢复会话「${pending.title || title}」，本标签按空白会话打开`;
}

export {
  createRestorePlan,
  createTabRestoreRegistry,
  describeRestoreFailure
};

export type {PendingTabRestore};
