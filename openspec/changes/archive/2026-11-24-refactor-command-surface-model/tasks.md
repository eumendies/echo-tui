## 1. 渲染基线护栏（W0）

- [x] 1.1 新建 `test/render/surface-golden.test.js`，指纹辅助函数 `fingerprint(surfaces, width)`：固定 `DEFAULT_TUI_THEME`、固定领域 fixture，返回 `sha1(lines.join('\n'))`。
  - 偏差：没有单独抽 `renderSurfaceFixture(kind, width)`——fixture 由 `test/fixtures/command-surfaces.js` 统一导出，测试直接按 name 取用，多包一层只是转发。
- [x] 1.2 为简单 surface 建立 fixture：`info`、`select`、`scale`、`confirm`、`choice`（含 inline input 与 tabs）、`btw`。
- [x] 1.3 为双栏 surface 建立 fixture：`resume`（12 个会话 + 预览记录）、`copy`（12 条消息 + 多选态）、`diff`（12 个文件 + hunks）、`file_picker`（目录 + 文本/PDF/图片条目）。
- [x] 1.4 为复杂 surface 建立 fixture：`memory` 的 6 个 section、`mcp` 的 7 个 view、`agents` 的 list/detail/form、`config` 的 8 个 view、`hooks`、`tasks` 的 3 个 mode、`status` 的 3 个 page、`context`、`usage` 的 2 个 view、`skills`。合计 51 条 fixture、19 种 kind。
- [x] 1.5 为每个 fixture 断言 `48 / 80 / 120` 三档宽度下的 `sha1(lines.join('\n'))`，共 153 个指纹；基线由 `node tmp/gen-surface-golden.js` 生成到 `test/render/surface-golden.snapshot.js`。
- [x] 1.6 增加一条覆盖性断言：遍历全部 fixture，断言每种 `CommandSurface` kind 至少被一条 fixture 覆盖，避免新增 surface 时静默漏测。
- [x] 1.7 运行 `npm test` 确认基线全部通过。
  - 后续发现：W0 的 fixture 提示文案是手写的「合理但不对」的占位值，基线只护住了排版、没护住提示 copy。W2 迁移后文案第一次真正被钉住。

## 2. 视口语义（W1）

- [x] 2.1 新建 `src/types/command/view.ts`：定义 `SurfacePane`、`SurfaceViewSnapshot`（按滚动域持有偏移）、`SurfaceScrollDomain`、`SurfaceViewport`、`SurfaceContentView`、`SurfaceScrollMetrics` 与 `CommandViewPort`，每个字段补中文行内注释。
  - 命名偏差：用 `SurfacePane` / `SurfaceViewSnapshot` 而不是 `PaneId` / `SurfaceScroll`—后两者把「焦点区域」和「偏移集合」混成一个词，实际是两份信息。
- [x] 2.2 新建 `src/app/command/surface-view-store.ts`：按滚动域持有偏移，提供 `snapshot / focusedPane / focusPane / scrollOf / setScroll / reset / resetDomain`，`session.open` 与 `session.close` 时整体重置。
- [x] 2.3 在 `src/render/footer/surface-metrics.ts` 收敛上界计算，对外只暴露 `surfaceScrollDomain` / `surfaceScrollMetrics` / `surfacePageMetrics`；原 `calculate*MaxScroll` 与 `calculate*Navigation` 全部删除。
  - 文件名偏差：`surface-metrics.ts` 而非 `surface-scroll.ts`——它同时承载滚动域识别与分页度量，不止滚动。
