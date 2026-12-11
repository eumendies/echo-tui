/**
 * 标签注册表：有序标签集合、唯一活动身份与未读标记。
 *
 * 这里只保存「必须跨帧保留」的事实；标题、运行中、等待确认以及 session 归属每帧从
 * 对应运行时投影，避免同一份状态被缓存成两份。活动身份也归这里——外壳的绘制与指针
 * 归属都读 `activeId()`，不再另存一份镜像，免得切换与关闭时两处必须手动同步。
 */

/** 一个标签的持久事实。 */
export type TabRecord = {
  id: string; // 标签稳定身份，创建后不变。
  unread: boolean; // 是否有用户尚未查看的完成或失败结果。
};

class TabRegistry {
  private records: TabRecord[] = [];
  private activeTabId: string | null = null;
  private nextOrdinal = 1;

  /**
   * 追加一个空标签并返回身份；新建标签总是排在集合末尾。
   *
   * 序号只增不减：身份不复用，旧帧遗留的指针区域与迟到的异步通知才不会误认成新标签。
   * 这里不改变焦点——新建的标签要不要接管屏幕由调用方显式 `activate`，注册表不猜。
   */
  add(): string {
    const id = `tab-${this.nextOrdinal}`;
    this.nextOrdinal += 1;
    this.records.push({ id, unread: false });
    return id;
  }

  /** 移除标签并返回它原来的下标；移除活动标签后活动身份清空，由调用方决定新焦点。 */
  remove(id: string): number | null {
    const index = this.records.findIndex((record) => record.id === id);

    if (index < 0) {
      return null;
    }

    this.records.splice(index, 1);

    if (this.activeTabId === id) {
      this.activeTabId = null;
    }

    return index;
  }

  /** 标签集合快照；顺序即展示顺序。 */
  list(): readonly TabRecord[] {
    return this.records;
  }

  get(id: string): TabRecord | null {
    return this.records.find((record) => record.id === id) ?? null;
  }

  activeId(): string | null {
    return this.activeTabId;
  }

  /** 切换活动标签并清除它的未读标记；未知身份不改变任何状态。 */
  activate(id: string): boolean {
    const record = this.get(id);

    if (!record) {
      return false;
    }

    this.activeTabId = id;
    record.unread = false;
    return true;
  }

  /** 标记未读；活动标签不标记，避免用户正在看的内容被标成未读。 */
  markUnread(id: string): void {
    const record = this.get(id);

    if (!record || record.id === this.activeTabId) {
      return;
    }

    record.unread = true;
  }
}

export { TabRegistry };
