## Context

### 当前分层

```
src/commands/   (7,548 行)  handler 持有领域状态 + UI 状态 + 行排版 + 键位文案
      ↓  CommandSurface (21 种 kind, 1,446 行类型)
src/render/footer/ (8,236 行)  surface → FooterLayout{lines, cursor, hitRegions}
      ↓
src/render/app-renderer.ts  追加到终端 scrollback + footer 增量重绘
```

依赖方向本应是 `commands → render`（单向），实际是双向：handler 需要 render 的几何函数来钳制滚动。

```
commands/diff-command-handler.ts:2      → render/footer/diff-surface       calculateDiffDetailMaxScroll
commands/copy-command-handler.ts:2      → render/footer/copy-surface       calculateCopyPreviewMaxScroll
commands/resume-command-handler.ts:2    → render/footer/resume-surface     calculateResumePreviewMaxScroll
commands/status-command-handler.ts:2    → render/footer/status-surface     calculateStatusNavigation
commands/usage-command-handler.ts:2     → render/footer/usage-surface      calculateUsageNavigation
commands/tasks-command-handler.ts:2     → render/footer/tasks-surface      TASKS_LOG_MAX_LINES
commands/config/handler.ts:4            → render/footer/system-prompt-surface  projectSystemPromptRead
app/state/file-picker-context.ts:8,9    → render/footer                    calculateCommandSurfaceMaxLines
```

### surface 中的四类异质数据

| 类 | 实例 | 是否随视图形态变化 |
| --- | --- | --- |
| A 领域事实 | `resume.sessions`、`diff.files`、`usage.dailyUsage`、`tasks: BackgroundTaskView[]`、`config` 草稿 | 否 |
| B 选中标识 | `selectedIndex`（391 处 / 51 文件） | 否，但 index 在分组/过滤下会错位 |
| C 视口状态 | `previewScroll`×3、`detailScroll`、`readScroll`、`compactionScroll`、`todoScroll`、`focus` | 是，单位是折行后的视觉行 |
| D 展示文案与排版 | 75 处 `dismissHint`、`*CommandRow` 的 `label/value/detail` 三列、`bodyLines`、`leftLabel/rightLabel` | 是 |

只有 A 是安全的。B 需要换标识但不改变可见行为，C 与 D 是视图改造的阻力来源。

### 「scroll」当前覆盖了三种不同语义

| 语义 | 字段 | 行为 |
| --- | --- | --- |
| 内容偏移 | `previewScroll`×3、`detailScroll`、`readScroll`、`compactionScroll`、`todoScroll` | 内容固定，窗口在内容上滑动；单位是折行后的视觉行 |
| 单行横向偏移 | `commandScroll`（`/hooks`） | 一条超长命令在固定宽度里左右滑，`commandScroll` 最大值为 `commandLength - 1` |
| 分页窗口 | `dailyOffset`、`dayModelsOffset`（`/usage`） | 数据分页，选中项越界时窗口自动平移 |

三者必须分开处理：只有第一种需要"归属 view 层"，第二种应当消灭，第三种保持现状仅更换视口来源。

### 约束

- 终端可见行为、键位、transcript 记录、持久化格式在本次改造中不得改变。
- 遵循 `AGENTS.md`：不引入无收益的抽象缝隙、不为测试增加生产参数、终端行为只依赖 ANSI 与 raw mode。
- 后续的 fullscreen 改造会重写 `src/render/` 的呈现层，因此本次不触碰 transcript 渲染与流式提交机制。

## Goals / Non-Goals

**Goals:**

- 让 `src/commands/` 到 `src/render/` 的依赖单向化：handler 不再 import 任何 render 模块。
- 让 surface 只表达领域事实、领域选中、可用动作与状态反馈，不表达行、列、宽度、偏移。
- 让「新增一种视图布局」（列表 ↔ 卡片、单栏 ↔ 多栏）不需要修改任何 command handler。
- 用可执行的 golden 快照证明改造前后终端输出逐字节一致。

**Non-Goals:**

- 不实现全屏呈现。
- 不修改视觉样式、颜色、边框、图标。
- 不重构 transcript 渲染、流式提交、footer 增量重绘与鼠标 CPR 校准。
- 不统一所有 handler 的导航逻辑。
- 不改造 `ConfigFormRow`、`SystemPromptMenuRow` 的表单控件模型。

