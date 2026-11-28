## Context

四块现状决定了这次改动的形状：

1. **页面机制已经就位**。`render-fullscreen/surfaces/index.ts` 的 `isPageSurface` / `renderPageSurface` / `pageSurfaceBodyHeight` 三处分派点、`frame-layout.ts` 的整页分支与 `app-renderer.ts` 的零窗口处理，`/resume`、确认页、`@` 与 `/usage` 都已经在用；`copy` 只是还没接进去。
2. **surface 数据已经够用**。`CopyCommandSurface` 已带 `messages[]`（含 `role` / `text` / `selected`）、`selectedId`、`selectedIds`、`notice` 与 `title`；列表窗口与勾选标记都能从这些字段派生，不需要新增字段，也不需要 handler 感知页面。
3. **预算已经按 surface 推导**。`app/ui/fullscreen.ts` 的 `surfacePolicy` 以 `isPageSurface` 同时决定 `presentation` 与 `bodyHeight`，`view-command-port` 再用 `surfaceScrollMetrics` 钳制滚动上界。加入 `copy` 后控制器与 handler 自动拿到页面口径。
4. **面板路径有回归基线**。`test/render/copy-surface.test.js`、`test/render/surface-golden.test.js`、`test/render/footer-wheel-regions.test.js`、`test/render/command-surface-pointer.test.js` 都断言 inline 面板的逐行输出与区域，页面化必须让这些用例零改动通过。

## Goals / Non-Goals

**Goals**

- fullscreen 下 `/copy` 以整屏页面呈现：标题、汇总行、双栏栏头、列表焦点行、预览标题与元信息、折行原文、规则与键位行，布局对齐 `copy-fullscreen-demo.js`（去掉 demo 的占位首行与 `DEMO` 标记）。
- 页面预算、预览折行投影与滚动上界同源：视图端口钳制的上界等于页面实际可滚行数，滚到底不早停、不越界。
- 键盘补齐分页与首尾跳转，列表与预览各自有可用的快速导航。
- inline 面板输出逐字节不变；surface 协议、`src/app` 装配与 command 装配不用改。

**Non-Goals**

- 不做 demo 里没有真实数据的装饰（`DEMO` 标记、固定「仅演示」底栏）。
- 不解析预览里的 Markdown、不做语法高亮、不做选区：预览是复制源的原文，语义必须与写进剪贴板的文本一致。
- 不新增 fullscreen 专用 `CopyCommandHandler`：本次只加键位，不改变状态机。
- 不改剪贴板写入、消息过滤（仍只含 user/assistant）、`allowDuringAssistantTurn` 与帮助/建议列表。

## Decisions

### D1. 接入既有页面分派，不新增呈现机制

`copy` 加入 `isPageSurface`，`renderPageSurface` 增加 `case 'copy'`，`pageSurfaceBodyHeight` 返回页面预览主体高度。`frame-layout.ts` 因此自动把 `windowRows` 置 0、跳过首行槽位与浮层，`app/ui/fullscreen.ts` 的 `presentation` / `bodyHeight` 自动切到页面口径，无需改动。

**为什么不新增页面合成器**：`composeFullscreenFrame` 只做「窗口切片 + footer 行」，`windowRows = 0` 时窗口天然为空；新增分支只会多一条需要维护的等价路径。

### D2. 复用 `page.ts` 的外壳行号，页面自带汇总行

`/copy` 页与 `/usage` 页同构：标题 → 上规则 → 汇总 → 栏头 → 空行 → 主体 → 下规则 → 键位。因此直接复用 `page.ts` 的行常量，只在页面内定义 `ROW_SUMMARY = 2`（与 `usage-page.ts` 同值、同理由）。

0-based 行号：

| 行 | 内容 | 行 | 内容 |
| --- | --- | --- | --- |
| 0 | 页面标题 `surface.title`（无页眉、无前置空行） | 5 | 列表首行 ｜ 预览标题（角色 · 勾选态） |
| 1 | 上分隔线 | 6 | 列表续行 ｜ 预览元信息（`#序号 · 时间`） |
| 2 | 汇总：`● 已选择 N` + `M 条可复制消息` | 7 | 空行 ｜ 空行 |
| 3 | 栏头：`▌会话消息 n/total` ｜ `原文预览 1–16/40` | 8 | 列表续行 ｜ 预览正文首行 |
| 4 | 空行 | | |

