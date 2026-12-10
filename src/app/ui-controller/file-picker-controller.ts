import * as fs from 'node:fs';
import * as path from 'node:path';

import * as composerOps from '../../input/composer';
import {INPUT_EVENTS} from '../../input/event-types';
import {formatFileMention} from '../../input/file-mentions';
import {capUtf8Text} from '../../tools/tool-handler-utils';
import type {ComposerState} from '../../types/composer';
import type {FilePickerCommandSurface, FilePickerSurfaceEntry} from '../../types/command';
import type {InputEvent, MouseWheelDirection} from '../../types/input';
import type {PointerClickTarget, PointerWheelTarget} from '../../types/pointer';
import type {UiInputController} from './ui-controller';
import type {CommandViewPort} from '../../types/command';
import {resolveSelectionIndex, selectionIdAt} from '../../types/command/selection';

type FilePickerEntryKind = FilePickerSurfaceEntry['kind'];

type FilePickerEntry = {
  kind: FilePickerEntryKind;
  name: string;
  path: string;
  selectable: boolean;
};

type TextPreviewData =
  | {kind: 'text'; lines: string[]; meta: string; name: string}
  | {kind: 'message'; lines: string[]};

type FilePickerState = {
  currentDir: string;
  entries: FilePickerEntry[];
  selectedId: string; // 当前光标条目的绝对路径；过滤或换目录后不复用位置。
  notice?: string;
  query: string;
  selectedPaths: string[];
  triggerStart: number;
  triggerEnd: number;
};

type FilePickerControllerOptions = {
  cwd: () => string;
  onChange: () => void;
  viewPort: CommandViewPort; // 焦点区域、预览偏移与滚动上界的唯一来源。
};

const TEXT_PREVIEW_BYTES = 64 * 1024;
const TEXT_PREVIEW_LINES = 500;
const CODE_PREVIEW_EXTENSIONS = new Set([
  '.bash',
  '.c',
  '.cc',
  '.cjs',
  '.cpp',
  '.cs',
  '.css',
  '.go',
  '.h',
  '.hpp',
  '.html',
  '.ini',
  '.java',
  '.js',
  '.json',
  '.jsonc',
  '.jsx',
  '.kt',
  '.kts',
  '.less',
  '.mjs',
  '.php',
  '.ps1',
  '.py',
  '.rb',
  '.rs',
  '.sass',
  '.scala',
  '.scss',
  '.sh',
  '.sql',
  '.swift',
  '.toml',
  '.ts',
  '.tsx',
  '.xml',
  '.yaml',
  '.yml',
  '.zsh'
]);
const CODE_PREVIEW_FILENAMES = new Set(['dockerfile', 'gemfile', 'makefile', 'procfile', 'rakefile']);

/**
 * 管理 composer 内 @ 文件选择器的 transient 状态、文件列表和按键语义。
 */
class FilePickerController implements UiInputController<FilePickerCommandSurface> {
  readonly id = 'file-picker';
  readonly isModal = true;
  private readonly composer: ComposerState;
  private readonly options: FilePickerControllerOptions;
  private readonly textPreviewCache: Map<string, TextPreviewData>;
  private state: FilePickerState | null;

  constructor(composer: ComposerState, options: FilePickerControllerOptions) {
    this.composer = composer;
    this.options = options;
    this.textPreviewCache = new Map();
    this.state = null;
  }

  /** 是否由文件选择器接管 composer 输入。 */
  isActive(): boolean {
    return this.state !== null;
  }

  open(triggerStart: number): void {
    const cwd = this.options.cwd();
    const loaded = loadDirectoryEntries(cwd, '');
    this.textPreviewCache.clear();
    // 选择器重新打开：焦点回到列表、预览偏移归零，避免继承上一次的浏览位置。
    this.options.viewPort.resetView();
    this.state = {
      currentDir: '',
      entries: loaded.entries,
      selectedId: '',
      notice: loaded.notice,
      query: '',
      selectedPaths: [],
      triggerEnd: triggerStart + 1,
      triggerStart
    };
    this.options.onChange();
  }

  close(): void {
    this.textPreviewCache.clear();
    this.state = null;
    this.options.onChange();
  }

