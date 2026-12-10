const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { FilePickerController } = require('../../src/app/ui-controller/file-picker-controller');
const composerOps = require('../../src/input/composer');
const { INPUT_EVENTS } = require('../../src/input/event-types');
const {renderFilePickerSurface} = require('../../src/render/footer/file-picker-surface');
const {stripAnsi} = require('../../src/render/layout');
const {SurfaceViewStore} = require('../../src/app/command/surface-view-store');
const {createViewCommandPort} = require('../../src/app/command/view-command-port');
const {DEFAULT_TUI_THEME} = require('../../src/config/theme-config');

function createPicker(composer, options) {
  const viewport = () => ({columns: options.columns ? options.columns() : 80, rows: options.rows ? options.rows() : 24});
  const viewStore = new SurfaceViewStore();
  const viewPort = createViewCommandPort({
    appContext: {renderContext: {terminal: {getSize: viewport}, theme: DEFAULT_TUI_THEME}},
    store: viewStore
  });
  const picker = new FilePickerController(composer, {cwd: options.cwd, onChange: options.onChange, viewPort});
  const render = (width, maxLines) => renderFilePickerSurface(picker.getView(), width, maxLines, undefined, {
    focusedPane: viewStore.focusedPane(),
    scroll: viewStore.scrollOf('content')
  });
  return {picker, viewStore, render};
}

function createProject() {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-file-picker-'));
  fs.mkdirSync(path.join(cwd, 'app'));
  fs.writeFileSync(path.join(cwd, 'app', 'main.ts'), 'export const value = 1;\n');
  fs.writeFileSync(path.join(cwd, 'README.md'), '# project\n');
  return cwd;
}

test('FilePickerController query resegmentation and backspace never consume the existing suffix', (t) => {
  const cwd = createProject();
  t.after(() => fs.rmSync(cwd, {recursive: true, force: true}));
  const name = 'e\u0301👩‍💻.txt';
  fs.writeFileSync(path.join(cwd, name), 'contents');
  const composer = composerOps.createComposer('@ 保留后文');
  const {picker, viewStore} = createPicker(composer, {columns: () => 80, cwd: () => cwd, onChange() {}});
  picker.open(0);
  for (const char of Array.from('e\u0301👩‍💻')) {
    picker.handleEvent({type: INPUT_EVENTS.TEXT, value: char});
  }
  assert.equal(picker.getView().query, 'e\u0301👩‍💻');
  assert.equal(composerOps.getText(composer), '@e\u0301👩‍💻 保留后文');
  picker.handleEvent({type: INPUT_EVENTS.BACKSPACE});
  assert.equal(picker.getView().query, 'e\u0301');
  assert.equal(composerOps.getText(composer), '@e\u0301 保留后文');
  picker.handleEvent({type: INPUT_EVENTS.SUBMIT});
  assert.equal(composerOps.getText(composer), `@${name}  保留后文`);
  assert.equal(composer.fileMentions[0].path, name);
});

test('FilePickerController uses Enter to insert directories without entering them', () => {
  const cwd = createProject();
  const composer = composerOps.createComposer('@');
  const {picker, viewStore} = createPicker(composer, {columns: () => 80, cwd: () => cwd, onChange: () => {}});

  picker.open(0);
  assert.equal(picker.getView().currentDir, cwd);
  // 面板与整屏页面共用同一个标题来源，标题文案是唯一从本控制器流出的可见文案。
  assert.equal(picker.getView().title, '选择文件');
  assert.equal(picker.getView().entries[0].kind, 'directory');
  assert.equal(picker.getView().entries[0].selectable, true);

  picker.handleEvent({type: INPUT_EVENTS.SUBMIT});

  assert.equal(picker.getView(), null);
  assert.equal(composerOps.getText(composer), '@app ');
  assert.deepEqual(composer.fileMentions, [{start: 0, end: 4, path: 'app'}]);
});

test('FilePickerController uses Right to enter directories and updates absolute cwd', () => {
  const cwd = createProject();
  const composer = composerOps.createComposer('@');
  const {picker, viewStore} = createPicker(composer, {columns: () => 80, cwd: () => cwd, onChange: () => {}});

  picker.open(0);
  picker.handleEvent({type: INPUT_EVENTS.MOVE_RIGHT});

  const surface = picker.getView();
  assert.equal(surface.currentDir, path.join(cwd, 'app'));
  assert.equal(surface.entries[0].name, 'main.ts');
  assert.equal(surface.previewMode, 'code');
});

