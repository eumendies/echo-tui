## Context

`/agents` 是既有 command：`AgentsCommandHandler` 维护 `list / detail / form / tools / skills / instructions / confirm` 七个层级与四个来源范围，`createAgentsSurface()` 把这些状态投影成 `AgentsCommandSurface`（`tabs`、`stats`、`summary`、`content.entries`、`notice`/`error`/`feedback`、`editText`/`editCursor`/`editField`、`unsavedEnablement`）。inline 与 fullscreen 今天共用 `renderCommandSurface` → `renderAgentsSurface`，输出是带边框、`[标签]` Tab、九行默认正文的 footer 卡片。

fullscreen 已有一套整屏页面机制：`isPageSurface(kind)` 决定 `presentation`，`pageSurfaceBodyHeight()` 给视图端口算预算，`renderPageSurface()` 按 kind 分派到 `src/render-fullscreen/pages/*`，`frame-layout` 在 `windowRows = 0` 的整屏路径里渲染它。`/config`、`/resume`、`/usage`、`/copy`、`/diff`、`/confirm`、`@` 文件选择器都已经迁移。

demo（`agents-fullscreen-demo.js` + `scripts/demos/agents.js` + `agents-layout.js`）给出的是页面形态：标题、来源 Tab strip、规则线、栏头、主从双栏、底部规则与键位行；详情/表单/子页面共用同一外壳。demo 同时携带自己的内存构造器（`activate` 闭包、`pick`/`check` 独立页、Esc 虚化预览页）与鼠标 hits，这部分是样例写法，不是本仓库的状态机。

## Goals / Non-Goals

**Goals:**

- fullscreen 的 `/agents` 以整屏页面呈现，与 demo 的主从布局一致，同时 inline 输出逐字节不变。
- 管理语义零改动：范围切换、分层导航、多选、启停草稿、确认默认取消、字段编辑、错误/反馈文案全部保持。
- 页面与卡片共用行绘制、摘要投影与编辑器视窗，只有外壳与列宽不同。
- 页面预算与视图端口同源，页面不产生滚动上界。

**Non-Goals:**

- 不新增 fullscreen 专属 command handler，不修改 `AgentsCommandSurface` 字段。
- 不实现鼠标：不发布点击/滚轮区域，不新增 `handlePointer` / `handleWheel`。
- 不实现 demo 的 `pick` / `check` 独立页（保留表单内 `←/→` 循环与 Space 多选），不实现 Esc 虚化预览页、底部状态栏行与 Tab 重开。
- 不新增层级副标题字段（demo 的 `项目 · 启用` 由详情分区里的身份字段承载）。
- 不改变 `surfaceHint` 的 `agents` 文案，不改 `AGENTS_TABS`。

## Decisions

### 1. 不新增 fullscreen 专属 command handler

`render/footer/command-surfaces.ts` 的模块注释把边界写死了：「呈现方式是渲染后端的决定，surface 数据与 command handler 都不携带该信息」。`src/commands/fullscreen/` 里已有的三个变体都是因为**交互语义**变了才存在：`/usage` 双栏 + `view` 焦点切换、`/config` 页面级焦点 + 行内编辑、`/effort` 预览与提交分离。`/agents` 的 demo 没有引入新语义——它的 `list / detail / form / pick / check / edit / confirm` 与 handler 的七个层级一一对应，`activate` 闭包对应行 id 分派，`values` 对应 `selected` 多选标记。因此本轮只加渲染器，handler 与 surface 类型保持不变。

反方案是照抄 demo 的状态机写一个 `FullscreenAgentsCommandHandler`：它会获得 handler 的第二份实现，而 inline 与 fullscreen 之后每次改管理逻辑都要改两遍，正是现有分层要避免的。

### 2. 迁移只需在 `pages/index.ts` 注册三处

`isPageSurface` 决定 `surfacePolicy.presentation`，`pageSurfaceBodyHeight` 决定视图端口的内容高度，`renderPageSurface` 决定渲染器。三处同时加上 `agents` 分支即完成迁移，`src/app/ui/fullscreen.ts` 的 `presentation` / `bodyHeight` 会自动跟随，不需要第四处改动。页面渲染器返回 `null` 之外的结果后，`frame-layout` 的 `takeover` 分支自然接管整帧（`windowRows = 0`、不合成浮层、`stampFooterRegions` 照常盖章）。

