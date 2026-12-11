## 1. 页面渲染器

- [x] 1.1 新增 `src/render-fullscreen/pages/tasks-page.ts`：标题（右对齐任务总数）、规则、副标题（`快照 · r 手动刷新` + 右对齐运行中数量）、空行、栏头、主体、下规则、状态行与键位行
- [x] 1.2 导出 `tasksPageBodyHeight(surface, rows)`：列表层 `rows - 9`、详情层与停止确认层 `rows - 7`，与 `pageSurfaceBodyHeight()` 同源
- [x] 1.3 列表分栏直接复用 `resolvePageMasterColumns()`（正文 ≥ 87 列、左 28–42），不新增页面自有宽度常量；列表为空时不显示栏头、不分栏
- [x] 1.4 左栏行：本地化状态 + 压成单行的命令摘要 + 快照耗时，焦点行用 `renderFocusableCell` 的共享焦点语言，非焦点行不留空位差
- [x] 1.5 右栏摘要：焦点任务完整命令按栏宽折行（上限 3 行）、状态与耗时（终态追加退出码或停止原因）、空行、`日志预览` 与尾部日志；`logUnavailable` / 空日志给出各自说明
- [x] 1.6 窄屏单栏铺满，不堆叠预览；栏头给出 `当前 / 总数`，窗口溢出时改为 `起始–结束 / 总数`
- [x] 1.7 详情层单栏：`状态 · 耗时` 一行、`命令` 标签 + 折行正文（上限 `min(6, max(1, floor(capacity / 3)))`，超出追加剩余行数）、`日志` 标签 + 保留尾部的路径、空行、日志标题行 + 日志窗口吃满余量
- [x] 1.8 日志窗口小于日志行数时保留尾部，标题行右端标 `末 N / M 行`；预算为 0 时标 `共 M 行（当前高度放不下）` 且不画正文；`logTruncated` 在标题行补说明
- [x] 1.9 停止确认层复用详情主体，末尾追加空行与 `停止任务？` + 单行命令摘要；不画按钮条、不引入左右选择
- [x] 1.10 状态行只显示 `error`；`logUnavailable` 留在日志窗口区首行，同一份原因不出现在两处
- [x] 1.11 极小终端退化为 `Resize terminal · Esc`，帧长仍等于终端行数；不发布点击与滚轮区域

## 2. 共用措辞与投影

- [x] 2.1 `tasks-surface.ts` 导出 `taskIdOf`（领域身份投影）与 `formatElapsed`（耗时口径），页面不再各自实现
- [x] 2.2 状态文案留在页面：inline 的 `formatTaskState()` 刻意保留 `[running]` / `[exited 0]` 原始状态名以便与 `status.json` 对齐，页面要的是 `运行中` / `已完成` / `已停止`，不共用一份
- [x] 2.3 确认 `render/footer → render-fullscreen` 的依赖方向未被反向

## 3. 键位提示

- [x] 3.1 `tasksHint(surface, width)` 按可用列数逐级降级：完整 → 去掉说明 → 只留主操作
- [x] 3.2 inline 卡片不传宽度，三层输出仍是完整提示

## 4. 页面注册

- [x] 4.1 `isPageSurface` 增加 `tasks`
- [x] 4.2 `pageSurfaceBodyHeight` 增加 `tasksPageBodyHeight` 分支
- [x] 4.3 `renderPageSurface` 增加 `tasks` 分派
- [x] 4.4 确认 `surfaceScrollMetrics` 不需要 `tasks` 分支：本轮无滚动，兜底返回零上界即正确结论

## 5. 测试与文档

- [x] 5.1 新增 `test/render-fullscreen/tasks-page.test.js`：分派与预算同源、外壳与两处计数、宽屏分栏与右栏摘要、焦点随 `selectedId` 移动、窄屏单栏、可见区间、详情摘要与日志窗口、尾部保留与 `末 N / M 行`、长命令让位、停止确认、状态行优先级、提示降级、矮屏与极小终端、各尺寸不越安全宽度
- [x] 5.2 更新 `docs/tui-architecture.md`：页面清单加 `/tasks`（十三）、新增 `/tasks` 段落、`tasks-page.ts` 与 `tasks-surface.ts` 模块行
- [x] 5.3 `npm run typecheck`、`npm test`、`node --check`、`openspec validate --all --strict` 全绿，`surface-golden` 零 diff

## 6. 手工验证

- [ ] 6.1 `npm start` 后 `/tasks` 在 120 / 100 / 80 / 44 列下的分栏与单栏形态、空态、可见区间
- [ ] 6.2 ↑↓ / Enter / `r` / `s` / Esc 的页面反馈与 inline 一致，详情层日志窗口与 `末 N / M 行` 标注正确
- [ ] 6.3 停止确认层与取消返回、终态任务不显示可停止状态、`error` 只出现在状态行

## 7. 复核修正

外部复核提出 3 条 P1 与 4 条 P2，核实后接受 4 条、驳回 3 条。

- [x] 7.1 接受：`projectDetailBody` 的 7 个水位变量里有三处是「标题 + 一行正文」的不同写法（`+2` / `+1` / `-1`）。抽 `allocLogWindow(available, usedRows)` 返回 `{logBudget, showPath, showSeparator, showTitle}`，调用方只拿结果。`projectDetailBody` 因此少 7 个中间量
- [x] 7.2 接受：`renderHeads` 已解析出 `selected` 再传给 `positionLabel`，后者又 `clampIndex` 一次。`resolveSelectionIndex()` 已保证落在 `[0, count)`，去掉冗余钳制并删除 `clampIndex` 导入
- [x] 7.3 接受：`PagePreviewRow.token` 的白名单是多余的中间类型——`tokenText()` 的签名本来就是 `keyof FooterTheme['colors']`。改成直接引用该类型，页面按自己的语义取色，共享层不再为单个页面改白名单
- [x] 7.4 接受：右栏摘要内联的 `wrapWordsToWidth(sanitizeTerminalText(command), width - PAGE_PREVIEW_INDENT)` 与 `projectCommandRows()` 完全同参，右栏改为调用同一函数
- [x] 7.5 驳回：把 `countRunning` 抽到 `tasks-surface.ts` 让 handler 一起用。`src/commands/` 当前**零依赖** `src/render/`（`grep "from '../render"` 为空），为一个 filter 打破这层边界不划算；落 `src/tools/background-bash/` 又让 footer 卡片首次依赖 tools。两处 filter 已各有注释声明「与 handler 标题口径一致，改口径要同步」
- [x] 7.6 驳回：`renderTaskCell` 改用 `splitRowColumns()` 算列宽。实测 `splitRowColumns(42, false, 52, '1m 12s')` 给出 `labelWidth=36`，与手算的 `rowWidth - elapsed` 同值，命令预算仍需自己从 `labelWidth` 扣 `prefix + STATE + GAP` 三项；而 `SPLIT_COLUMN_GAP = 2` 会把手上的 1 列间隔变成 2 列，输出多显示 1 个字符，全部断言与 golden 都要跟着改
- [x] 7.7 驳回：抽 `taskPreviewRows(task, {commandRows, logRows})` 让右栏与详情共用。复核称「三段一模一样」不成立——`taskSummary()` 本就是同一个函数（右栏与详情摘要行都调它），`logLines.slice(-N)` 是一行表达式；真正重复的只有命令折行，已由 7.4 覆盖。两处的产物形状还不同（右栏返回 `PagePreviewRow[]` 语义行，详情返回已着色的 `string[]` 并要参与预算分配）