- [x] 2.4 在 `src/types/command/host.ts` 增加 `view` 域端口：`focusedPane / focusPane / contentScroll / scrollContent / scrollContentByPage / scrollContentToEdge / pageMetrics / resetView / resetContentScroll`，全部只表达意图、不暴露尺寸。
- [x] 2.5 删除 `src/app/command/command-viewport.ts`，从 `status-command-ports.ts`、`history-command-ports.ts` 移除 `getViewport()`；新增 `src/app/command/view-command-port.ts` 装配真实实现。
- [x] 2.6 改造 `src/commands/diff-command-handler.ts`：删除 `detailScroll` 与跨层 import，`handleEvent` / `handleWheel` 改调 `host.view`。
- [x] 2.7 改造 `src/commands/copy-command-handler.ts`：删除 `previewScroll` 与 3 处手写重置。
- [x] 2.8 改造 `src/commands/resume-command-handler.ts`：删除 `previewScroll` 与重置逻辑。
- [x] 2.9 改造 `src/commands/status-command-handler.ts`：删除 `compactionScroll` / `todoScroll`，两个详情页各用一个独立滚动域（`compaction` / `todos`），`MoveHome` / `MoveEnd` 走视图端口。
- [x] 2.10 改造 `src/commands/usage-command-handler.ts`：视口来源换成 `host.view`，`dailyOffset` / `dayModelsOffset` 的分页语义与选中联动保持不变。
- [x] 2.11 改造 `src/commands/config/handler.ts` 的系统提示词阅读态：删除 `readScroll` 与 `projectSystemPromptRead` 跨层调用，改由视图端口；进入与 ESC 退出都归还偏移。
- [x] 2.12 改造 `src/app/state/file-picker-context.ts`：删除 `calculate*` 直接调用，改由视图端口返回钳制结果。
- [x] 2.13 `renderCommandSurface` 改为接收 `SurfaceViewSnapshot`/`SurfaceContentView`；`RenderState.rows` 仍保留，因为它服务 footer 整体高度预算，与单个 surface 的可见窗口无关。
- [x] 2.14 验证：`src/commands/` 对 `render` 的引用为 0；`getViewport` 与 `calculate*MaxScroll` 在 `src/commands/`、`src/app/` 中均为 0 处。
  - `src/app/` 仍有 3 处 render 引用：`main.ts`（装配 renderer）、`subagent-view-controller.ts`（渲染 subagent 视图索引）、`view-command-port.ts`（任务书已豁免）。这三处是 app 层持有渲染器，不属于 command→render 跨层。
- [x] 2.15 验证：手写 `xxxScroll: 0` 重置点为 0 处；切换选中项后内容 pane 从头展示由视图层统一负责。
- [x] 2.16 运行 `npm run typecheck`、`npm test`，`surface-golden.test.js` 全部通过。

## 3. 键位提示下沉（W2）

- [x] 3.1 新建 `src/render/footer/surface-hints.ts`：实现 `surfaceHint(surface, {pannable})`，按 `kind` 与 `mode` / `section` / `view` / `activeField` / 父按键语义分支；文案从现有 handler 逐字搬入。
- [x] 3.2 迁移 `info`、`select`、`scale`、`confirm`、`choice`、`btw` 六个 surface 的提示并删除 handler 侧的 `dismissHint`。
- [x] 3.3 迁移 `diff`、`copy`、`resume`、`file_picker` 四个双栏 surface 的提示。
- [x] 3.4 迁移 `memory`、`mcp`、`agents`、`hooks`、`tasks` 五个管理型 surface 的提示，并按各自 `mode` / `section` 分支。
- [x] 3.5 迁移 `usage`、`status`、`context`、`skills`、`fork`、`help`、`undo`、`clear`、`compact`、`reference`、`mcp-prompt`、`session-browser` 的提示。
  - `config` 的提示本就全部在 `src/render/footer/config-surface.ts` 按视图就地生成，handler 侧无文案，故不改动；`HintedCommandSurface` 显式排除 `{kind:'config'}`，避免复制一份视图分派。
- [x] 3.6 迁移 `src/app/state/tool-approval-context.ts`、`src/app/state/user-question-context.ts`、`src/app/state/file-picker-context.ts` 的提示。
- [x] 3.7 从 `src/types/command/` 的全部 surface 类型中删除 `dismissHint` 字段，并修正相关中文注释。
- [x] 3.8 验证 `grep -rn "dismissHint" src/` 为 0；`src/commands/` 对 `src/render/` 的 import 也为 0（`TASKS_LOG_MAX_LINES` 已移回 command 层）。
- [x] 3.9 运行 `npm test`，并逐条核对基线快照差异（见下方「W2 文案变化说明」）。

### W2 语义字段（替代 `dismissHint` 的领域事实）

| surface | 新字段 | 取值 | 作用 |
| --- | --- | --- | --- |
| `info` | `dismissal` | `esc` / `enter-or-esc` / `cancel` / `pending` | 该面板接受哪些退出键、是真退出还是取消 |
| `resume` | `action` | `restore` / `reference` | 复用同一 kind 的 `/resume` 与 `/reference` 的 Enter 语义 |
| `choice` | `keymap` | `confirm` / `questions` / `submit` / `prompt-input` / `snooze` | 卡片接受的交互形态 |
| `choice` | `validationMessage` | 文本 | 答案未通过校验的原因（原先被塞进提示槽） |
| `mcp` | `editing` | 布尔 | 行内编辑态优先于视图语义 |
| `agents` | `unsavedEnablement` | 布尔 | 详情页是否存在未保存的启停草稿 |

### W2 文案变化说明（逐条核对基线快照后确认）