test('FilePickerController previews text without padded line numbers', () => {
  const cwd = createProject();
  const composer = composerOps.createComposer('@');
  const {picker, viewStore} = createPicker(composer, {columns: () => 80, cwd: () => cwd, onChange: () => {}});

  picker.open(0);
  picker.handleEvent({type: INPUT_EVENTS.MOVE_DOWN});

  const surface = picker.getView();
  assert.equal(surface.entries.find((entry) => entry.path === surface.selectedId).name, 'README.md');
  assert.equal(surface.previewLines[2], '1 # project');
  assert.equal(surface.previewMode, 'text');
});

test('FilePickerController reaches the last preview line without accumulating overflow scroll', () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-file-picker-preview-'));
  // 零填充标记让首尾行互不为子串，避免 1/11/21 这类误匹配。
  fs.writeFileSync(path.join(cwd, 'long.txt'), Array.from({length: 20}, (_, index) => `row-${String(index + 1).padStart(2, '0')}`).join('\n'));
  const composer = composerOps.createComposer('@');
  const {picker, viewStore, render} = createPicker(composer, {columns: () => 80, cwd: () => cwd, onChange: () => {}});

  picker.open(0);
  picker.handleEvent({type: INPUT_EVENTS.MOVE_RIGHT});
  for (let index = 0; index < 20; index += 1) {
    picker.handleEvent({type: INPUT_EVENTS.MOVE_DOWN});
  }
  // 物理行上界只保证「最后一行可见」；具体偏移由视口高度决定，不作为契约。
  const atEdge = viewStore.scrollOf('content');
  const visible = (needle) => render(80, 21).lines.some((line) => stripAnsi(line).includes(needle));
  assert.ok(atEdge > 0, '内容超出视口时必须能滚动');
  assert.ok(visible('row-20'), '滚到底后最后一行必须可见');
  assert.ok(!visible('row-01'), '滚到底后首行必须已移出');

  picker.handleEvent({type: INPUT_EVENTS.MOVE_DOWN});
  assert.equal(viewStore.scrollOf('content'), atEdge, '到边界后继续按键不再累积偏移');

  picker.handleEvent({type: INPUT_EVENTS.MOVE_UP});
  assert.ok(viewStore.scrollOf('content') < atEdge, '反向按键必须回退偏移');
});

test('FilePickerController expands text preview window from terminal height', () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-file-picker-preview-height-'));
  fs.writeFileSync(path.join(cwd, 'long.txt'), Array.from({length: 40}, (_value, index) => `line ${index + 1}`).join('\n'));
  const composer = composerOps.createComposer('@');
  const {picker, viewStore} = createPicker(composer, {columns: () => 80, cwd: () => cwd, onChange: () => {}, rows: () => 40});

  picker.open(0);

  const surface = picker.getView();
  assert.equal(surface.previewLines[2], '1 line 1');
  assert.equal(surface.previewLines[29], '28 line 28');
});

test('FilePickerController inserts trailing space after file mention', () => {
  const cwd = createProject();
  const composer = composerOps.createComposer('@');
  const {picker, viewStore} = createPicker(composer, {columns: () => 80, cwd: () => cwd, onChange: () => {}});

  picker.open(0);
  picker.handleEvent({type: INPUT_EVENTS.MOVE_DOWN});
  picker.handleEvent({type: INPUT_EVENTS.SUBMIT});

  assert.equal(composerOps.getText(composer), '@README.md ');
  assert.deepEqual(composer.fileMentions, [{start: 0, end: 10, path: 'README.md'}]);
  assert.equal(composer.cursor, composer.chars.length);
});

