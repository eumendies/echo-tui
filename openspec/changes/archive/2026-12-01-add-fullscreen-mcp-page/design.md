## Context

`/mcp` 是既有 command：`McpCommandHandler` 维护 `overview / server / entries / entryDetail / inventory / discardConfirm / deleteConfirm / error` 八个视图，`createSurface()` 把状态投影成 `McpCommandSurface`（`view`、`content.entries`、`selectedId`、`dirty`、`editing`/`editingId`/`editText`/`editMasked`、`feedback`/`error`、`emptyLines`）。inline 与 fullscreen 今天共用 `renderCommandSurface` → `renderMcpSurface`，输出是宽 44–84 列、正文最多 8 行、无滚动的圆角卡片。

fullscreen 已有一套整屏页面机制：`isPageSurface(kind)` 决定 `presentation`，`pageSurfaceBodyHeight()` 给视图端口算预算，`renderPageSurface()` 按 kind 分派到 `src/render-fullscreen/pages/*`，`frame-layout` 在 `windowRows = 0` 的整屏路径里渲染它。`/config`、`/agents` 等九个页面已经迁移。

demo（`mcp-fullscreen-demo.js` + `scripts/demos/mcp.js` + `mcp-layout.js`）给出的是页面形态：标题、规则、副标题、栏头、主从双栏、底部规则与键位行，server 表单定宽标签列 + 真实光标，清单右栏只读明细。demo 同时携带自己的内存构造器（`stack`、`save` 模拟、fixtures）与鼠标 hits，这部分是样例写法，不是本仓库的状态机。

## Goals / Non-Goals

**Goals:**

- fullscreen 的 `/mcp` 以整屏页面呈现，总览与清单在宽终端分栏，server 表单返回真实光标。
- 管理语义零改动：视图树、分层导航、Space 启停、`d` 删除/清空、草稿事务、问题列表全部保持。
- 页面与卡片共用单元格原语，只有外壳、列宽与光标策略不同。
- inline 输出逐字节不变，由 `surface-golden` 守护。

**Non-Goals:**

- 不新增 fullscreen 专属 command handler。
- 不新增 `inventoryDetail` 视图、不给清单加滚动域。
- 不实现 demo 的 `closed` 虚化预览页与 `Tab` 重开。
- 不实现鼠标：不发布点击/滚轮区域，不新增 `handlePointer` / `handleWheel`。
- 不改 `surfaceHint` 的 `mcp` 文案，不新增层级副标题字段（副标题由渲染层生成）。
- 不把清单 `detail` 拆成结构化字段（那会改变 inline 输出）。

## Decisions

### 1. 只做呈现迁移，不新增 handler 变体

`src/commands/fullscreen/` 里已有的三个变体都是因为**交互语义**变了才存在。`/mcp` 的 demo 没有引入新语义：`stack` 对应 `view`，`focus` 对应 `selectedId`，`toggle`/`run` 对应 `space`/`submit` 分派，`save` 对应显式保存行。因此本轮只加渲染器，handler 的分支与按键语义保持不变。

### 2. 只给 surface 补两处领域事实

概览右栏需要「选中 server 的运行事实」，而 `content` 只带拼好的 `detail` 字符串（`stdio · 4 tools · …`），`factsByName` 留在 `McpPanelData` 里。两种做法：解析 `detail` 串，或让 handler 直接投影。选后者，并按 `/agents` 的既有形态新增 `McpCommandServerSummary`：运行态（`enabled` + `initialized`）、`transport`、三类计数、只读工具数、capabilities 与诊断。全部是 canonical 取值，文案由渲染层生成；`content` 与 `selectedId` 不变，所以 inline 输出不受影响。

集合子视图的副标题需要区分 `args` 与密钥段，因此 surface 再增 `entriesSection`（`args/env/headers`），它本来就是 `McpPanelData` 的字段。

### 3. 外壳行号与 `/config` 同构，副标题是唯一增量

demo 的行号是标题、规则、副标题、空行、栏头、栏头下空行、主体、状态行、规则、键位行。`/config` / `/agents` 没有副标题行，但它们的主体高度同样是「终端行数 - 固定外壳」。本轮沿用 `/config` 的底部顺序（下规则、状态行、键位行），把 demo 的副标题插到上规则之后：

- 标题 `0`、上规则 `1`、副标题 `2`、空行 `3`；
- 分栏视图（总览 / 清单）栏头 `4`、空行 `5`、主体从 `6` 起，主体高度 `rows - 9`；
- 单栏视图（server / entries / entryDetail / confirm / error）主体从 `4` 起，高度 `rows - 7`；
- 下规则 `rows - 3`、状态行 `rows - 2`、键位行 `rows - 1`。

`mcpPageBodyHeight()`、渲染器与 `pageSurfaceBodyHeight()` 读同一组常量，避免预算与可见行数各算一遍。状态行始终保留（即使为空），与 `/config` 一致，避免「有没有 feedback」改变主体高度。

### 4. 分栏断点复用 `/agents` 的 87 列

`/agents` 用「正文宽度 ≥ 87、左栏比例 0.38、下限 28、上限 42」推导主从双栏，卡片与页面共用同一份推导。`/mcp` 的 inline 卡片从不分栏（宽 44–84），因此没有跨呈现一致性要求；但两个管理页面放在同一终端下应该给出同一个分栏结论，否则 `/agents` 在 94 列终端分栏、`/mcp` 却堆叠，视觉上像 bug。本轮在 `mcp-page.ts` 内用同一组数值，并把「93 列堆叠 / 94 列分栏」写进测试；不抽公共函数，因为两者接受的 surface 类型不同，抽出来只能得到一个带四个参数的通用函数。