1. `/help`：`Esc 关闭帮助` → `Esc 关闭`。info 面板统一由 `dismissal` 派生，不再为单一命令保留专属后缀。
2. MCP 诊断面：`Enter/Esc close` → `Enter/Esc 关闭`。属 `command-surface-ui-language` 要求的合规修复（内置文案必须中文）。
3. 工具授权卡片：`鼠标悬停/点击 · ↑/↓ move · enter confirm · esc cancel` → 中文同义文案。同上，属合规修复。
4. 其余 41 处 fixture 手写提示均为「看起来合理但与 handler 实际文案不符」的占位值（例如 `按任意键关闭` vs 真实的 `上下文占用详情 · 按任意键关闭`）；迁移后统一落到 handler 原文。这同时说明旧基线只护住了排版，未护住提示文案。

## 4. 选中标识迁移（W3）

- [x] 4.1 在 `src/types/command/selection.ts` 引入 `SurfaceEntityId` 约定与 `resolveSelectionIndex` / `selectionIdAt` / `resolveSelectionId`；模块头部注释说明「领域 id 用于分组/动态集合，稳定下标用于简单列表」的适用边界。
  - 偏差说明：约定放在 `selection.ts` 而不是 `view.ts`。`view.ts` 表达「现在看到哪里」的视图态，选中标识属于领域状态；两者混放会让 handler 误以为选中标识也可由视图端口读写。
  - 解析函数放在 `src/types/` 下是为了让 command 与 render 共用同一回落口径（`src/types/agent.ts` 已有运行时导出的先例），避免两层各写一份 `findIndex` + 边界值。
- [x] 4.2 迁移 `memory`：行焦点改用行 id。
  - `rows` 的 id 本来就是领域身份（`entry:memory-1`、`action:add-user`、`toggle:enabled`、`option:cancel`），因此 `selectedIndex` 与 `deleteIndex` 合并为单个 `selectedId`：两者索引的都是 `rows`，只是不同 mode 的行集合，id 在各自集合内唯一。
  - `deleteReturnIndex`（父列表原下标）改为 `deleteReturnId`，存放**删除后要落到的邻居行 id**（优先下一条，末尾取上一条）。删除目标行本身会被移除，不能把它的 id 当作删除后的焦点。
  - 偏差说明：`formIndex` 保持下标。catalog 表单字段是固定列表（名称/描述/首个 item），符合规范允许的下标场景；`surface.catalogForm.selectedIndex` 同理。
  - 顺带清理：handler 内的 `clampIndex`、`DELETE_ROW_COUNT`、`DELETE_CANCEL_INDEX`、`CATALOG_DETAIL_HEADER_ROWS` 随迁移消失，改由 `rowIdOf` / `resolveRowId` 统一归一化。
  - 教训（已修）：`test/commands/memory-command-handler.test.js` 的 `focusRow` 原本是 `while (surface.selectedIndex !== target)`；字段改名后左侧变 `undefined`，条件恒真导致**死循环**。已改为「相等即返回 + 循环上限 = 行数」，以后改这类字段不会再挂住测试进程。
- [x] 4.3 迁移 `mcp`（server 身份 + surface 选中标识统一）。
  - **前提发现**：`mcp` 的行 id 原本是位置式的（`server:${index}` / `entry:${index}` / `inventory:${index}`），
    直接改字段名只会把同一份脆弱性换个说法。因此先给草稿补真实身份：`McpServerEditDraft.id`（按草稿内位置分配，唯一且可预期，**不写入配置文件**——保存路径只显式映射 name/transport 等字段）。
  - `overviewIndex` / `serverIndex` / `deleteIndex` 改为 `overviewId` / `serverId` / `deleteServerId`；`currentServer` 由 id 查找而不是按下标取数组元素。
  - 删除 server 后的焦点改为「删除前算出的邻居行 id」，不再依赖被删项的原下标。
  - 重名校验从「跳过当前下标」改为「跳过当前 id」。
  - surface 的 `selectedIndex` 改为 `selectedId`，由一个 `selectRowId()` 按 view 投影：总览与 entryDetail 已是领域标识，其余视图把现有下标换算成行 id。这样渲染契约只有一种选中表示，后续逐个视图迁移不必再改 render。
  - **仍保留下标**：`fieldIndex`（server 视图是固定菜单）、`discardIndex`（固定 2 行确认）、`inventoryIndex`（打开时固定的只读快照）——都属稳定简单列表。
  - **待后续**：`entriesIndex` 是真正动态的行集合（可增/删条目），但它的行 id 仍是 `entry:<index>`；要迁移需先给 `McpSecretEntryDraft` 加 id。`args` 是字符串数组，其身份本质就是位置。
