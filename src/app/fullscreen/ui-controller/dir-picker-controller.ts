/**
 * fullscreen 目录浏览浮层的状态与输入：只持有浏览路径、条目与焦点。
 *
 * 目录读取与切换事务都由组合根提供的端口完成，控制器不读盘、不渲染、不感知终端尺寸；
 * 快照复用列表浮层，因此几何、溢出区间、hover 与命中区域与模型、会话浮层完全一致。
 */
import * as path from 'node:path';

import {INPUT_EVENTS} from '../../../input/event-types';

import type {CommandWorkspaceBrowsePort, CommandWorkspaceSwitchResult} from '../../../types/command';
import type {ListPopoverSnapshot} from '../../../types/fullscreen-popover';
import type {InputEvent, MouseWheelDirection} from '../../../types/input';
import type {PointerClickTarget, PointerWheelTarget} from '../../../types/pointer';
import type {UiInputController} from '../../ui-controller/ui-controller';

type DirPickerOptions = {
  workspace: () => CommandWorkspaceBrowsePort; // 按需读取工作目录能力：命令宿主晚于 UI 装配创建。
  switchTo: (target: string) => CommandWorkspaceSwitchResult; // 目录切换事务，含会话收尾，由组合根编排。
  onChange: () => void; // 状态变化后请求一次重绘。
  onNotice: (message: string, level: 'info' | 'error') => void; // 结果反馈通道：失败用 error，未发生切换用 info。
};

/**
 * 列表行：动作行、上级入口与子目录共用同一份下标，快照按行序 1:1 投影。
 *
 * 行类型决定点击与回车的语义——动作行提交、子目录进入浏览、上级入口回退，
 * 因此浏览过程中不会因为误触目录行而迁移工作目录。
 */
type DirPickerRow =
  | {kind: 'commit'} // 首行动作行：提交当前浏览目录。
  | {kind: 'parent'} // 顶部上级入口；提交目标是浏览路径的父目录。
  | {kind: 'directory'; name: string; path: string}; // 浏览路径的直接子目录。

class DirPickerController implements UiInputController<ListPopoverSnapshot> {
  readonly id = 'dir-picker';
  readonly viewKind = 'popover';
  private readonly options: DirPickerOptions;
  private browsing: string | null = null;
  private rows: DirPickerRow[] = [];
  private selectedIndex = 0;

  constructor(options: DirPickerOptions) {
    this.options = options;
  }

  /** 浮层是否打开；用于输入消费者优先级判定。 */
  isActive(): boolean {
    return this.browsing !== null;
  }

  /** 渲染层读取的最小状态；未打开时返回 null。 */
  getView(): ListPopoverSnapshot | null {
    if (this.browsing === null) {
      return null;
    }

    return {
      kind: 'list-picker',
      title: `选择目录 · ${this.browsing}`,
      items: this.rows.map((row) => ({label: rowLabel(row)})),
      selectedIndex: this.selectedIndex
    };
  }

  /**
   * 以当前工作目录为起点打开；焦点落在首个可直接进入的子目录，避免打开瞬间
   * 回车就回退上级或提交一个用户还没确认的转换。
   */
  open(): void {
    const workspace = this.options.workspace();
    const cwd = workspace.getCurrent();

    // 起点目录本身不可访问才是失败；可读但没有可浏览项（根目录且无子目录）只是无事可做。
    if (!workspace.isDirectory(cwd)) {
      this.options.onNotice(`无法读取目录内容：${cwd}`, 'error');
      return;
    }

    const rows = this.readRows(workspace, cwd);

    if (!hasBrowseRow(rows)) {
      this.options.onNotice(`当前目录没有可浏览的子目录：${cwd}`, 'info');
      return;
    }

    this.browsing = cwd;
    this.rows = rows;
    this.selectedIndex = firstEntryIndex(rows);
    this.options.onChange();
  }

  /** 关闭浮层；不带提交语义。 */
  close(): void {
    if (this.browsing === null) {
      return;
    }

    this.browsing = null;
    this.rows = [];
    this.selectedIndex = 0;
    this.options.onChange();
  }

  /** 鼠标点击某一项：先同步焦点再按行类型执行，避免状态与视觉错位。 */
  activate(index: number): void {
    if (this.browsing === null || index < 0 || index >= this.rows.length) {
      return;
    }

    this.selectedIndex = index;
    this.activateRow();
  }

  /** 命中浮层后按关闭遮罩或列表项执行；身份与当前 winner 已由路由校验。 */
  handlePointer(target: PointerClickTarget, phase: 'hover' | 'activate'): void {
    if (phase !== 'activate' || target.kind !== 'popover') return;
    if (target.action === 'dismiss') this.close();
    else this.activate(target.index);
  }

  /** 浮层滚轮与方向键共用一项的移动步长，只移动焦点，不提交。 */
  handleWheel(target: PointerWheelTarget, direction: MouseWheelDirection): void {
    if (target.pane === 'popover' && this.browsing !== null) {
      this.move(direction === 'up' ? -1 : 1);
    }
  }