test('FilePickerController supports selecting directories with files', () => {
  const cwd = createProject();
  const composer = composerOps.createComposer('@');
  const {picker, viewStore} = createPicker(composer, {columns: () => 80, cwd: () => cwd, onChange: () => {}});

  picker.open(0);
  picker.handleEvent({type: INPUT_EVENTS.TEXT, value: ' '});
  picker.handleEvent({type: INPUT_EVENTS.MOVE_DOWN});
  picker.handleEvent({type: INPUT_EVENTS.TEXT, value: ' '});
  assert.deepEqual(composer.fileMentions, []);
  picker.handleEvent({type: INPUT_EVENTS.SUBMIT});

  assert.equal(composerOps.getText(composer), '@app @README.md ');
  assert.deepEqual(composer.fileMentions, [
    {start: 0, end: 4, path: 'app'},
    {start: 5, end: 15, path: 'README.md'}
  ]);
});

test('FilePickerController lazy loads direct children without recursive descendants', () => {
  const cwd = createProject();
  fs.mkdirSync(path.join(cwd, 'app', 'nested'));
  fs.writeFileSync(path.join(cwd, 'app', 'nested', 'deep.ts'), 'export const deep = true;\n');
  const composer = composerOps.createComposer('@');
  const {picker, viewStore} = createPicker(composer, {columns: () => 80, cwd: () => cwd, onChange: () => {}});

  picker.open(0);
  let surface = picker.getView();
  assert.deepEqual(surface.entries.map((entry) => entry.name), ['app', 'README.md']);
  assert.ok(!surface.entries.some((entry) => entry.name === 'main.ts'));

  picker.handleEvent({type: INPUT_EVENTS.MOVE_RIGHT});
  surface = picker.getView();
  assert.deepEqual(surface.entries.map((entry) => entry.name), ['nested', 'main.ts']);

  picker.handleEvent({type: INPUT_EVENTS.MOVE_LEFT});
  surface = picker.getView();
  assert.equal(surface.currentDir, cwd);
  assert.deepEqual(surface.entries.map((entry) => entry.name), ['app', 'README.md']);
});

test('FilePickerController filters the loaded directory without scanning descendants', () => {
  const cwd = createProject();
  const composer = composerOps.createComposer('@');
  const {picker, viewStore} = createPicker(composer, {columns: () => 80, cwd: () => cwd, onChange: () => {}});

  picker.open(0);
  picker.handleEvent({type: INPUT_EVENTS.TEXT, value: 'm'});
  picker.handleEvent({type: INPUT_EVENTS.TEXT, value: 'a'});
  picker.handleEvent({type: INPUT_EVENTS.TEXT, value: 'i'});
  picker.handleEvent({type: INPUT_EVENTS.TEXT, value: 'n'});

  const surface = picker.getView();
  assert.deepEqual(surface.entries, []);
  assert.equal(composerOps.getText(composer), '@main');
});

test('FilePickerController shows notice for empty and missing directories', () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-file-picker-empty-'));
  const composer = composerOps.createComposer('@');
  const {picker} = createPicker(composer, {columns: () => 80, cwd: () => cwd, onChange: () => {}});

  picker.open(0);
  assert.deepEqual(picker.getView().entries, []);
  assert.match(picker.getView().notice, /没有可显示路径/);

  const {picker: missingPicker} = createPicker(composerOps.createComposer('@'), {columns: () => 80, cwd: () => path.join(cwd, 'missing'), onChange: () => {}});
  missingPicker.open(0);
  assert.deepEqual(missingPicker.getView().entries, []);
  assert.match(missingPicker.getView().notice, /读取目录失败/);
});

test('FilePickerController opens large parent directories without full-tree scanning', () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-file-picker-large-'));
  fs.mkdirSync(path.join(cwd, 'repo'));
  for (let index = 0; index < 200; index += 1) {
    fs.writeFileSync(path.join(cwd, 'repo', `file-${index}.txt`), String(index));
  }
  fs.writeFileSync(path.join(cwd, 'root.txt'), 'root');
  const composer = composerOps.createComposer('@');
  const {picker, viewStore} = createPicker(composer, {columns: () => 80, cwd: () => cwd, onChange: () => {}});

  picker.open(0);
  const surface = picker.getView();
  assert.deepEqual(surface.entries.map((entry) => entry.name), ['repo', 'root.txt']);
  assert.equal(surface.notice, undefined);
});

