## Context

`/tasks` 是既有 command：`TasksCommandHandler` 持有 `mode`（`list` | `detail` | `confirmStop`）、`selectedId`（领域身份是 `taskId`）、日志尾部快照（`logLines` 最多 12 行、`logTruncated`）、`logUnavailable` 与 `error`；按键是 ↑↓ 移动、Enter 进入详情、`r` 刷新、`s` 停止（仅运行中）、Esc 逐级返回。**每次按键都会重新 `host.background.list()` 取快照**，surface 里没有 `selectedIndex`，选中项只能由 `resolveSelectionIndex(tasks, taskIdOf, selectedId)` 反推。

inline 与 fullscreen 今天共用 `renderCommandSurface` → `renderTasksSurface`：圆角卡片、宽度封顶 110 列、`TASKS_LIST_MAX_VISIBLE = 8`、`TASKS_COMMAND_MAX_LINES = 8`；详情层把 12 行日志整段铺在卡片正文里，页面高度不足时由 `constrainLayoutTail()` 从**尾部**裁掉。

fullscreen 已有整屏页面机制（`isPageSurface` / `pageSurfaceBodyHeight` / `renderPageSurface`），`/agents`、`/mcp`、`/memory`、`/skills`、`/hooks` 完成同类迁移，建立了「呈现迁移可以不改 handler」的先例。

## Goals / Non-Goals

**Goals:**

- fullscreen 的 `/tasks` 以整屏页面呈现：列表可对齐阅读，宽终端能同时看到焦点任务的摘要与日志预览，详情层的日志窗口吃满页面余量。
- 零 surface 增量、零 handler 改动：页面只读现有字段。
- inline 输出逐字节不变（`surface-golden` 零 diff）。

**Non-Goals:**

- 不引入 `PgUp/PgDn` 与 `Home/End`：详情层没有滚动，日志窗口不足时保留尾部并标注区间。要滚动需要 handler 调 `host.view.scrollContent*`、`surfaceScrollMetrics` 加 `tasks` 分支，且 `TASKS_LOG_MAX_LINES = 12` 不放大就没有可滚的内容——那是下一轮的事。
- 不做 `confirmStop` 的动作条：不加 `confirmFocus` 字段，不加 `←/→`，仍是 `Enter` 确认、`Esc` 取消。
- 不接入鼠标点击与滚轮：`TasksCommandHandler` 没有 `handlePointer` / `handleWheel`。
- 不把 `TASKS_LOG_MAX_LINES` 放大：那是 handler 的领域裁剪策略，改它会让 inline 卡片的可见尾部一起变。
- 不改 inline 卡片的 5 列表头欠填问题：修它要动 `surface-golden`。

## Decisions

### 1. 纯呈现迁移，不新增 fullscreen handler

`/tasks` 在整屏下没有语义变化：三层仍是三层，按键仍是同一组，列表窗口只由页面高度决定。因此不引入 `src/commands/fullscreen/tasks-command-handler.ts`，也不在组合根替换 handler——与 `/agents`、`/mcp`、`/memory`、`/skills`、`/hooks` 一致。

因为不引入滚动，`surfaceScrollMetrics` **不需要**加 `tasks` 分支：现有 `return {domain, maxScroll: 0, windowSize: 1}` 的兜底就是本轮想要的结论。

### 2. 列表分栏复用 `resolvePageMasterColumns()`

`/hooks` 需要自带左栏几何，是因为 24 列的 `assistant_turn_cancelled` 加计数要 35 列，而主从双栏的 28–42 会把事件名截成省略号。任务行没有这种下限：左栏是 `状态 · 命令摘要 · 耗时`，状态本地化后固定 3 列，耗时 5–6 列，剩下的都归命令，28 列即可读。

几何对齐后两处同宽：inline 卡片在 87 列正文下左栏 `min(40, max(26, floor(84 * 0.38))) = 31`，页面 `min(42, max(28, floor(84 * 0.38))) = 31`。差异只在上下限（26–40 vs 28–42），断点一致，因此直接复用共享推导，不新增常量。

分栏条件：`resolvePageMasterColumns(contentWidth) !== undefined`（正文 ≥ 87 列，即终端 ≥ 93 列）。列表为空时不显示栏头，也不分栏。

### 3. 窄屏不堆叠摘要列

`/hooks` 的 entries 在窄屏把摘要压到列表下方，因为条目行只有 `#N ● 启用 5000ms  <截断的命令>`，离开摘要读不到完整命令。`/tasks` 的列表行本身已带状态、命令与耗时，堆叠 3–5 行预览会把列表从 8 行挤到 3 行，代价大于收益。窄屏因此让列表铺满宽度，日志进详情看。

### 4. 详情层是「摘要 + 日志窗口」，窗口不足保留尾部

主体行序（`rows` 为终端行数，`capacity = rows - 7`）：

| 行 | 内容 |
|---|---|
| 4 | `运行中 · 1m18s`：状态、耗时，终态追加退出码或停止原因 |
| 5 | `命令` 标签行 |
| 6 … | 命令正文，按正文宽度折行，上限 6 行，超出追加 `… 还有 N 行` |
| … | `日志` 标签行 + 路径（保留尾部，前缀用省略号） |
| … | 空行 |
| … | `日志尾部`（`logTruncated` 时补 ` · 已截断`）+ 右侧 `末 N / M 行` |
| 余下 | 日志窗口 |