- [x] 4.4 迁移 `agents`：动态行层级改用行 id，固定菜单保留下标。
  - 行 id 本就是语义式的（`agent:<来源>:<名>`、`create:<scope>`、`enablement:*`、`builtin:*`），`selectedIndex` → `selectedId`。
  - **分层策略**：list / detail / tools / skills 的行集合随数据变化，用 `selectedId`；form 的字段列表与 confirm 的两项动作是固定菜单，继续以 `fieldIndex` / `confirm.selectedIndex` 为准，由 `selectedRowId()` 在投影 surface 时换算成行 id。这样表单提交逻辑完全没动，而渲染契约只有一种选中表示。
  - 原先 7 处「把 `fieldIndex` 镜像进 `selectedIndex`」的赋值随之删除——同一事实只留一个来源。
  - 删除/创建/移除 override 的二次确认仍是 `confirm.selectedIndex`（默认落在取消），此处刻意不改：它是 2 行固定菜单，且「默认安全选项」是业务要求。
- [x] 4.5 迁移 `hooks`：**复核后改为「保持下标」**。
  - 复核结论：不存在缺陷。`draft.events` 恒为固定 11 项 `LIFECYCLE_HOOK_EVENTS`，`detailIndex` 是固定 6 行菜单，`entries` 只会在末尾追加或在焦点行删除（`deleteEntry` 用 `data.entryIndex` 直接 splice），`readDraft()` 只在 `start()` 调用一次且没有刷新入口，因此下标不会失效。
  - 该组代价是给 58 个手写 fixture 加 entry id，收益为零，故不迁移；原先记录的「焦点漂移缺陷」判断有误，已作废。
  - 复核结论：三层焦点都不满足「必须改用领域 id」的前提，`hooks` 应从 D3 的「必改」档移到「保留 index」档。
    - `eventIndex`：`draft.events` 恒为 `LIFECYCLE_HOOK_EVENTS` 的 11 项全集（解析时就按固定顺序铺满），顺序与长度在会话内不变，下标即身份；
      渲染层用它投影 events 列表，`selectedEvent` 只是同一事实的名字投影。
    - `detailIndex`：固定 6 行菜单（命令/超时/启用/测试/保存/返回），不随数据变化，属规范允许的下标场景。
    - `entryIndex`：一次会话内 `entries` 只有两处变更——`addEntry` 在末尾 push 并把焦点设到新条目，`deleteEntry` 只删除**当前聚焦**的那一条
      并把焦点钳制到同一位置（即「移到下一条」）。`readDraft()` 只在 `start()` 调用一次，且没有刷新键，草稿顺序不会在会话中被重建。
      因此不存在「焦点指向别处」的可能，用位置表达身份是准确的。
  - 顺带排除了一个此前记录的假缺陷：并不存在「删除前序 hook 后焦点漂移」——删除路径的守卫保证被删的永远是聚焦条目。
  - 因此不为 `LifecycleHookDraftEntry` 增加 `id`：那需要改 58 处测试 fixture 与配置解析入口，却换不到任何行为改善。
- [x] 4.6 迁移 `tasks`：`selectedIndex` 改为任务 id。
  - 领域身份取 `BackgroundTaskView.reference.taskId`（同一 session 的快照内唯一）；
  - 导航改为「解析当前下标 → 加减 → 取新下标对应的 taskId」，删除与刷新后都不再依赖位置延续；
  - 测试里「焦点标记不移动内容列」的用例原先只传被忽略的下标，等于空转，已改为真正按 taskId 切换。
- [x] 4.7 迁移 `resume` / `copy` / `diff` / `file_picker`：选中项改用会话 id / 消息 id / 文件 path / 文件 path。
  - `ResumeCommandSurface` 新增 `action`（`restore` / `reference`）以区分 `/resume` 与 `/reference`；
  - `SessionBrowserData` 的 `selectedIndex` 改为 `selectedId`，`/resume` 与 `/reference` 共用同一控制器；
  - `FilePickerContext.state.index` 改为 `selectedId`，鼠标命中 `handlePointerEntry(id)` 按绝对路径定位。
- [x] 4.8 同步更新 `FooterMouseTarget` 中 `command_resume_session` / `command_copy_message` / `command_diff_file` 的 `index` 字段。
  - 一并把 `file_picker_entry` 的 `index` 改为 `id`：它在过滤后的列表里定位，同样存在「刷新后指向别处」的问题；
  - `footer-pointer-controller` 的命中身份键按 target 形态取 `id` 或 `index`。