test('FilePickerController consumes Esc by closing the picker surface', () => {
  const cwd = createProject();
  const composer = composerOps.createComposer('@');
  let updates = 0;
  const {picker, viewStore} = createPicker(composer, {columns: () => 80, cwd: () => cwd, onChange: () => { updates += 1; }});

  picker.open(0);
  assert.equal(picker.isActive(), true);

  picker.handleEvent({type: INPUT_EVENTS.ESCAPE});

  assert.equal(picker.isActive(), false);
  assert.equal(picker.getView(), null);
  assert.equal(composerOps.getText(composer), '@');
  assert.equal(updates, 2);
  assert.deepEqual(composer.fileMentions, []);
});

test('FilePickerController mouse entry handling focuses entries, enters directories, and never inserts mentions directly', () => {
  const cwd = createProject();
  const composer = composerOps.createComposer('@');
  const {picker, viewStore} = createPicker(composer, {columns: () => 80, cwd: () => cwd, onChange: () => {}});

  picker.open(0);
  assert.equal(picker.handlePointer({kind: 'composer', control: 'model'}, 'activate'), false);
  assert.equal(picker.handlePointer({kind: 'command', target: {kind: 'file_picker_entry', id: ''}}, 'activate'), false);
  assert.equal(picker.handlePointer({kind: 'command', target: {kind: 'file_picker_entry', id: 'missing'}}, 'activate'), false);
  // hover 只做视觉：路由不会为这些行派发 hover。
  assert.equal(picker.handlePointer({kind: 'command', target: {kind: 'file_picker_entry', id: 'README.md'}}, 'hover'), false);
  assert.equal(composerOps.getText(composer), '@');

  // 第一次点击只切当前项。
  picker.handlePointer({kind: 'command', target: {kind: 'file_picker_entry', id: 'README.md'}}, 'activate');
  assert.equal(picker.getView().entries.find((entry) => entry.path === picker.getView().selectedId).name, 'README.md');
  assert.deepEqual(picker.getView().selectedPaths, []);
  // 第二次点击才勾选。
  picker.handlePointer({kind: 'command', target: {kind: 'file_picker_entry', id: 'README.md'}}, 'activate');
  assert.deepEqual(picker.getView().selectedPaths, ['README.md']);
  assert.equal(composerOps.getText(composer), '@');
  assert.deepEqual(composer.fileMentions, []);

  // 目录同样两级：先选中，再进入。
  picker.handlePointer({kind: 'command', target: {kind: 'file_picker_entry', id: 'app'}}, 'activate');
  assert.equal(picker.getView().currentDir, cwd);
  picker.handlePointer({kind: 'command', target: {kind: 'file_picker_entry', id: 'app'}}, 'activate');
  assert.equal(picker.getView().currentDir, path.join(cwd, 'app'));
  assert.equal(composerOps.getText(composer), '@');
  assert.deepEqual(composer.fileMentions, []);
});

test('FilePickerController list wheel is inert at the list boundary', (t) => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-file-picker-boundary-'));
  t.after(() => fs.rmSync(cwd, {recursive: true, force: true}));
  fs.writeFileSync(path.join(cwd, 'only.txt'), Array.from({length: 40}, (_, index) => `line ${index}`).join('\n'));
  const composer = composerOps.createComposer('@');
  const {picker, viewStore} = createPicker(composer, {columns: () => 80, cwd: () => cwd, onChange: () => {}});
  picker.open(0);
  assert.equal(picker.handleWheel({pane: 'secondary'}, 'down'), true);
  const scroll = viewStore.scrollOf('content');
  assert.ok(scroll > 0);

  assert.equal(picker.handleWheel({pane: 'list'}, 'down'), false);
  assert.equal(viewStore.focusedPane(), 'content', '边界不切焦点');
  assert.equal(viewStore.scrollOf('content'), scroll, '边界不重置预览');
  assert.equal(picker.getView().selectedId, 'only.txt');
});