`agents` 目前没有滚动域（`surfaceScrollMetrics` 返回 `maxScroll: 0`），页面分派不会开启滚动，`agentsPageBodyHeight()` 只是把「主体行数」这一事实从渲染器移到共享推导里，供端口与测试同源使用。

### 3. 页面外壳采用 demo 的行号，主体高度对所有层级相同

行号：`0` 标题、`1` 层级次要行（列表层级为来源 Tab strip，其他层级留空）、`2` 上分隔线、`3` 空行、`4` 栏头（仅列表层级）、`5` 栏头下的空行（仅列表层级）、`6..rows-3` 列表主体 / `5..rows-3` 子层级主体、`rows-2` 下分隔线、`rows-1` 键位提示。列表主体因此是 `rows - 8`、子层级是 `rows - 7`，两个算式由同一组外壳常量推导，渲染器与端口共用。栏头与主体之间必须隔一行：直接贴排会让栏头读起来像第一行数据。

标题直接用 `surface.title`（handler 已经产出 `AGENTS · 项目`、`AGENTS · TOOLS` 这类层级标题），列表层级再在右侧追加范围统计。反方案是照 demo 拼 `Agents / <层级标题>`：那会在英文大写标题前多一层冗余前缀，还会诱导渲染层去解析或重写标题字符串——`interactive-choice-surface` 已经明确禁止这种耦合。

换层级时保留同一外壳（而非像 demo 那样把规则线上提一行），是为了让焦点行的屏幕位置在层级切换时稳定，也让 `bodyHeight` 只有一份。省下的一行对页面无关紧要。

### 4. 来源 Tab strip 用底色块，不用方括号

inline 卡片用 `[概览] 项目 用户 内置`，因为方括号是纯文本里唯一能表达选中态的手段。页面已经有 `activeBackground()`（`/config` 的 Tab strip 与 footer 焦点行同源）与 `accentStrong`，沿用 demo 的整块高亮：当前范围 `selectionBackground` + 高亮文本，其他范围弱化文本。这样与整页其它焦点语言（`▌`、`renderFocusBar`）一致，不再让 Tab 看起来像一行正文。

### 5. 列表层级沿用卡片的宽屏分栏与窄屏堆叠判定

分栏断点与左栏比例抽成 `resolveAgentsListColumns()`，由卡片与页面共用：正文 ≥ 87 列才分栏，左栏取正文宽度的 0.38 并夹在 28–42 列之间。`calculatePageColumns()` 在本页只提供页边距与正文宽度，它的 `split`（82 列）不再决定分栏——否则 90 列终端上页面已分栏、卡片仍堆叠，左栏会被压到 26 列，状态被截成 `● 生效 · 启用…`。窄屏与 inline 卡片一样「列表在上、`当前项` 分区标题 + 摘要在下」，只是预算换成页面主体高度（摘要最多 6 行，其余给列表）。demo 的窄屏只画列表，这里刻意不跟随：80 列是常见宽度，丢掉摘要等于信息退化，而页面高度足够堆叠。

### 6. 详情、表单、子层级只换排版，不换交互

页面版焦点窗口复用 `createSelectedWindowRows()`，在窗口内插入不参与焦点索引的 `group` 分区标题（`SECTION_LABELS`）。`tools` / `skills` 继续用 `●/○` 多选标记，`confirm` 继续把默认取消排在第一行，`notice`/`error`/`feedback` 继续按 warning/danger/success 三语气着色并占用副标题行下方的固定位置。字段顺序、Enter 语义、Esc 层级完全由 handler 决定，页面只投影。

### 7. 行内编辑与 instructions 需要页面级真实光标

页面此前只有 `/config` 需要光标。`createPageLayout()` 支持透传额外字段，页面据此返回 `showCursor: true` 与页面坐标：

- `name`/`description`：复用 `projectSingleLineEditor()` 的值列视窗，光标列 = 页边距 + 标签列宽 + 视窗内偏移。
- `instructions`：复用 `createLogicalLines()` 的逻辑行与窗口，光标行 = 主体首行 + 逻辑行 - 窗口起点。

两处都与 inline 卡片共用同一份投影，避免出现「卡片里光标对、页面里偏一列」。