固定行数是 `5 + 命令正文行数`，日志窗口 = `capacity - 固定行数`。窗口小于 `logLines.length` 时**保留最后 N 行**：本轮没有滚动键，被裁掉的头部比尾部更不重要；同时把区间落在日志标题行右侧，避免「静默截断」。`logUnavailable` 时日志窗口区首行给 warning 说明，`logLines` 为空时给 `(日志为空)`。

日志路径是辅助信息，因此预算不足时**先放弃它**：当命令块之后只剩不到「标题 + 一行正文」之外的两行时，`日志` 标签与路径整块让位给日志窗口；`14` 行终端因此仍能看到最后一条日志，而不是把两行花在路径上却一行日志都不显示。同理，日志区前的分隔空行只在确实有正文可画时出现。

这比 inline 的处境好但仍不是「能读完整」：24 行终端、单行命令下窗口 11 行、`logLines` 12 行，头部 1 行读不到；命令折行 3 行时窗口 9 行、头部 3 行读不到。要读完整只能靠下一轮把日志预算放大并接上滚动，`末 N / M 行` 是那时滚动的入口提示。

### 5. 命令正文上限按预算收缩，矮屏先让日志

命令上限取 `min(6, max(1, floor(capacity / 3)))`：`rows = 24` 时 6 行，`rows = 18` 时 3 行，`rows = 14` 时 2 行。固定行数随之变化，日志窗口始终拿到剩余的全部行——日志是详情页唯一需要「长度」的区域，命令在摘要行里已有一份折叠版本，让它无限折行会把日志挤成 0 行。

`rows = 14`、命令占满上限时固定行 7 行、`capacity` 7 行，日志窗口落在 0：此时日志标题行右侧显示 `共 M 行（当前高度放不下）`，不画日志正文。这与 `/hooks` entryDetail 的 0 预算处理同一口径。

### 6. 停止确认层复用详情主体

`confirmStop` 的主体与 `detail` 只差末尾两行：空行 + `停止任务？`（命令压成单行跟随，超出裁剪）。日志窗口因此少 2 行。不画按钮条：`Enter` 确认、`Esc` 取消已经是 handler 的全部语义，画一个只能靠 Enter 触发的「焦点」会误导用户以为 `←/→` 可用。

### 7. 状态行只承载 `error`，日志不可读留在日志区

inline 把 `error` 与 `logUnavailable` 都塞在正文末尾，靠顺序区分。页面上两者是不同信息：`error` 是「上一步操作失败」（停止未生效、任务已不在快照里），属于页面级状态；`logUnavailable` 是「这块区域读不出来」，属于日志窗口。因此状态行只显示 `error`，`logUnavailable` 占日志窗口区首行，同一份原因不会出现两次。

标题右侧给本帧的 `N 个任务`（空态给 `0 个任务`），副标题左侧给 `快照 · r 手动刷新`，右侧给 `运行中 N`（无运行中任务时留空）。标题**不读 `surface.title`**：它已经拼了 `(8)`，页面再给计数会重复。

### 8. 键位提示按宽度降级

`surfaceHint(surface, {width})` 的 `tasks` 分支改为接收可用列数，从「全量 → 去掉说明 → 只留主操作」逐级取第一条放得下的；inline 卡片不传宽度，仍拿到完整文案（与 `/skills`、`/hooks` 同一处理）。

### 9. 导出 `taskIdOf` 与 `formatElapsed`，状态文案页面自带

- `taskIdOf` 是领域身份投影，页面求选中下标必须要，导出即可（不属于「测试便利」参数）。
- `formatElapsed` 是纯数字格式化，页面右栏与详情摘要都要 `1m 18s` 这一份口径，导出避免两处漂移。
- 状态文案**不导出** `formatTaskState`：inline 刻意保留 `[running]` / `[exited 0]` 这类原始状态名以便与 `status.json` 对齐，页面要的是 `运行中` / `已完成` / `已停止`。两套措辞服务两种读者，强行共用会让 inline 丢掉可追溯性。

## Risks / Trade-offs

- **窗口不足的头部读不到**：12 行日志在 24 行终端上刚好溢出 1 行。可接受（尾部才是日志的重点），但必须在标题行标注，否则用户会以为看到了全部。若下一轮把 `TASKS_LOG_MAX_LINES` 放大而不补滚动，这个标注就会掩盖几十行未读内容——放大预算与接滚动必须同轮做。
- **每次按键重取快照**：宽屏右栏的日志预览也来自同一份 `readTaskLog()`（`openList` 已经读了），页面不吃额外 IO；但 `↑↓` 每次都读一次文件这件事没有变化，本轮不优化。
- **列表层右栏挤占命令摘要**：87 列正文时左栏 31 列、命令 19 列，比单栏少一半。这是宽屏的既有取舍（inline 同样分栏且更窄），窄屏自动回到单栏铺满。
- **`selectedIndex` 是 fixture 死数据**：`test/fixtures/command-surfaces.js` 的三个 `tasks-*` 带 `selectedIndex`，但类型里只有 `selectedId`，inline 实际恒选第 0 项。页面沿用 `selectedId` 推导即可，不动 fixture 以免改动 `surface-golden`。
- **`PagePreviewRow.token` 直接引用 `keyof FooterTheme['colors']`**：`pages/page.ts` 的预览行原本用四个语气值的白名单，`/tasks` 的右栏摘要要把「日志不可读取」标成警告。白名单是多余的中间类型——`clipPreviewRows()` 调用的 `tokenText()` 签名本来就是 `keyof FooterTheme['colors']`，因此改成直接引用，共享层不必为任一页面的新语气改类型。