test('FilePickerController list wheel moves the current entry without touching the selection set', (t) => {
  const cwd = createProject();
  t.after(() => fs.rmSync(cwd, {recursive: true, force: true}));
  const composer = composerOps.createComposer('@');
  const {picker, viewStore} = createPicker(composer, {columns: () => 80, cwd: () => cwd, onChange: () => {}});
  picker.open(0);

  const first = picker.getView().entries[0].path;
  picker.handlePointer({kind: 'command', target: {kind: 'file_picker_entry', id: first}}, 'hover');
  assert.equal(picker.getView().selectedId, first);

  assert.equal(picker.handleWheel({pane: 'list'}, 'down'), true);
  const moved = picker.getView().selectedId;
  assert.notEqual(moved, first, '列表滚轮必须移动当前条目');
  assert.deepEqual(picker.getView().selectedPaths, [], '滚轮不得改变已选路径');
  assert.equal(viewStore.focusedPane(), 'list');
  assert.equal(viewStore.scrollOf('content'), 0, '换条目后预览回到首行');
  assert.equal(composerOps.getText(composer), '@');
});

test('FilePickerController confirms quoted Unicode paths and preserves existing references outside the query', (t) => {
  const cwd = createProject();
  t.after(() => fs.rmSync(cwd, {recursive: true, force: true}));
  const selectedPath = '笔记 e\u0301👩‍💻.md';
  fs.writeFileSync(path.join(cwd, selectedPath), 'note');
  const composer = composerOps.createComposer('🙂 e\u0301 ');
  composerOps.replaceWithFileMentions(composer, composer.cursor, composer.cursor, ['README.md']);
  const firstMention = {...composer.fileMentions[0]};
  const triggerStart = composer.cursor;
  composerOps.insertText(composer, '@后文');
  const {picker, viewStore} = createPicker(composer, {columns: () => 80, cwd: () => cwd, onChange: () => {}});

  picker.open(triggerStart);
  picker.handleEvent({type: INPUT_EVENTS.TEXT, value: '笔记', source: 'paste'});
  assert.deepEqual(composer.fileMentions, [firstMention]);
  assert.equal(picker.getView().entries.length, 1);
  picker.handleEvent({type: INPUT_EVENTS.SUBMIT});

  const display = '@"笔记 e\u0301👩‍💻.md"';
  const mentionEnd = triggerStart + composerOps.createComposer(display).chars.length;
  assert.equal(composerOps.getText(composer), `🙂 e\u0301 @README.md ${display} 后文`);
  assert.deepEqual(composer.fileMentions, [firstMention, {start: triggerStart, end: mentionEnd, path: selectedPath}]);
  assert.equal(composer.cursor, mentionEnd + 1);
  assert.equal(picker.isActive(), false);
});

test('FilePickerController query matches, Space selection and Esc cancellation never establish references', (t) => {
  const cwd = createProject();
  t.after(() => fs.rmSync(cwd, {recursive: true, force: true}));
  const composer = composerOps.createComposer('@');
  const {picker, viewStore} = createPicker(composer, {columns: () => 80, cwd: () => cwd, onChange: () => {}});

  picker.open(0);
  picker.handleEvent({type: INPUT_EVENTS.TEXT, value: 'README.md', source: 'paste'});
  assert.equal(picker.getView().entries.length, 1);
  assert.deepEqual(composer.fileMentions, []);
  picker.handleEvent({type: INPUT_EVENTS.TEXT, value: ' '});
  assert.deepEqual(picker.getView().selectedPaths, ['README.md']);
  assert.deepEqual(composer.fileMentions, []);
  picker.handleEvent({type: INPUT_EVENTS.ESCAPE});

  assert.equal(composerOps.getText(composer), '@README.md');
  assert.deepEqual(composer.fileMentions, []);
  assert.equal(picker.isActive(), false);
});

test('FilePickerController confirms mouse-selected directory and quoted file as separate references only on Enter', (t) => {
  const cwd = createProject();
  t.after(() => fs.rmSync(cwd, {recursive: true, force: true}));
  fs.writeFileSync(path.join(cwd, 'my note.md'), 'note');
  const composer = composerOps.createComposer('@');
  const {picker, viewStore} = createPicker(composer, {columns: () => 80, cwd: () => cwd, onChange: () => {}});
  picker.open(0);
  // 目录沿用 Space 勾选（当前项就是 app）。
  picker.handleEvent({type: INPUT_EVENTS.TEXT, value: ' '});
  assert.deepEqual(picker.getView().selectedPaths, ['app']);
  // 文件走鼠标两级：第一次点击只选中，第二次才勾选。
  picker.handlePointer({kind: 'command', target: {kind: 'file_picker_entry', id: 'my note.md'}}, 'activate');
  assert.deepEqual(picker.getView().selectedPaths, ['app']);
  picker.handlePointer({kind: 'command', target: {kind: 'file_picker_entry', id: 'my note.md'}}, 'activate');
  assert.deepEqual(picker.getView().selectedPaths, ['app', 'my note.md']);
  assert.deepEqual(composer.fileMentions, []);
  assert.equal(composerOps.getText(composer), '@');

  picker.handleEvent({type: INPUT_EVENTS.SUBMIT});

  assert.equal(composerOps.getText(composer), '@app @"my note.md" ');
  assert.deepEqual(composer.fileMentions, [
    {start: 0, end: 4, path: 'app'},
    {start: 5, end: 18, path: 'my note.md'}
  ]);
  assert.equal(composer.cursor, 19);
});