## Decisions

### D1. 不新增 `commands_fullscreen` 平行包

**选择**：单一 handler 集合，通过视图模型解耦；不按呈现模式复制 handler。

**理由**：21 个 surface 中，`memory`(1,227 行)、`agents`(1,050)、`config`(1,046)、`mcp`(734) 四个占 `src/commands/` 的 54%，它们承载的是领域状态机（扫描文件、校验草稿、维护层级），与呈现模式无关。复制一份的维护成本是双倍，且两条路径必然漂移。

**备选方案**：`commands_fullscreen/` 独立包。仅在「同一命令在两种呈现下的业务状态机不同」时才成立，当前没有这样的命令。

### D2. 视图模型按四层拆分，只保留 A 层在 command 内

```
CommandSession.data          领域状态机（section / mode / 草稿指纹 / 异步加载态）
CommandSurface.items/actions 领域实体与可用能力（A + B）
SurfaceScrollState           view 层持有的偏移与上界（C）
surfaceHint()                render 层按 kind + 状态生成（D）
```

**理由**：判断标准不是「样式会不会变」，而是「字段是业务语义还是布局决策」。只有业务语义允许留在 command 层。

**验收标准（可执行）**：新增一种视图布局时，`git diff --stat` 中 `src/commands/` 的改动文件数必须为 0。

### D3. 选中标识：按表面复杂度分档迁移

| 档位 | surface | 迁移 | 理由 |
| --- | --- | --- | --- |
| 必改 | `memory`、`agents`、`mcp`、`hooks`、`tasks` | `selectedIndex` → `selectedId` | 存在多 section、动态过滤、分组行。`memory` 的 rows 混 5 种角色，`agents` 的 `section` 注释明写「不参与焦点索引」 |
| 改有收益 | `resume`、`copy`、`diff`、`file_picker` | `selectedIndex` → `selectedId` | 删除会话、刷新文件后 index 会指向错误条目 |
| 保留 index | `select`、`scale`、`skills`、`model`、`mode`、`effort` | 不变 | 候选数组稳定、无分组，改 id 属无收益改动 |

**理由**：`test/commands/memory-command-handler.test.js` 的辅助函数已经是 `focusRow(handler, host, 'entry:memory-1')` + `rowIds(session)`，测试的意图本来就是 id 导航；`entry:` / `action:` / `toggle:` 前缀已经被用于动作分派。

**风险控制**：index 与 id 的映射必须唯一。当前 `memory` 存在 `selectedIndex` + `deleteIndex` + `formIndex` 三个焦点域，迁移时各自独立成 id 字段，不做合并。

### D4. 内容滚动归属 view 层，surface 不再携带偏移

**选择**：`previewScroll` / `detailScroll` / `readScroll` / `compactionScroll` / `todoScroll` 全部从 surface 与 session data 中删除，改由 `app/command/surface-scroll-state.ts` 按 `(commandName, paneId)` 持有；surface 的渲染入参增加 `scroll`。

```
renderCommandSurface(surface, width, {maxLines, theme, scroll})
```

command 层通过受控端口表达意图：

```ts
host.view.scroll(surface, paneId, -1): CommandSurface   // 返回钳制后的 surface
host.view.resetScroll(surface): CommandSurface          // 选中项变化时调用
```

**理由**：

1. 上界钳制当前存在两遍（handler 用 `calculate*` 算一次、renderer 投影时再 `Math.min` 一次），口径必须手工保持一致。
2. 偏移单位是折行后的视觉行，只有 renderer 知道含义；宽度变化后该值失效。
3. 「切换选中项后偏移归零」当前散落 10+ 处手写（`copy:50/85/146`、`diff:56/96/167`、`resume:232`、`hooks` 19 处），漏一处即产生「切到新会话却停在旧预览第 30 行」的缺陷。

**备选方案**：偏移留在 surface 上但只由 view 层写入。缺点是 handler 仍然"看得见"该字段，无法用「handler 代码里不出现 scroll」作为可验证的验收标准。

### D5. pane 用声明式列表取代二值枚举

