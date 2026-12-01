## Why

`/tasks` 是唯一还没迁移的管理类命令，它在 fullscreen 后端仍复用 inline 的圆角卡片：宽度封顶 110 列、列表最多 8 行、命令摘要被压到 26–40 列的左栏里只能读到十几个字符；详情层把固定 12 行日志与最多 8 行命令硬塞进卡片正文，24 行终端下日志实际只剩 3–4 行可见，而屏幕下半截全是留白。静止任务列表本身没有分页需求，缺的是整屏高度。

`tasks-fullscreen-demo.js` 已经验证过整屏形态：宽终端列表左侧是任务、右侧是焦点任务摘要与日志预览，详情页把日志窗口铺到页面底部，停止确认在底部给出警示行。

本轮只迁移呈现方式：`TasksCommandSurface` 一个字段都不加，`TasksCommandHandler` 一行不改，不新增按键，inline 卡片继续渲染原样。

## What Changes

- **`tasks` surface 在 fullscreen 走整屏页面**：通过既有 `isPageSurface` / `pageSurfaceBodyHeight` / `renderPageSurface` 三处注册完成迁移，页面占满终端全部行数；列表层主体高度 `rows - 9`（多出栏头与栏头下的空行），详情层与停止确认层为 `rows - 7`。
- **宽终端列表左右分栏**：左栏是任务列表（`状态 · 命令摘要 · 耗时`，焦点行用共享焦点语言标识），右栏是焦点任务摘要——命令按栏宽折行、状态与耗时、日志预览。分栏复用 `resolvePageMasterColumns()`（正文 ≥ 87 列、左栏 28–42 列），因为任务行没有 `/hooks` 那种 24 列长名称的宽度下限，不需要自带几何。窄终端退回单栏并让列表铺满宽度：任务行本身已带状态、命令与耗时，堆叠预览会把列表挤到 3 行，日志仍然进详情看。
- **详情层是「上方摘要 + 下方日志窗口」**：状态与耗时合并成一行（`运行中 · 1m18s`，终态追加退出码或停止原因），随后是 `命令` 标签与按页面宽度折行的命令正文（上限 6 行，超出标剩余行数）、日志路径，剩余全部高度给日志窗口。日志窗口是页面上唯一按行裁剪的区域，窗口不够时**保留尾部**并在日志标题行右侧标注 `末 11 / 12 行`——本轮没有滚动键，被裁掉的头部比尾部更不重要，而 inline 卡片的「日志尾部」语义也不该在页面上变成「日志开头」。
- **可见区间替代「更多」行**：列表窗口溢出时栏头给出 `1–7 / 11`，未溢出时给出 `当前位置 / 总数`；空列表不显示栏头，主体首行直接是中文空态。
- **停止确认层复用详情主体**：底部追加空行与 `停止任务？` 警示行（命令摘要压成单行跟随），不引入按钮条、`←/→` 选择或新的 surface 字段——`Enter` 确认、`Esc` 取消的语义与 inline 一致。
- **状态行只在 `error` 时出现**：停止失败、任务已不在快照中一类的说明移到下分隔线之上；`logUnavailable` 留在日志窗口区首行——两者是不同的信息，同一份原因不会在两处重复。
- **键位提示按宽度降级**：`surfaceHint(surface, {width})` 的 `tasks` 分支接收可用列数，逐级收起次要动作；inline 卡片不传宽度，输出仍是完整提示。
- **不新增按键与指针**：不加 `PgUp/PgDn`、`Home/End`，不发布点击与滚轮区域；`↑↓` / `Enter` / `r` / `s` / `Esc` 的语义与卡片一致。
- **inline 完全不变**：卡片渲染器与 `surface-golden` 指纹都保持原样；`taskIdOf` 与 `formatElapsed` 只是从卡片内部提到模块导出，供页面按同一份领域身份与耗时口径投影。

## Capabilities

### New Capabilities

- `fullscreen-tasks-page`: fullscreen `/tasks` 整屏页面 —— 页面分派与零 surface 增量、标题/副标题/栏头外壳、宽屏列表与焦点摘要分栏、窄屏单栏铺满、可见区间、详情层的摘要与日志窗口（含尾部保留与「末 N / M 行」标注）、停止确认层、状态行优先级、矮屏与极小终端降级，以及「呈现迁移不改变快照与按键语义」的约束。

### Modified Capabilities

- `background-bash-tasks`: 在「本地任务界面与完成通知」需求中明确 fullscreen 以整屏页面呈现同一份 surface，并补充页面呈现的场景。

## Impact

- 新增：`src/render-fullscreen/pages/tasks-page.ts`、`test/render-fullscreen/tasks-page.test.js`、本 change。
- 修改：`src/render-fullscreen/pages/index.ts`（三处注册）、`src/render/footer/tasks-surface.ts`（导出 `taskIdOf`、`formatElapsed`）、`src/render/footer/surface-hints.ts`（`tasks` 分支接收可用列数）、`src/render-fullscreen/pages/page.ts`（预览行语气补 `warning` / `danger`）、`docs/tui-architecture.md`。
- 不修改：`TasksCommandSurface` 与 `management-surface.ts` 的字段、`src/commands/tasks-command-handler.ts`、inline 卡片的可见输出、`surface-golden` 快照。