  /**
   * 处理键盘：上移下移改焦点、右移下钻、左移回退、回车提交、Esc 关闭；
   * 其余按键先关闭再交回下层，避免「打字打到一半变成浮层操作」。
   */
  handleEvent(event: InputEvent): boolean {
    if (this.browsing === null) {
      return false;
    }

    if (event.type === INPUT_EVENTS.MOVE_UP || event.type === INPUT_EVENTS.MOVE_DOWN) {
      this.move(event.type === INPUT_EVENTS.MOVE_UP ? -1 : 1);
      return true;
    }

    if (event.type === INPUT_EVENTS.MOVE_RIGHT) {
      this.descend();
      return true;
    }

    if (event.type === INPUT_EVENTS.MOVE_LEFT) {
      this.ascend();
      return true;
    }

    if (event.type === INPUT_EVENTS.SUBMIT) {
      this.activateRow();
      return true;
    }

    if (event.type === INPUT_EVENTS.ESCAPE) {
      this.close();
      return true;
    }

    // 退出键先收起浮层，但仍放行给退出逻辑。
    this.close();
    return false;
  }

  /**
   * 生成一次浏览的条目：动作行恒在首位，其后是非根目录的 `../`，
   * 再接子目录（顺序沿用端口给出的名称排序）。
   */
  private readRows(workspace: CommandWorkspaceBrowsePort, browsing: string): DirPickerRow[] {
    const directories: DirPickerRow[] = workspace.listDirectories(browsing)
      .map((name) => ({kind: 'directory', name, path: path.join(browsing, name)}));
    const rows: DirPickerRow[] = [{kind: 'commit'}, ...directories];

    // 文件系统根目录没有上级，`../` 只会绕回自身。
    if (path.dirname(browsing) !== browsing) {
      rows.splice(1, 0, {kind: 'parent'});
    }

    return rows;
  }

  /**
   * 切换浏览路径但不提交：目标已不可访问时保留原列表与焦点并提示。
   * focusName 用于回退时把焦点落到刚离开的子目录，找不到时回落到首个可浏览行。
   */
  private browseTo(target: string, focusName?: string): void {
    const workspace = this.options.workspace();

    if (!workspace.isDirectory(target)) {
      this.options.onNotice(`无法进入目录：${target}`, 'error');
      return;
    }

    const rows = this.readRows(workspace, target);
    const preferred = focusName === undefined
      ? -1
      : rows.findIndex((row) => row.kind === 'directory' && row.name === focusName);

    this.browsing = target;
    this.rows = rows;
    this.selectedIndex = preferred >= 0 ? preferred : firstEntryIndex(rows);
    this.options.onChange();
  }

  /** 右移进入高亮子目录；焦点在上级入口上时等同左移，落在动作行上则不产生效果。 */
  private descend(): void {
    const row = this.rows[this.selectedIndex];

    if (!row || row.kind === 'commit') {
      return;
    }

    if (row.kind === 'parent') {
      this.ascend();
      return;
    }

    this.browseTo(row.path);
  }

  /** 左移回退到上级目录；文件系统根目录保持原地不动。 */
  private ascend(): void {
    if (this.browsing === null) {
      return;
    }

    const parent = path.dirname(this.browsing);

    if (parent === this.browsing) {
      return;
    }

    // 回退后焦点回到刚才离开的子目录，连续来回浏览不需要重新找位置。
    this.browseTo(parent, path.basename(this.browsing));
  }

  /**
   * 按高亮行的类型执行点击或回车：动作行提交、子目录进入、上级入口回退。
   */
  private activateRow(): void {
    const row = this.rows[this.selectedIndex];

    if (!row) {
      return;
    }

    if (row.kind === 'commit') {
      this.commit();
      return;
    }

    if (row.kind === 'parent') {
      this.ascend();
      return;
    }

    this.browseTo(row.path);
  }

  /**
   * 提交当前浏览目录：先关闭浮层，切换成功时整屏重建由工作目录端口触发；
   * 失败时界面已回到普通输入态，只留一条提示；目标等于当前目录时补齐与 `/cd` 一致的结果反馈。
   */
  private commit(): void {
    const browsing = this.browsing;

    if (browsing === null) {
      return;
    }

    this.close();
    const result = this.options.switchTo(browsing);

    if (!result.ok) {
      this.options.onNotice(result.error || '切换目录失败', 'error');
      return;
    }

    if (!result.changed) {
      this.options.onNotice(`已在当前目录：${result.cwd}`, 'info');
    }
  }

  private move(delta: number): void {
    const next = Math.max(0, Math.min(this.selectedIndex + delta, this.rows.length - 1));

    if (next === this.selectedIndex) {
      return;
    }

    this.selectedIndex = next;
    this.options.onChange();
  }
}

/** 动作行、上级入口与子目录共用同一份行渲染，差异只在主文本。 */
function rowLabel(row: DirPickerRow): string {
  if (row.kind === 'commit') {
    return '切换到此目录';
  }

  return row.kind === 'parent' ? '../' : `${row.name}/`;
}

/**
 * 打开与下钻后的焦点：优先第一个子目录，其次上级入口，最后才落在动作行。
 * 动作行是提交入口，不该成为刚打开时的默认焦点。
 */
function firstEntryIndex(rows: DirPickerRow[]): number {
  const directory = rows.findIndex((row) => row.kind === 'directory');

  if (directory >= 0) {
    return directory;
  }

  const parent = rows.findIndex((row) => row.kind === 'parent');
  return parent >= 0 ? parent : 0;
}

/** 列表里除动作行外是否还有可浏览项；没有时不值得打开一个只能提交的空卡片。 */
function hasBrowseRow(rows: DirPickerRow[]): boolean {
  return rows.some((row) => row.kind !== 'commit');
}

export {DirPickerController};
export type {DirPickerOptions};