- [x] 4.9 迁移 `test/commands/memory-command-handler.test.js` 的 `focusRow` / `rowIds` 辅助函数到新模型，作为其余测试的迁移范式。
  - `focusRow` 改为「相等即返回 + 循环上限 = 行数」；新增 `focusedRow(session)` 直接取当前焦点行，断言从 `rows[selectedIndex].id` 变成 `surface.selectedId`。
- [x] 4.10 迁移 `test/commands/agents-command-handler.test.js` 与 `test/render/agents-surface.test.js` 的焦点断言。
  - `activateRow` 辅助函数同样改为按行 id 走位并加循环上限；二次确认的焦点断言改为 `confirm:cancel` / `confirm:execute`。
  - `test/commands/config-command-handler.test.js` 未改动：`/config` 不在本次迁移范围内，仍用下标表达焦点。
- [x] 4.11 验证：条目增删、过滤、刷新后焦点继续指向同一实体；`npm test` 与基线快照通过。
  - 双栏四类：删除选中会话后焦点交给同一位置的下一个候选、集合重排后标识仍指向同一实体、实体消失时回落到首个候选。
  - `tasks`：删除前序任务后仍选中原任务、集合重排后仍选中原任务。
  - `memory`：行 id 解析后删除目标行，焦点落到 `deleteReturnId`（预先算好的邻居行）。
  - `mcp`：删除 server 后焦点落到删除前算出的邻居行 id，不再依赖被删项的原下标。
  - `npm test` 2848 pass / 0 fail，基线快照通过。

### W3 复盘：改字段名会挂住测试进程

三次都是同一个原因——测试里的「走到某行」循环直接读被改名的字段，改名后左值变 `undefined`，条件恒真：

| 文件 | 原写法 |
| --- | --- |
| `test/commands/memory-command-handler.test.js` | `while (surface.selectedIndex !== target)` |
| `test/app/agents-global-toggle.test.js` | `while (active.surface.selectedIndex !== target)` |
| `test/render/agents-surface.test.js` | `findIndex(...)` 后传给已改名的字段 |

已全部改为「按行 id 走位 + 循环上限 = 行数」。后续迁移任何焦点字段时，先 `grep "while (.*selected"` 再改。

## 5. memory 条目模型（W4a）

- [x] 5.1 定义 `SurfaceItem`、`SurfaceStatus`、`SurfaceAction`，每个字段补中文行内注释说明领域含义与不变式；同时补出 `SurfaceFact`、`SurfaceToggle`、`SurfaceContent`、`SurfaceFocusEntry`。
  - 位置偏差：新建 `src/types/command/item.ts` 而非放进 `view.ts`。`view.ts` 的职责写明是「现在看到哪里」（焦点、偏移、视口），而条目与动作是领域事实，混进去会让该文件同时承载两类语义。
- [x] 5.2 重写 `src/commands/memory-command-handler.ts` 的 8 个 `rowsFor*` 为 7 个 `contentFor*` 构造，删除 `label / value / detail` 三列语义。
  - 形态偏差：没有拆成 `createMemoryItems` + `createMemoryActions` 两个函数。7 个层级的条目与动作是逐层配对的，拆成两个函数要在 6 处重复同一套 section 分支；改为每层一个 `contentFor*` 返回完整 `SurfaceContent`，分支只有一份。
  - 关键发现：`catalog-detail` 的真实行序是「字段 → 开关 → 条目 → 动作」，`deleteConfirm` 是「事实 → 选项」，条目与动作并不各自成块，`items + actions` 两段模型不成立。
  - 模型两阶段收敛：W4a 先试了 `facts / toggle / items / actions` 四段固定顺序（memory 的 7 个层级恰好都落在这个顺序上），W4b 发现 MCP server 视图的开关夹在 `名称` 与 `transport` 之间，四段固定顺序必然重排；最终改为**有序条目数组** `SurfaceContent.entries`——仍是 `fact / toggle / item / action` 四类语义条目，顺序由 command 层给出（层级结构属于领域语义），列位置、列宽与行原语由渲染层决定。
- [x] 5.3 改造 `createMemorySurface`，输出 `content` + `selectedId`，删除 `rows` 与旧的 `selectedIndex`。
- [x] 5.4 重写 `src/render/footer/memory-surface.ts`，从 `content.entries` 自行决定单列列表布局（事实走键值行、开关与条目共用状态圆点、动作走动作行），视觉输出不变。
  - 顺序只有一份来源：渲染层直接遍历 `content.entries`，handler 用 `surfaceFocusIds(content)` 走位，两边不会再各自维护展开顺序。