  handleEvent(event: InputEvent): void {
    if (!this.state) {
      return;
    }

    if (event.type === INPUT_EVENTS.TEXT) {
      this.handleText(event.value);
      return;
    }

    if (event.type === INPUT_EVENTS.BACKSPACE) {
      this.handleBackspace();
      return;
    }

    if (event.type === INPUT_EVENTS.ESCAPE) {
      this.close();
      return;
    }

    if (event.type === INPUT_EVENTS.MOVE_UP) {
      this.move(-1);
      return;
    }

    if (event.type === INPUT_EVENTS.MOVE_DOWN) {
      this.move(1);
      return;
    }

    if (event.type === INPUT_EVENTS.MOVE_RIGHT || event.type === INPUT_EVENTS.TAB) {
      this.enterOrFocusPreview();
      return;
    }

    if (event.type === INPUT_EVENTS.MOVE_LEFT) {
      this.backOrFocusList();
      return;
    }

    if (event.type === INPUT_EVENTS.SUBMIT) {
      this.confirm();
    }
  }

  /** 按文件条目目标处理点击：未选中的条目只切换当前项与预览，已选中的条目执行进入或勾选。 */
  handlePointer(target: PointerClickTarget, phase: 'hover' | 'activate'): boolean {
    if (target.kind !== 'command' || target.target.kind !== 'file_picker_entry') return false;
    const {id} = target.target;
    if (!this.state || typeof id !== 'string' || id === '') {
      return false;
    }

    // hover 只做视觉（区域声明 highlight），这里只接收点击。
    if (phase !== 'activate') {
      return false;
    }

    const entries = this.getEntries();
    const entry = entries.find((candidate) => candidate.path === id);

    if (!entry) {
      return false;
    }

    // 用实际展示的当前项比较：`selectedId` 为空时列表仍把首项画成当前项。
    const alreadySelected = this.currentEntry()?.path === id;

    if (!alreadySelected) {
      // 未选中：只切换当前项与预览，不进入目录、不改多选。
      this.options.viewPort.focusPane('list');
      this.state = {...this.state, selectedId: id, notice: undefined};
      this.resetPreviewScroll();
      this.options.onChange();
      return true;
    }

    // 已选中：沿用既有语义，并保证焦点回到列表、过期提示被清掉。
    if (this.options.viewPort.focusedPane() !== 'list' || this.state.notice !== undefined) {
      this.state = {...this.state, notice: undefined};
      this.options.viewPort.focusPane('list');
      this.options.onChange();
    }

    if (entry.kind === 'directory') {
      this.enterOrFocusPreview();
      return true;
    }

    this.toggleCurrent();
    return true;
  }

  /** 左侧列表列逐项移动当前条目；右侧只滚动文本预览。 */
  handleWheel(target: PointerWheelTarget, direction: MouseWheelDirection): boolean {
    if (!this.state) {
      return false;
    }

    const step = direction === 'up' ? -1 : 1;

    if (target.pane === 'list') {
      // 边界上不切焦点、不重置预览。
      return this.moveListSelection(step);
    }

    if (target.pane !== 'secondary') {
      return false;
    }

    const surface = this.getView();

    if (!surface || this.currentEntry()?.kind !== 'text') {
      return false;
    }

    // 历史偏移可能超出当前窗口；按可见边界静默，不拉回也不抢焦点。
    if (!this.options.viewPort.scrollContent(surface, step)) {
      return false;
    }

    this.state = {...this.state, notice: undefined};
    this.options.viewPort.focusPane('content');
    this.options.onChange();
    return true;
  }

  /** 输出完整的有界文本预览及物理行偏移，由 renderer 按当前列宽裁剪可见窗口。 */
  getView(): FilePickerCommandSurface | null {
    if (!this.state) {
      return null;
    }

    const entries = this.getEntries();
    const current = resolveEntry(entries, this.state.selectedId);

    return {
      kind: 'file_picker',
      currentDir: path.join(this.options.cwd(), this.state.currentDir),
      entries: entries.map((entry) => ({
        ...entry,
        selected: this.state?.selectedPaths.includes(entry.path) ?? false
      })),
      notice: this.state.notice,
      previewLines: this.createPreview(current),
      previewMode: current?.kind === 'text' && isCodeLikePreviewPath(current.path) ? 'code' : 'text',
      query: this.state.query,
      selectedId: current?.path ?? '',
      selectedPaths: [...this.state.selectedPaths],
      title: '选择文件'
    };
  }