```ts
// 现在
focus: 'list' | 'preview'      // resume / copy / file_picker
focus: 'list' | 'detail'       // diff

// 之后
panes: readonly PaneId[]       // 该 surface 有哪些可聚焦区域
focusedPane: PaneId            // 当前焦点
```

**理由**：`'list' | 'preview'` 把「只有两栏、且必然是列表加预览」写进了协议。声明式列表让 render 可以自由实现两栏、三栏、上下堆叠或抽屉，而 handler 的 ←→ 分派逻辑不变。

### D6. 条目模型去掉三列布局假设

```ts
type SurfaceItem = {
  id: string;                 // 领域标识，跨刷新稳定
  kind: string;               // 领域角色，如 'memory' | 'catalog' | 'agent' | 'tool'
  title: string;              // 主文本
  summary?: string;           // 次要说明，可折行
  status?: {                  // 结构化状态，渲染层决定用圆点 / 徽标 / 颜色表达
    kind: 'on' | 'off' | 'muted' | 'warning' | 'error';
    label?: string;           // 需要文字时提供，例如 "已启用" / "invalid"
  };
  badges?: readonly string[]; // 结构化短标记，如 permission/effort 摘要
  readonly?: boolean;         // 该项不可编辑，仅展示
};

type SurfaceAction = {
  id: string;                 // 动作标识，Enter 后按此分派
  label: string;
  tone?: 'primary' | 'neutral' | 'danger';
  enabled: boolean;
  disabledReason?: string;    // enabled=false 时的可选说明
  confirm?: boolean;          // 是否需要二次确认
};
```

**理由**：`label / value / detail` 隐含「一行三列、值右对齐」的布局。同一份数据要渲染成卡片时，`value` 无处安放。上表把「是什么」（`title` / `summary` / `status` / `badges`）与「怎么摆」（列表 / 卡片 / 分栏）解耦。

**取舍**：`badges` 是弱结构化，可能出现「徽标语义」无法表达的情况。接受这一点，因为它比 18 个专用字段（`AgentsCommandRow`）的耦合成本低一个数量级。

### D7. 键位提示由 render 按状态生成

`src/render/footer/surface-hints.ts` 提供 `surfaceHint(surface, {keymap}) → string`，按 `kind` + `mode` / `section` / `focusedPane` 分支。

**理由**：提示是键位契约的投影。fullscreen 与 inline 的键位不同（`Esc 关闭` vs `Esc 返回`），键位体系变化时提示必须同步；如果提示散落在 56 处 handler 里，任何键位调整都要改 21 个文件，且必然有遗漏。文案在迁移时必须逐字保留，由 golden 快照保证。

### D8. `/hooks` 长命令横向查看改为折行

**选择**：删除 `commandScroll` 与 19 处重置，改用多行折行显示。

**理由**：终端里横向滑动一串长命令无法一眼看全，且该能力只服务单行展示需求。折行后信息密度更高，同时消灭一类"偏移 + 重置"状态。这是本次唯一一处允许的行为变化（可见输出会不同，但信息量只增不减）。

**对应规范**：删除 `hooks-command` 的「/hooks command 支持长 command 横向查看」requirement。

### D9. W0 先建 golden 护栏，再动生产代码

```
test/render/surface-golden.test.js
  21 个 fixture × 48/80/120 三档宽度
  断言 sha1(lines.join('\n'))
  固定 DEFAULT_TUI_THEME、固定 renderPreferences
```

**理由**：`test/render/` 现有 31 个文件 14,667 行，但都是针对单个 renderer 的局部断言；没有任何东西能回答「我改了 `MemoryCommandRow` 的形状，21 个面板里有没有谁变样了」。而 `test/commands/slash-command.test.js` 3,970 行全是 surface 结构断言，会在 D3/D6 迁移中大面积变化，不能作为不变性证明。

**代价**：fixture 需要覆盖 `config` 的 8 个 view、`mcp` 的 8 个 view、`memory` 的 6 个 section，约 500 行测试代码。这是本次改造中唯一无法省略的投入。

### D10. 渐进迁移，不留兼容层

**选择**：按 W0→W1→W2→W3→W4(memory/mcp/agents 三批)→W6 顺序推进，每批完成后**直接删除旧类型**，不保留双模型。