底部：`rowBodyBottom(rows) = rows - 3` 为正文末行（有 notice 时再上移一行），`rowRuleBottom(rows) = rows - 2` 下分隔线，`rowHints(rows) = rows - 1` 键位提示。由此得到两个高度，都由行号直接推导：

- 列表主体高 = `rows - 7`（有 notice 时 `rows - 8`）
- 预览正文高 = `rows - 10`（有 notice 时 `rows - 11`）；它同时是 `pageSurfaceBodyHeight` 的返回值与滚动上界的分母

`COPY_PAGE_PREVIEW_CHROME_ROWS = 10` 与 `RESUME_PAGE_CHROME_ROWS` 数值相同但**各自独立定义**：两者只是恰好同构，理由不同，耦合成一个常量会让任一页面的排版调整变成两页面的隐式联动。

### D3. 把 `copy-surface.ts` 拆成 `copy-surface/{preview,renderer}.ts`

- `preview.ts`：面板与页面共用的「源文本 → 视觉行」折行投影 `projectCopyPreviewRows(text, width)`，面板口径上界 `calculateCopyPreviewMaxScroll`，页面口径 `copyPagePreviewWidth` / `copyPageBodyHeight` / `copyPageHasNotice` / `calculateCopyPagePreviewMaxScroll`。
- `renderer.ts`：现有面板渲染器与面板布局常量（box 宽度、装饰宽度、列表比例），只保留面板需要的东西。

理由与 `resume-surface/{preview,renderer}.ts`、`usage-surface/{renderer,page-windows}` 一致：视图端口、inline 面板与 fullscreen 页面三方共用同一份推导，任何一处改折行口径都不会让另两处落后。`test/render/` 下三处 import 路径同步改到 `copy-surface/renderer`。

**为什么不留在单文件里导出**：`file-picker-surface.ts` 的单文件写法是为增量最小化服务的；而 `/copy` 的面板与页面共用一份折行投影、又各自有独立预算，两种读者（command 视图端口 / 两个渲染后端）会同时依赖这个模块，目录切分更贴近既有的 resume/usage 结构。

### D4. 预览折行投影与滚动上界只算一次

页面右栏宽度取 `calculatePageColumns(columns)` 的 `rightWidth`（分栏）或 `contentWidth`（单栏），页面与视图端口都走 `copyPagePreviewWidth`。折行仍沿用面板口径：`renderStyledLine({width: width + 1, spans: [{text: line || ' '}]})` 后按列宽裁剪，保证「同一段文本在面板与页面里只在换行位置不同，不丢行、不插入换行」。

**为什么预览不复用 Markdown 投影**：`/copy` 的语义是复制原文，预览一旦把 `##` 变成标题、把代码块重排，用户核对的内容就不再等于剪贴板内容。

### D5. 列表窗口复用 `createSelectedWindowRows`

列表按选中项居中开窗，溢出时首/末行换成 `↑ N 更多` / `↓ N 更多`（与面板同口径、已被指针测试覆盖）；`more` 行不发布点击目标、不参与勾选，栏头只显示 `n / total`。demo 用「只靠栏头区间、不画 more 行」的写法，这里保留面板的 more 行：两栏同屏时列表窗口高度与预览不同，缺少 more 行会让「还有多少条」只能从栏头数字推断。

### D6. 勾选标记与焦点语言沿用既有页面词汇

- 当前行：`renderFocusBar(theme)` 竖条；焦点在列表时再叠 `activeBackground(theme, ...)`，非焦点时用 `white` + bold，与 `/resume`、`@` 的选中行一致。
- 勾选：`●/○`，选中或当前行用 `accentStrong`，其余 `muted`；角色沿用面板 token（`accent` / `success`）。
- 预览标题行：`角色 · 已勾选/未勾选`；元信息行：`第 N 条 · M 行`（序号与原文逻辑行数，不引入时间格式化）。

### D7. 键位扩展落在共用 handler，不新增 fullscreen handler

`CopyCommandHandler` 增加 `PAGE_UP` / `PAGE_DOWN` / `MOVE_HOME` / `MOVE_END`：

- 内容焦点：分页走 `scrollContentByPage`，首尾走 `scrollContentToEdge`。
- 列表焦点：按固定步长 `COPY_LIST_PAGE_STEP = 10` 移动选中项，首尾跳到第一条/最后一条（与 `/resume` 的 `RESUME_LIST_PAGE_STEP` 同策略：handler 不读终端尺寸，真实窗口高度由渲染层决定）。