test('FilePickerController cannot confirm empty, unmatched or unsupported entries', (t) => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-file-picker-no-confirm-'));
  t.after(() => fs.rmSync(cwd, {recursive: true, force: true}));
  const composer = composerOps.createComposer('@');
  const {picker, viewStore} = createPicker(composer, {columns: () => 80, cwd: () => cwd, onChange: () => {}});
  picker.open(0);
  picker.handleEvent({type: INPUT_EVENTS.SUBMIT});
  assert.equal(picker.isActive(), true);
  assert.deepEqual(composer.fileMentions, []);
  assert.equal(composerOps.getText(composer), '@');

  fs.writeFileSync(path.join(cwd, 'binary.bin'), Buffer.from([0, 1, 2]));
  picker.close();
  picker.open(0);
  picker.handleEvent({type: INPUT_EVENTS.TEXT, value: ' '});
  picker.handleEvent({type: INPUT_EVENTS.SUBMIT});
  assert.match(picker.getView().notice, /不支持选择/);
  assert.deepEqual(picker.getView().selectedPaths, []);
  assert.deepEqual(composer.fileMentions, []);
  assert.equal(composerOps.getText(composer), '@');

  picker.handleEvent({type: INPUT_EVENTS.TEXT, value: 'missing'});
  picker.handleEvent({type: INPUT_EVENTS.SUBMIT});
  assert.deepEqual(picker.getView().entries, []);
  assert.match(picker.getView().notice, /没有可插入路径/);
  assert.deepEqual(composer.fileMentions, []);
  assert.equal(composerOps.getText(composer), '@missing');
});

test('FilePickerController ignores unavailable previews without changing selection or composer', () => {
  const cwd = createProject();
  const composer = composerOps.createComposer('@');
  let updates = 0;
  const {picker, viewStore} = createPicker(composer, {columns: () => 80, cwd: () => cwd, onChange: () => { updates += 1; }});
  picker.open(0);
  const opened = updates;
  const initialSelection = picker.getView().selectedId;

  assert.equal(picker.handleWheel({pane: 'secondary'}, 'down'), false);
  assert.equal(updates, opened);
  assert.equal(picker.getView().selectedId, initialSelection, '滚轮不改变列表选中项');
  assert.equal(viewStore.focusedPane(), 'list');
  assert.equal(updates, opened);
  assert.equal(picker.getView().currentDir, cwd);
  assert.deepEqual(picker.getView().selectedPaths, []);
  assert.equal(composerOps.getText(composer), '@');
  picker.close();
  assert.equal(picker.handleWheel({pane: 'secondary'}, 'up'), false);
  assert.equal(updates, opened + 1);
});