  /** 追加查询后使用 composer 实际边界，避免组合字符跨输入事件合并时吞掉后文。 */
  private handleText(value: string): void {
    if (!this.state) {
      return;
    }

    if (value === ' ') {
      this.toggleCurrent();
      return;
    }

    composerOps.replaceRange(this.composer, this.state.triggerEnd, this.state.triggerEnd, value);
    // 查询变化会换掉候选集：预览必须回到新文件的开头，焦点回到列表。
    this.options.viewPort.resetView();
    this.state = {
      ...this.state,
      selectedId: '',
      notice: undefined,
      query: this.composer.chars.slice(this.state.triggerStart + 1, this.composer.cursor).join(''),
      triggerEnd: this.composer.cursor
    };
    this.options.onChange();
  }

  /** 按 grapheme 删除查询；同步实际范围与过滤文本，删除 @ 时关闭选择器。 */
  private handleBackspace(): void {
    if (!this.state) {
      return;
    }

    if (this.state.triggerEnd <= this.state.triggerStart) {
      this.close();
      return;
    }

    composerOps.replaceRange(this.composer, this.state.triggerEnd - 1, this.state.triggerEnd, '');

    if (this.composer.cursor <= this.state.triggerStart) {
      this.close();
      return;
    }

    // 退格同样改变滤波结果：复用打开时的视图重置，避免候选换掉后仍停在旧预览偏移。
    this.options.viewPort.resetView();
    this.state = {
      ...this.state,
      selectedId: '',
      notice: undefined,
      query: this.composer.chars.slice(this.state.triggerStart + 1, this.composer.cursor).join(''),
      triggerEnd: this.composer.cursor
    };
    this.options.onChange();
  }

  /** 把预览偏移归零；surface 尚未就绪时无需处理，新 surface 本身就从首行开始。 */
  private resetPreviewScroll(): void {
    const surface = this.getView();
    if (surface) this.options.viewPort.resetContentScroll(surface);
  }

  private move(direction: number): void {
    if (!this.state) {
      return;
    }

    if (this.options.viewPort.focusedPane() === 'content') {
      const surface = this.getView();
      const changed = surface ? this.options.viewPort.scrollContent(surface, direction) : false;

      if (changed || this.state.notice) {
        this.state = {...this.state, notice: undefined};
        this.options.onChange();
      }
      return;
    }

    this.moveListSelection(direction);
  }

  /**
   * 列表逐项移动当前条目：键盘上下键与列表滚轮共用。
   * 返回是否真的换了当前项；边界上不重置预览、不抢焦点、不重绘。
   */
  private moveListSelection(direction: number): boolean {
    if (!this.state) {
      return false;
    }

    const entries = this.getEntries();
    const currentIndex = resolveSelectionIndex(entries, entryPathOf, this.state.selectedId);
    // 用解析后的当前项比较：`selectedId` 为空时列表把首项画成当前项。
    const currentId = selectionIdAt(entries, entryPathOf, currentIndex) ?? '';
    const nextId = selectionIdAt(entries, entryPathOf, currentIndex + direction) ?? '';

    if (nextId === currentId) {
      return false;
    }

    this.options.viewPort.focusPane('list');
    this.state = {
      ...this.state,
      selectedId: nextId,
      notice: undefined
    };
    this.resetPreviewScroll();
    this.options.onChange();
    return true;
  }

  private enterOrFocusPreview(): void {
    const entry = this.currentEntry();

    if (!this.state || !entry) {
      return;
    }

    if (entry.kind === 'directory') {
      const loaded = loadDirectoryEntries(this.options.cwd(), entry.path);
      this.state = {...this.state, currentDir: entry.path, entries: loaded.entries, selectedId: '', notice: loaded.notice, query: ''};
      this.options.viewPort.focusPane('list');
      this.resetPreviewScroll();
      composerOps.replaceRange(this.composer, this.state.triggerStart + 1, this.state.triggerEnd, '');
      this.state.triggerEnd = this.state.triggerStart + 1;
      this.options.onChange();
      return;
    }

    if (this.options.viewPort.focusedPane() !== 'content' || this.state.notice) {
      this.state = {...this.state, notice: undefined};
      this.options.viewPort.focusPane('content');
      this.options.onChange();
    }
  }