同时给 `moveSelection` 补 `host.view.resetContentScroll(session.surface)`：键盘移动当前项与指针 hover 走同一份「选中项变化重置内容偏移」，符合 `surface-viewport-delegation` 的既有要求。

**为什么不分 backend**：分页不改变状态机，也不需要页面特有数据；走 `/usage` 的 fullscreen handler 路线会让「只有分页不同」变成两套实现，且 inline 面板同样能从这些键位受益。**代价与收益**：inline 面板同样获得四个键位；提示文案仍由 `surfaceHint` 单点生成，本次给 copy 分支增加「溢出补分页、按列宽降级」的候选链（最窄一档保留退出键），面板只传 `pannable` 与实际可用列宽，不自己拼文案。

### D8. notice 放在下规则上方，主体让一行

与 `/resume` 页一致：`surface.notice` 非空时占 `rowRuleBottom(rows) - 1`，列表与预览主体各减一行，视图端口用同一份 `pageSurfaceBodyHeight` 重新钳制。空选择的「请先选择至少一条消息」因此仍留在页面内，不离开页面。

### D9. 指针区域只覆盖可见语义项

- 左栏：每个可见消息行发布一个 `command_copy_message` 点击候选（`rowStart == rowEnd`，列区间为页面左边距到左栏右边界）；`more` 行、空态说明不发布。
- 右栏：预览可见时发布一个 `secondary` 滚轮候选，行区间为 `ROW_PREVIEW_BODY` 到正文末行，列区间为右栏；窄屏且焦点在列表时不发布。
- 坐标仍是 footer 相对行，由 `stampFooterRegions` 盖章；滚轮沿用 handler 语义：滚动一格并把焦点交给预览，SHALL NOT 改变选中项与勾选。

### D10. 极小终端直接退化为尺寸提示

列数 `< 30` 或行数 `< 14` 时整页只显示一行 `Resize terminal · Esc`，`Esc` 仍可关闭。不引入 `file_picker` 式的 15 行下限：`/copy` 页在 14 行时仍有 4 行预览正文与 7 行列表，属于可用布局；再加下限只会让矮终端失去页面。

## Risks / Trade-offs

- [风险] 页面切片与视图端口上界各算一套，滚到底仍缺行 → 两端都走 `copyPageBodyHeight` / `copyPagePreviewWidth` / `projectCopyPreviewRows`；测试用 `surfaceScrollMetrics(presentation: 'page')` 与页面末屏对拍，并断言「上界之下再滚一次输出不变」。
- [风险] 拆分 `copy-surface` 时改了面板输出 → 先搬投影、再改结构，逐步跑 surface golden、面板与指针测试；golden 快照不做更新。
- [风险] 页面右栏宽度与面板宽度不同，同一消息的折行行数变化 → 这是呈现差异的本意；视图端口按 `presentation` 分支各取各的宽度，不共享上界。
- [风险] 列表分页与预览分页语义混淆（同一按键在两种焦点下行为不同）→ 提示行按焦点给出 `↑↓ 滚动` / `↑↓ 选择`，测试覆盖「预览翻页不改变选中项」「列表翻页重置预览偏移」。
- [权衡] 页面不展示 `DEMO` 与固定底栏说明 → 页面只呈现真实状态，避免用户把演示文案当成产品行为。
- [权衡] 窄屏不提供 `PageUp/PageDown` 的可见预览时滚轮区域缺失 → 与 `/resume`、`@` 一致的「只发布可见区域」规则。
- [风险] 键盘移动选中项重置偏移会改变 inline 的既有手感 → 该行为本就在 `surface-viewport-delegation` 中要求，过去只有指针路径实现，属于修正而不是新语义。

## Migration Plan

- 无数据迁移、无配置变更、无新增依赖。
- 顺序：先拆 `copy-surface` 目录并导出共享投影（跑既有面板/golden 测试）→ 补 handler 分页与偏移重置 → 接分派与页面渲染器 → 补页面测试与视图端口对拍 → 更新文档、删除原型。
- 回滚：从 `isPageSurface` 与 `renderPageSurface` 的 `copy` 分支撤销即回到面板渲染；`copy-surface` 目录拆分与 handler 键位可独立保留。