- [x] 5.5 把 `MemoryCommandRow` / `MemoryCommandRowKind` 类型从 `src/types/command/management-surface.ts` 删除，并在 `src/types/command/index.ts` 中移除对应聚合导出。
- [x] 5.6 迁移 `test/commands/memory-command-handler.test.js` 的断言到内容模型；启停断言从行 `dot: 'on'|'off'` 改为领域状态 `status: 'enabled'|'disabled'`，并改为按 id 取条目（`entryById`）而不是按下标取行。
- [x] 5.7 验证视觉输出逐字节一致：用真实 `MemoryCommandHandler` 驱动 10 个状态 × `48/80/120` 三档宽度共 30 个指纹，重构前后完全相同。
  - 说明：手写 fixture 又一次与真实 handler 不符（给条目加了 `value`、把开关排在描述字段之前），所以基线不能用它验证；fixture 已同步改写为与真实输出一致，memory 那 7 条的指纹随之更新，属于 fixture 纠错而非渲染变化。
  - 交互式 TUI 手写走查待用户执行。

## 6. mcp 条目模型（W4b）

- [x] 6.1 重写 `src/commands/mcp/state.ts` 的 7 个 `get*Rows` 为 8 个 `create*Content`，保留 `createDraftFingerprint` / `isDirty` / `validateDraft` / `markSaved` / `createServerSummary` / `currentEntryDefinition` 等与界面无关的纯函数。
  - 关键发现：`getInventoryRows` 给选中行打了 `tone: 'success'`，但渲染层对非动作行完全不读 `tone`——是死数据，而且是在用颜色表达选中态。改造后清单行只是 `item`，选中态由 `selectedId` + `active` 表达。
  - 关键发现：`getConfirmRows` 把「← 当前选择」写进 `detail`，等于把选中态编码进内容。该提示改由渲染层按 `active` 生成，输出不变。
- [x] 6.2 改造 `src/commands/mcp-command-handler.ts` 的视图状态与事件分派：`fieldIndex` → `fieldId`、`discardIndex` → `discardId`，分派全部改为按条目 id。
  - 收益：`transport` 在 stdio/http 之间切换会换掉整段字段（command/args/cwd/env ↔ url/headers），按下标会把焦点甩到无关字段上，按 id 则留在 `transport`。
  - 保留 `entriesIndex` / `inventoryIndex`：args/env 的顺序即身份（argv 语义），位置就是领域标识；inventory 是打开时的只读快照，集合内位置稳定。给它们套一层 id 只会多一次解析，不增加任何保证。
- [x] 6.3 重写 `src/render/footer/mcp-surface.ts`，从 `content.entries` 渲染 8 个 view，保持密钥掩码、开关圆点与「未保存」角标语义。
  - 内联编辑改为 surface 级状态（`editingId` / `editText` / `editMasked`），行上不再携带 `input` / `masked`；掩码与块光标由渲染层决定。
  - 顺带统一：启停文案 `已启用/已停用` 抽到 `config-panel-rows.statusText`，`/memory` 与 `/mcp` 共用，不再各写一份。
- [x] 6.4 删除 `McpCommandRow` / `McpCommandRowTone` 类型与聚合导出；同时移除 `McpCommandSurface.facts`——它没有任何渲染消费方，是死投影。
- [x] 6.5 迁移 `test/render/mcp-surface.test.js` 与 `test/commands/slash-command.test.js` 中 `/mcp` 相关断言；新增「server 视图条目顺序」断言，锁住开关位于名称与 transport 之间这一领域语义。
- [x] 6.6 验证视觉输出逐字节一致：用真实 `McpCommandHandler` 驱动 9 个视图 × 三档宽度共 27 个指纹，重构前后完全相同。
  - 排查记录：首次比对只有 `inventory` 3 个指纹不同。原因是旧清单行把描述放在 `value`（右列）为空、`detail`（缩进备注行）有值的位置，而我把它放到了右列。据此给 `SurfaceItem` 补了 `note` 字段，与 `SurfaceFact` 的「右列 + 次级说明行」保持同一套语义。
  - fixture 的 7 条 mcp 全部是虚构的（id 方案与真实 handler 不一致，例如 `field:command`、`entries:1`、`error:issue:0`），已按真实输出重写；快照只变动这 7 条 × 3 宽度，其余 44 条不变。
  - 交互式 TUI 手写走查待用户执行。

## 7. agents 条目模型（W4c）