### 8. 提示行继续由 `surfaceHint` 生成

`src/render/footer/surface-hints.ts` 是 command surface 键位文案的唯一来源（`command-surface-ui-language` 规格也这么要求）。页面末行渲染 `surfaceHint(surface)`，只做安全宽度裁剪与弱化着色，不复制 demo 的 `Tab 切来源 · Enter 详情` 文案。因此页面的键位说明与卡片始终一致，改键位只需改一处。

### 9. 拆 `agents-surface/` 目录，共用行原语

页面需要 `renderListCell` / `renderFieldRow` / `renderToolRow` / `renderSummaryCells` / 状态本地化 / 编辑器视窗，这些今天都是 `agents-surface.ts` 的内部函数。两种选择：复制一份（两套排版必然漂移），或把 `agents-surface.ts` 按职责拆成目录。选后者，目录约定与 `resume-surface/`、`diff-surface/`、`usage-surface/`、`choice-surface/` 一致：

- `renderer.ts`：`renderAgentsSurface` 与卡片外壳（边框、Tab、预算分配、消息行、提示行）。
- `body.ts`：`projectAgentsBody()` —— 列表分栏/堆叠、详情与表单的焦点窗口、分区标题与空范围提示，是两种呈现共用的正文投影。
- `rows.ts`：单行绘制原语（列表单元格、工具多选行、字段行、动作行、分区标题、两栏拼接）。
- `summary.ts`：摘要投影与窗口。
- `status.ts`：状态、来源、能力与启停标记的本地化，以及顶栏范围统计文案。
- `editor.ts`：行内编辑器与 instructions 逻辑行投影，光标列相对正文左边缘。
- `text.ts`：文本清洗、grapheme 切分与「左标签 + 右值」列宽工具。

不新增 barrel：`command-surfaces.ts` 直接指向 `./agents-surface/renderer`。inline 输出由 `surface-golden` 快照（`agents-list` / `agents-detail` / `agents-tools` 三种 fixture × 三种宽度）逐字节守护，拆文件时任何排版变化都会立刻暴露。

### 10. 本轮不接入鼠标

`/config` 页面同样没有点击与滚轮：它的导航完全靠键盘，页面只返回 `createPageLayout(lines)`。`/agents` 采用同一取舍，避免本轮同时引入 `FooterMouseTarget` 新变体、handler 的 `handlePointer` / `handleWheel` 与「滚轮按行还是按页移动选中项」这套尚未定义的语义。demo 的 hits 因此不迁移；后续要做时，`command_agents_row` 与 `command_agents_tab` 是自然的 target 形态，可单独一轮处理。

## Risks / Trade-offs

- **两套排版漂移**：页面与卡片共享行原语后仍需各自做列宽与窗口，共享层要足够薄（只投影单行与视窗），否则页面会被卡片的九行预算逻辑带偏 → 行原语不接收预算参数，预算只在外壳层计算。
- **小终端退化**：页面要求 `PAGE_MIN_ROWS`（14 行）与 `PAGE_MIN_COLUMNS`（30 列），低于此只剩一行尺寸提示；inline 卡片在 13 行以下仍可用 → 这是所有已迁移页面的既有取舍，测试锁住退化行为与 `Esc` 可用。
- **`presentation: 'page'` 的连带影响**：它同时传入 `surfaceScrollMetrics` / `surfacePageMetrics`，`agents` 目前恒返回 0，但若将来给 agents 加滚动，必须同时补页面投影 → 测试断言页面态不产生滚动上界。
- **光标列换算**：页面有 `margin` 与标签列宽两段偏移，错一列光标就会落到文字外 → 用「光标所在行的纯文本切片 + 显示宽度」反查断言，而不是硬编码列号。
- **拆分改变编译路径**：`test/render/agents-surface.test.js` 的 `require` 路径必须同步，否则测试静默失败 → 拆分后先跑单文件测试再跑全量。

## Migration Plan

纯呈现变更，无数据迁移：注册页面分派后 fullscreen 自动切换，inline 分支不受影响。回滚只需从 `isPageSurface` 与 `renderPageSurface` 移除 `agents`，fullscreen 立刻回到现有卡片；目录拆分可独立保留（纯搬移）。