  private backOrFocusList(): void {
    if (!this.state) {
      return;
    }

    if (this.options.viewPort.focusedPane() === 'content') {
      this.state = {...this.state, notice: undefined};
      this.options.viewPort.focusPane('list');
      this.options.onChange();
      return;
    }

    const parent = path.posix.dirname(this.state.currentDir);
    const parentDir = parent === '.' ? '' : parent;

    if (parent === '.' && this.state.currentDir === '' && !this.state.notice && this.state.query === '') {
      return;
    }

    const loaded = loadDirectoryEntries(this.options.cwd(), parentDir);

    this.state = {
      ...this.state,
      currentDir: parentDir,
      entries: loaded.entries,
      selectedId: '',
      notice: loaded.notice,
      query: ''
    };
    this.resetPreviewScroll();
    composerOps.replaceRange(this.composer, this.state.triggerStart + 1, this.state.triggerEnd, '');
    this.state.triggerEnd = this.state.triggerStart + 1;
    this.options.onChange();
  }

  private toggleCurrent(): void {
    const entry = this.currentEntry();

    if (!this.state || !entry) {
      return;
    }

    if (!entry.selectable) {
      this.state = {...this.state, notice: '该文件类型暂不支持选择'};
      this.options.onChange();
      return;
    }

    const selected = this.state.selectedPaths.includes(entry.path)
      ? this.state.selectedPaths.filter((item) => item !== entry.path)
      : [...this.state.selectedPaths, entry.path];
    this.state = {...this.state, selectedPaths: selected, notice: undefined};
    this.options.onChange();
  }

  /**
   * Enter 确认当前项或已选路径，原子替换查询并建立引用范围；无可选项时保留面板与普通查询。
   * 引用及光标使用 composer 的 grapheme 索引，选择和浏览本身不建立引用。
   */
  private confirm(): void {
    const entry = this.currentEntry();

    if (!this.state) {
      return;
    }

    const paths = this.state.selectedPaths.length > 0 ? this.state.selectedPaths : entry?.selectable ? [entry.path] : [];

    if (paths.length === 0) {
      const notice = entry ? '该文件类型暂不支持选择' : this.state.notice || '当前没有可插入路径';
      this.state = {...this.state, notice};
      this.options.onChange();
      return;
    }

    composerOps.replaceWithFileMentions(this.composer, this.state.triggerStart, this.state.triggerEnd, paths);
    this.state = null;
    this.options.onChange();
  }

  private currentEntry(): FilePickerEntry | null {
    return resolveEntry(this.getEntries(), this.state?.selectedId ?? '');
  }

  private getEntries(): FilePickerEntry[] {
    if (!this.state) {
      return [];
    }

    const query = this.state.query.toLowerCase();

    if (query !== '') {
      return this.state.entries.filter((entry) => entry.name.toLowerCase().includes(query) || entry.path.toLowerCase().includes(query));
    }

    return this.state.entries;
  }

  private createPreview(entry: FilePickerEntry | null): string[] {
    if (!this.state || !entry) {
      return ['无可预览内容'];
    }

    if (entry.kind === 'directory') {
      return [`${entry.name}/`, 'directory', '按 Enter 插入目录 · 按 → 进入目录'];
    }

    if (entry.kind === 'pdf') {
      return [entry.name, 'PDF document', '提交时会提取 PDF 文字作为上下文。', '不支持 OCR 或页面渲染。'];
    }

    if (entry.kind === 'image') {
      return [entry.name, 'image', '图片无法在终端内预览。', '选择后会作为图片输入发送给模型。'];
    }

    if (entry.kind === 'unsupported') {
      return [entry.name, '无法预览。', '当前仅支持选择文本、PDF 和受支持图片文件。'];
    }

    return renderTextPreview(getTextPreviewData(this.textPreviewCache, path.join(this.options.cwd(), entry.path)));
  }
}

function createFileEntry(cwd: string, filePath: string): FilePickerEntry {
  const kind = detectFileKind(path.join(cwd, filePath));
  return {
    kind,
    name: path.posix.basename(filePath),
    path: filePath,
    selectable: kind === 'text' || kind === 'pdf' || kind === 'image'
  };
}

function loadDirectoryEntries(cwd: string, relativeDir: string): {entries: FilePickerEntry[]; notice?: string} {
  const absoluteDir = path.join(cwd, relativeDir);

  try {
    const entries = fs.readdirSync(absoluteDir, {withFileTypes: true})
      .filter((dirent) => dirent.name !== '.git')
      .map((dirent) => createDirectoryEntry(cwd, relativeDir, dirent))
      .filter((entry): entry is FilePickerEntry => entry !== null)
      .sort(compareFilePickerEntries);

    return {
      entries,
      notice: entries.length === 0 ? '当前目录没有可显示路径' : undefined
    };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : '读取失败';
    return {entries: [], notice: `读取目录失败：${message}`};
  }
}