- [x] 7.1 重写 `src/commands/agents-command-handler.ts` 的 `getRows` 为 `createContent` + 8 个 `create*Content`，把 18 个专用字段收敛到 `title / detail / status / badges`。
  - 内容协议的第三次扩充（都是真实需求驱动，不是预留）：条目补 `badges`（来源/能力模板/启停三维，渲染层本地化文案）与 `selected`（多选行判据）；事实补 `readonly` 与 `tone`；可聚焦项补 `group`（分区标识，标题文案仍在渲染层）；`SurfaceStatus` 扩成「启停轴 + 定义状态轴」，各 surface 只用自己的取值。
  - 关键发现：`kind: 'agent' | 'field' | 'action' | 'tool' | 'confirm'` 里，`agent` 与诊断行在列表里渲染成完全相同的形状（左名称 + 右「状态标记 + 状态名 + 附加标记」），诊断行只是没有附加标记；旧代码却为它们写了两条分支。合并成 `item` 后只剩一条。
  - 关键发现：`createListSummary` 一边读行上的 `model/effort/toolCount/skillSummary/mcp/description`，一边又用「来源 + 名称」回查快照项。摘要改为直接从快照项 + 内置定义/草稿推导，行只保留展示所需的最小字段。
- [x] 7.2 保持分层焦点与四分区语义：`form` 的 `fieldIndex` 与 `confirm.selectedIndex` 是固定菜单，继续按下标取，投影 surface 时换算成条目 id；动态层级沿用 `selectedId`。
- [x] 7.3 重写 `src/render/footer/agents-surface.ts`，从 `content.entries` 自行决定宽屏分栏（`contentWidth >= 87`）与窄屏堆叠，断点、分区标题、裁剪预算与真实光标投影全部保持原样。
  - 分区标题由 `group` 驱动，`identity/policy/capability/actions` 到中文的映射留在渲染层。
- [x] 7.4 删除 `AgentsCommandRow` 与 `AgentsCommandTone` 类型及聚合导出。
- [x] 7.5 迁移三个测试文件：`agents-command-handler.test.js`、`test/render/agents-surface.test.js`、`test/app/agents-global-toggle.test.js`；各自补 `rowIds/rowOf/detailOf/groupOf` 等取值辅助函数，断言改为按 id 取条目而非按下标取行。
- [x] 7.6 验证视觉输出逐字节一致：用真实 `AgentsCommandHandler` 驱动 14 个状态（4 个 Tab 列表、内置/自定义详情、策略表单、编辑/新建表单、工具与 Skills 多选、instructions 编辑、两种确认）× 三档宽度共 42 个指纹，重构前后完全相同。
  - 排查记录：首次比对 10/14 不同，三处原因都已修正——① 字段行与多选行自带外框，被 `renderLine` 二次包裹导致双层竖线；② 列表模式的「按 Enter 执行」兜底泄漏到详情/表单；③ 能力标记取了 `draft.capability` 而不是内置定义的 capability（`worker` 显示成「只读」）。
  - fixture 的 3 条 agents（list/detail/tools）同样是虚构结构，已按真实输出重写；快照只变动这 3 条 × 3 宽度，其余 48 条不变。
  - 交互式 TUI 手写走查待用户执行。

## 8. /hooks 长命令改为折行

- [x] 8.1 删除 `HooksCommandData.commandScroll` 与 `HooksCommandSurface.commandScroll`，移除 `hooks-command-handler.ts` 中的 19 处 `commandScroll: 0` 重置。
  - 复核结论：本项在 W1（滚动迁到视图层）时已随横向偏移一起删除，HEAD 里有 19 处、当前 `src/` 里 0 处。本轮只清掉了 fixture 里残留的 `commandScroll: 4` 死字段（删除后基线指纹不变，证明它从未参与渲染）。
- [x] 8.2 改写 `src/render/footer/hooks-surface.ts` 的命令值渲染为按可用宽度折行展示；同理已在 W1 落地为 `renderCommandDetailRows` + `wrapTextToWidth`，首行显示「命令 … N 行」骨架，其后缩进展示折行正文。
- [x] 8.3 确认编辑态 `Left` / `Right` / `Home` / `End` 仍只移动编辑光标，非编辑态不再改变可见窗口。
  - 编辑态：已有测试覆盖 `MOVE_HOME` / `MOVE_RIGHT` / `MOVE_END` / `DELETE_FORWARD` 的光标与文本语义。
  - 非编辑态：新增断言「entry detail 收到 ←/→/Home/End 后整个 surface 深度相等」，用「没有任何字段变化」表达「不再存在横向窗口」，也防止将来重新引入偏移字段。
- [x] 8.4 更新 `test/render/hooks-surface.test.js` 与 `test/commands/slash-command.test.js` 中相关断言；`hooks-surface.test.js` 已有「折行而非横向滚动」「折行后每行仍与边框对齐」两条。
  - 顺手修掉一处 W1 的遗漏：提示行仍在宣传已被删除的键位 `←/→ 查看命令`。已改为 `↑/↓ 移动 · Enter 编辑 · Esc 返回`，并补 `doesNotMatch` 断言防止回潮。