test('FilePickerController wheel scrolls only the visible text preview range and preserves list selection', () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-file-picker-wheel-preview-'));
  fs.writeFileSync(path.join(cwd, 'long.txt'), Array.from({length: 14}, (_, index) => `line ${index + 1}`).join('\n'));
  const composer = composerOps.createComposer('@');
  let updates = 0;
  const {picker, viewStore} = createPicker(composer, {columns: () => 80, cwd: () => cwd, onChange: () => { updates += 1; }, rows: () => 18});
  picker.open(0);
  const opened = updates;
  const initialSelection = picker.getView().selectedId;

  assert.equal(picker.handleWheel({pane: 'secondary'}, 'up'), false);
  assert.equal(updates, opened);
  // 滚轮在内容区生效，并在边界处静默；具体步数由视口高度决定，不作为契约。
  let steps = 0;
  while (picker.handleWheel({pane: 'secondary'}, 'down')) steps += 1;
  assert.ok(steps > 0, '文本预览必须可滚轮滚动');
  assert.ok(viewStore.scrollOf('content') > 0);
  assert.equal(viewStore.focusedPane(), 'content');
  assert.equal(picker.handleWheel({pane: 'secondary'}, 'down'), false);
  assert.ok(updates >= opened + steps);
  assert.equal(picker.getView().selectedId, initialSelection, '滚轮不改变列表选中项');
  assert.deepEqual(picker.getView().selectedPaths, []);
  assert.equal(picker.handleWheel({pane: 'secondary'}, 'up'), true);
  assert.equal(composerOps.getText(composer), '@');
});

test('FilePickerController wheel reaches file tail after wrapped rows and scrolls within one long line', () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-file-picker-wrap-wheel-'));
  fs.writeFileSync(path.join(cwd, 'long.txt'), [
    ...Array.from({length: 8}, (_, index) => `line ${index + 1}`),
    'W'.repeat(350),
    ...Array.from({length: 4}, (_, index) => `line ${index + 10}`),
    'END_LINE_14'
  ].join('\n'));
  const {picker, viewStore, render} = createPicker(composerOps.createComposer('@'), {cwd: () => cwd, onChange: () => {}, rows: () => 18, columns: () => 80});
  picker.open(0);
  const rightPane = () => render(80, 15).lines.map((line) => stripAnsi(line).split('│')[2] || '').join('\n');
  assert.equal(rightPane().includes('END_LINE_14'), false);

  let steps = 0;
  while (picker.handleWheel({pane: 'secondary'}, 'down')) steps += 1;
  // 折行把一行拆成多行，因此到达尾部需要多步；这是折行语义的行为断言。
  assert.ok(steps > 8, '长行折行后需要多步才能到达尾部');
  assert.equal(rightPane().includes('END_LINE_14'), true);
  assert.equal(picker.handleWheel({pane: 'secondary'}, 'down'), false);

  fs.writeFileSync(path.join(cwd, 'single.txt'), 'Z'.repeat(600));
  picker.close();
  picker.open(0);
  picker.handlePointer({kind: 'command', target: {kind: 'file_picker_entry', id: 'single.txt'}}, 'hover');
  assert.equal(picker.handleWheel({pane: 'secondary'}, 'down'), true);
  assert.ok(viewStore.scrollOf('content') > 0);
});

test('FilePickerController recalculates wrapped preview bounds after terminal resize', () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'echo-file-picker-wrap-resize-'));
  fs.writeFileSync(path.join(cwd, 'long.txt'), 'X'.repeat(180));
  let columns = 80;
  let updates = 0;
  const {picker, viewStore} = createPicker(composerOps.createComposer('@'), {
    columns: () => columns, cwd: () => cwd, onChange: () => { updates += 1; }, rows: () => 18
  });
  picker.open(0);
  assert.equal(picker.handleWheel({pane: 'secondary'}, 'down'), false);
  assert.equal(viewStore.focusedPane(), 'list');
  columns = 30;
  assert.equal(picker.handleWheel({pane: 'secondary'}, 'down'), true);
  assert.ok(viewStore.scrollOf('content') > 0, '缩窄后折行产生可滚动内容');
  assert.equal(viewStore.focusedPane(), 'content');
  assert.ok(updates > 0, '滚动必须触发重绘');
});

test('FilePickerController wheel leaves empty and short previews untouched', () => {
  const cwd = createProject();
  let updates = 0;
  const {picker, viewStore} = createPicker(composerOps.createComposer('@'), {columns: () => 80, cwd: () => cwd, onChange: () => { updates += 1; }});
  picker.open(0);
  const before = updates;
  assert.equal(picker.handleWheel({pane: 'secondary'}, 'down'), false);
  assert.equal(updates, before);
  picker.handleEvent({type: INPUT_EVENTS.TEXT, value: 'missing'});
  const filtered = updates;
  assert.deepEqual(picker.getView().entries, []);
  assert.equal(picker.handleWheel({pane: 'secondary'}, 'down'), false);
  assert.equal(updates, filtered);
});