function createDirectoryEntry(cwd: string, relativeDir: string, dirent: fs.Dirent): FilePickerEntry | null {
  const filePath = relativeDir === '' ? dirent.name : `${relativeDir}/${dirent.name}`;

  if (dirent.isDirectory()) {
    return {kind: 'directory', name: dirent.name, path: filePath, selectable: true};
  }

  if (!dirent.isFile()) {
    return null;
  }

  return createFileEntry(cwd, filePath);
}

function compareFilePickerEntries(left: FilePickerEntry, right: FilePickerEntry): number {
  if (left.kind === 'directory' && right.kind !== 'directory') {
    return -1;
  }

  if (left.kind !== 'directory' && right.kind === 'directory') {
    return 1;
  }

  return left.name.localeCompare(right.name);
}

function detectFileKind(absolutePath: string): FilePickerEntryKind {
  const extension = path.extname(absolutePath).toLowerCase();

  if (extension === '.pdf') {
    return 'pdf';
  }

  if (['.png', '.jpg', '.jpeg', '.gif', '.webp'].includes(extension)) {
    return 'image';
  }

  try {
    const buffer = Buffer.alloc(4096);
    const fd = fs.openSync(absolutePath, 'r');
    const bytesRead = fs.readSync(fd, buffer, 0, buffer.length, 0);
    fs.closeSync(fd);
    const sample = buffer.subarray(0, bytesRead);

    if (sample.includes(0)) {
      return 'unsupported';
    }

    return 'text';
  } catch {
    return 'unsupported';
  }
}

function getTextPreviewData(cache: Map<string, TextPreviewData>, absolutePath: string): TextPreviewData {
  const cached = cache.get(absolutePath);

  if (cached) {
    return cached;
  }

  const loaded = readTextPreviewData(absolutePath);
  cache.set(absolutePath, loaded);
  return loaded;
}

function readTextPreviewData(absolutePath: string): TextPreviewData {
  try {
    const buffer = fs.readFileSync(absolutePath).subarray(0, TEXT_PREVIEW_BYTES + 1);

    if (buffer.includes(0)) {
      return {kind: 'message', lines: [path.basename(absolutePath), '无法预览。', '当前仅支持选择文本、PDF 和受支持图片文件。']};
    }

    const capped = capUtf8Text(buffer.toString('utf8'), TEXT_PREVIEW_BYTES);
    const lines = capped.text.split(/\r?\n/u).slice(0, TEXT_PREVIEW_LINES);
    const meta = `text · ${lines.length}${capped.truncated ? '+' : ''} lines`;
    return {kind: 'text', lines, meta, name: path.basename(absolutePath)};
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : '读取失败';
    return {kind: 'message', lines: [path.basename(absolutePath), `读取失败：${message}`]};
  }
}

function renderTextPreview(preview: TextPreviewData): string[] {
  if (preview.kind === 'message') {
    return preview.lines;
  }

  return [preview.name, preview.meta, ...preview.lines.map((line, index) => `${index + 1} ${line}`)];
}

function isCodeLikePreviewPath(filePath: string): boolean {
  const extension = path.extname(filePath).toLowerCase();
  const filename = path.basename(filePath).toLowerCase();
  return CODE_PREVIEW_EXTENSIONS.has(extension) || CODE_PREVIEW_FILENAMES.has(filename);
}

/** 归档条目的稳定身份是绝对路径，鼠标命中、选择与预览都以它为唯一键。 */
function entryPathOf(entry: FilePickerEntry): string {
  return entry.path;
}

/**
 * 按路径取出条目；标识失效（条目被过滤或目录已切换）时回落到首个候选，
 * 与 surface 侧 resolveSelectionIndex 的边界口径一致。
 */
function resolveEntry(entries: FilePickerEntry[], selectedId: string): FilePickerEntry | null {
  return entries[resolveSelectionIndex(entries, entryPathOf, selectedId)] ?? null;
}

export {FilePickerController, loadDirectoryEntries, formatFileMention};
export type {FilePickerEntry};