- [x] 8.5 记录预期可见输出变化，并更新基线快照。
  - 变化一（设计方案已声明）：`/hooks` entry detail 的长 command 由单行截断变为多行折行，首行右侧显示「N 行」。
  - 变化二（本轮修 bug）：同一视图首行的提示不再出现 `←/→ 查看命令`。该键位在 W1 就已失效，提示保留属于错误宣传，修正后基线仅 `hooks-entry-detail` 一条指纹变化。

## 9. 单列列表导航收编（可选）

- [x] 9.1 提供「在内容集合上按方向移动 + 钳制」的纯函数。
  - 位置偏差：没有新建 `src/commands/surface-navigator.ts`，而是放进 `src/types/command/selection.ts`——它已经持有 id 约定与 `resolveSelectionId / selectionIdAt`，新函数就是这两个的 `SurfaceContent` 版本，分开放会让同一套解析规则分散在两处。
  - 新增 `resolveFocusId(content, selectedId)` 与 `moveFocusId(content, selectedId, delta)`，不引入回调参数或泛型钩子。
- [x] 9.2 按 9.4 的量化结论**收窄范围**：不替换 `model / mode / effort / select / skills / usage` 的移动样板，只收编 W4 自己引入的重复。
  - 量化：`MOVE_UP || … MOVE_DOWN` 分支共 27 处，但 `config/handler.ts` 占 8 处（9.3 明确排除）、`mcp` 6 处（8 个视图各自语义）、`hooks` 3 处（三段层级）；9.2 列的 6 个文件合计仅约 6 处，且各自的状态形状互不相同（数组下标 vs `SurfaceContent`），硬套一个函数就得加回调或泛型——正是 9.1 禁止的形态。
  - 真正值得收的重复：`mcp/state.ts` 里 `resolveRowId` 与 `currentRowId` **语义完全等价**（都是「归一化到存在项，失效落首项」），`agents` 又重写了一遍，`memory` 第三遍。三处全部改为调用 `selection.ts` 的共享实现。
- [x] 9.3 边界说明写在 `selection.ts` 新函数上方：它们只处理 `SurfaceContent` 上的一维焦点，不覆盖 `/config` 的 Tab 与层级导航、`/tasks` 的三态、`/memory` 的 section 层级。
- [x] 9.4 量化结论：**方向键分支净减少 0 处**（收编的是重复函数而非分支），但删掉约 35 行等价实现。按 9.4 的门槛放弃 9.2 的原始范围，只保留无争议的部分；`/config`、`/tasks`、`/memory` 层级导航均未改动。

## 10. 收口与验证

- [x] 10.1 确认 `MemoryCommandRow`、`McpCommandRow`、`AgentsCommandRow` 已全部删除，`src/` 与 `test/` 中无残留引用；`McpCommandRowTone`、`AgentsCommandTone` 一并删除。
- [x] 10.2 更新 `docs/tui-architecture.md`：`memory`/`mcp`/`agents` 三行改为条目模型描述，补充内容协议的说明段；「重要函数」表补 `item.ts`、`selection.ts`、`view-command-port.ts`、`surface-view-store.ts`、`surface-metrics.ts`、`surface-hints.ts`。
- [x] 10.3 确认 delta 与最终实现一致，无遗留矛盾表述。
  - 11 个 capability、共 24 条 requirement（`surface-viewport-delegation` 7 条、`command-surface-view-model` 6 条、`command-host-runtime` 2 条、`command-surface-ui-language` 2 条，其余各 1 条）。
  - 抽查结论：`hooks-command` 的「横向查看」以 REMOVED 形式记录并带 `Reason` / `Migration`，与实现一致（横向偏移已删、改为折行）；`surface-viewport-delegation` 的「单行横向查看改为折行展示」与实现一致（含「SHALL NOT 把方向键解释为横向查看」的场景）。
  - 收敛到主 `openspec/specs/` 的动作属于 archive 阶段，本次不提前落地。
- [x] 10.4 运行 `npm run typecheck`、`npm test`、`find bin src test scripts -name '*.js' -exec node --check {} \;` 全部通过（2849 pass / 0 fail / 35 skipped）。
- [ ] 10.5 手工走查 21 个命令：打开、上下移动、翻页、滚动、切换焦点 pane、Esc 关闭；确认无视觉回归。
- [x] 10.6 `grep -rn "from '../render\|from '../../render" src/commands/` 为空，可作为「新增视图布局不改 handler」的可验证前提。
