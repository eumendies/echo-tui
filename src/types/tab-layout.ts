/**
 * 标签布局的持久化协议：跨进程只带「上次开着哪些标签」。
 *
 * 布局是便利性数据，不是会话事实：未读、草稿、运行中 turn、审批、上下文用量、滚动位置
 * 都不进入这里。任何字段不可信时整份或该条目作废，调用方退回全新启动。
 */

/** 一个标签条目：它自己的工作目录与（可选）会话身份。 */
export type TabLayoutEntry = {
  cwd: string; // 该标签自己的工作目录；`/cd` 之后会话会落在该目录对应的分区。
  sessionId: string | null; // 会话身份；空标签为 null。
  title: string | null; // 标签标题快照；未载入会话时标签栏用它，没有会话时为 null。
};

/** 磁盘上的布局文件：schema 版本、启动目录、活动下标与有序条目。 */
export type TabLayout = {
  schemaVersion: 1; // 布局文件版本；与当前实现不符即整份作废。
  cwd: string; // 写入这份布局时的启动目录；与本次启动目录不符即整份作废。
  activeIndex: number; // 活动标签在 `entries` 中的下标；越界时由恢复侧夹取。
  entries: TabLayoutEntry[]; // 有序标签条目；顺序即标签栏顺序。
};

/** 写入布局的输入：版本由 store 自己盖章，调用方只提供运行期事实。 */
export type TabLayoutInput = {
  cwd: string; // 本次启动目录；同时决定文件落在哪个项目分区。
  activeIndex: number; // 当前活动标签在 `entries` 中的下标。
  entries: TabLayoutEntry[]; // 按标签栏顺序排列的条目。
};

/** 布局文件的读写端口；读取侧永不抛错，写入侧失败静默丢弃。 */
export type TabLayoutStore = {
  read: (cwd: string) => TabLayout | null; // 读取并校验；缺失、损坏或版本不符返回 null。
  write: (input: TabLayoutInput) => void; // 原子写入；失败静默丢弃本次快照，永不抛错。
  sessionExists: (cwd: string, sessionId: string) => boolean; // 会话 journal 是否仍在磁盘上。
};