### 5. 行内编辑用真实光标，但只落在缓冲末尾

handler 的编辑态只认 `ESCAPE / BACKSPACE / TEXT / SUBMIT`，没有光标移动语义。页面因此把真实光标放在缓冲末尾（掩码时固定四列），不新增 `←→` 处理——那会同时改变 inline 卡片的行为，超出本轮范围。缓冲超宽时按 grapheme 从光标向前保留、丢弃开头并补 `…`，光标列等于可见片段宽度，`projectEditWindow()` 是唯一的裁剪出处。

### 6. 标签列固定、值列贴右

demo 的 server 表单是定宽标签列 + 紧跟标签的值列，动作行则把提示贴到行尾。demo 把这两类都放在 28–39 列的左栏里，差距只有十几列；整屏页面把行宽拉到 90 列以上后，「值停在页面中间」和「动作提示贴最右」会被读成两套排版。inline 卡片本来也是全部贴右（`mcp-surface.ts` 的 fact 走 `splitLikeRow`），因此页面统一为：`fact` 行保留定宽标签列（`clamp(0.36 × 行宽, 9, 22)` + 2 列间隔）以保证标签对齐，值在剩余宽度内贴右；`item`/`action`/`toggle` 行继续走 `splitRowColumns()`。两种行原语的区别只剩「标签列宽度是否固定」，右边线是同一条。行内编辑同样贴右，缓冲从右边线向左增长，光标保持在缓冲末尾。

反方案是「全部左对齐」（动作提示也挪进标签列之后）：整页只有一条对齐轴，但与 inline 卡片、`/agents` 页面的动作行语言不一致，长提示还会挤进值区。

### 7. 把单元格原语提到 `render/footer/cells.ts`

`/mcp` 页面需要 `clampCellText`、`normalizeSingleLineText`、`splitRowColumns`、`renderFocusableCell`、`renderSelectableCell`、`composeColumns`，它们今天分散在 `agents-surface/text.ts` 与 `agents-surface/rows.ts` 的私有函数里。复制一份会让第三个渲染器自带一套截断规则；因此把它们提到 `src/render/footer/cells.ts`，`agents-surface/text.ts` 删除（编辑器专用的 `normalizeEditorText` / `normalizeBlockText` 一并搬走），六个 agents 文件的 import 改指新模块。这只是搬移，`surface-golden` 必须零 diff。

### 8. 本轮不接入鼠标

与 `/config`、`/agents` 同一取舍：页面只返回 `createPageLayout(lines)`，不发布 `clickCandidates` / `wheelCandidates`。`/mcp` 的滚轮语义（滚动列表还是移动选中项）还未定义，先不引入。

### 9. 复核后的三处修正

首版实现有三个与「右栏」相关的缺陷，复核后统一修正：

- **右栏被列表行数截断**：首版按左栏行号取右栏单元格，左栏只有两三行时右栏只剩两三行，计数、能力与诊断整块消失。改为先构建左栏与右栏两个数组，再按 `min(主体高度, max(左行数, 右栏行数))` 合成，右栏因此与主体等高。
- **空集合正文空白**：`createSelectedWindowRows([], …)` 返回空窗口，说明行永远进不了正文。改为在窗口循环之前单独处理空集合，并让空集合的栏头不显示位置标签。
- **诊断随布局消失**：分栏时状态行主动让位给右栏，而右栏一旦被预算裁剪，诊断就同时不在两处。改为右栏回报「首条诊断是否已出现」，只有首条也没进正文时才由状态行补，既避免重复也不丢信息。

同时把三处重复实现下沉：`normalizeFocusEntry`（agent 与 mcp 的焦点项清洗）、`budgetRows`（摘要与两处正文裁剪的行预算）、`resolvePageMasterColumns`（两页共用的分栏断点与比例）、`renderPageTitle`（两页共用的标题 + 右侧后缀）。`selectContent` 一并归到 `state.ts`，`createSurface` 只构建一次内容集合，摘要与选中 id 共用。

## Risks / Trade-offs

- **inline 输出回归**：`cells.ts` 搬移与 `surface` 增量字段都可能意外改变卡片输出 → 先跑 `surface-golden`（三种宽度、全部 fixture），再跑全量。
- **右栏信息与行尾重复**：分栏时若行尾仍显示 `detail`，同一串计数会出现两次 → 分栏时行尾留空，窄屏才显示该串。
- **诊断重复**：诊断同时在概览右栏与状态行出现会占掉两行中的一行 → 分栏时只在右栏显示，单栏时才落到状态行。
- **光标列换算**：页面有页边距、焦点竖条、前缀与标签列四段偏移，错一列光标就会落到文字外 → 测试用「光标所在行的纯文本切片 + 显示宽度」反查，不硬编码列号。
- **状态行恒占一行**：即使没有 feedback/error，`rows - 2` 也留空 → 与 `/config` 一致，换来主体高度只依赖 `view`，不需要「有没有消息」这条隐藏分支。

## Migration Plan

纯呈现变更，无数据迁移：注册页面分派后 fullscreen 自动切换，inline 分支不受影响。回滚只需从 `isPageSurface` 与 `renderPageSurface` 移除 `mcp`，fullscreen 立刻回到现有卡片；`cells.ts` 拆分子与 surface 增量字段可独立保留（前者是纯搬移，后者对 inline 不可见）。