**理由**：`AGENTS.md` 明确反对无收益的抽象缝隙；双模型并存会让「新代码该用哪个」变成需要判断的问题。每批独立可合入、可回滚，已经足够控制风险。

**前提**：每批必须先让 golden 通过，再合入。

### D11. 导航只收编纯单列列表，不追求统一

**收编**（约 40 处）：`model` / `mode` / `effort` / `select` / `skills` / `usage` 列表 / `mcp` 单列条目 —— 都是「在一维数组上移动 + 钳制」。

**不收编**：`/config`（Tab + 层级 + 表单域）、`/tasks`（list / detail / confirmStop 三态）、`/memory`（section 层级 + 行角色决定 Enter 语义）。

**理由**：这三者的导航语义与各自的领域状态机深度耦合，抽成通用 navigator 会产出带大量回调参数的万能函数，比现在更难读。`AGENTS.md` 要求"避免不付出回报的复杂度"。

## Risks / Trade-offs

**golden 建设成本高，且可能固化不应固化的细节**
→ fixture 只构造稳定的领域数据，不依赖时间、随机数、文件系统；断言对象是渲染行而不是内部结构。若某次重构后 golden 失败但输出确实应当变化（如 D8），显式更新期望并记录原因。

**约 160 处 `surface.` 测试断言需要迁移**
→ 大部分是机械替换（`surface.rows[i].id` → `surface.items.find(...)`）。先迁移 `test/commands/memory-command-handler.test.js` 验证模式，再推广。

**滚动重置语义可能遗漏**
→ 迁移 D4 时为每个 surface 显式列出重置触发点（切换选中项、切换 section、宽度变化、重新打开），并在 golden 之外补一条纯函数测试覆盖 `SurfaceScrollState`。

**`CommandSession.data` 语义收窄后，异步 handler 的 UI 态无处安放**
→ `resume` 的 `previewStatus / previewRecords / previewError` 保留在 data 中，因为它们描述「已取回的领域数据」而非布局。真正需要移出的只有偏移与提示。

**四个超大 handler 在迁移中可能引入回归**
→ 迁移前先删除其中已经无用的分支（例如 D8 移除后 `hooks` 可直接减少约 40 行状态处理），减少同时改动的面。

**`schema` 级约束：8 个 capability 的 spec 需要同步**
→ 在 W6 收口批次统一更新，避免中途 spec 与代码互相矛盾。

## Migration Plan

| 批次 | 内容 | 可独立回滚 |
| --- | --- | --- |
| W0 | 建立 21×3 golden；不触碰生产代码 | 是（纯新增） |
| W1 | 视口与滚动下沉；删除 `command-viewport.ts`；`/hooks` 改折行；统一 `host.view` | 是 |
| W2 | 提示下沉到 `surface-hints.ts`；删除 56 处 `dismissHint` | 是 |
| W3 | `selectedIndex` → `selectedId`（9 个 surface） | 是 |
| W4a | `memory` 行投影 → 条目 + 动作 | 是 |
| W4b | `mcp` 行投影 → 条目 + 动作 | 是 |
| W4c | `agents` 行投影 → 条目 + 动作 | 是 |
| W5 | 单列列表导航收编（可选） | 是 |
| W6 | 删除旧类型、更新 spec 与 `docs/tui-architecture.md` | 否（收口） |

每批的完成定义：

1. `npm run typecheck`、`npm test`、`find bin src test scripts -name '*.js' -exec node --check {} \;` 全部通过。
2. surface golden 逐字节一致（W1 除外，需显式比对差异并确认只包含 `/hooks` 折行）。
3. `grep -r "from '../render\|from '../../render" src/commands/` 在 W1 之后返回空。
4. 手工走查清单：21 个命令各打开一次、上下移动、翻页、滚动、Esc 关闭。

## Open Questions

1. `SurfaceScrollState` 的失效策略：宽度变化时应当「保持偏移」还是「重置到顶部」？当前 renderer 是钳制（保持并收缩到上界）。建议保持现状，fullscreen 再重新评估。
2. W5 是否纳入本次范围。建议在 W4 完成后统计剩余样板量再决定；若不做的收益损失仅限于「未来键位改造要改 15 个文件而不是 1 个」。
