## 1. 协议与共享推导

- [x] 1.1 `src/types/command/status-surface.ts`：`UsageCommandSurface` 增加可选 `modelOffset`，`view` 注释明确为「活动栏」（`view` 字段本身保持不变，共用 handler 不改）
- [x] 1.2 `src/types/render.ts`：`FooterMouseTarget` 增加 `command_usage_day`
- [x] 1.3 新增 `src/render/footer/usage-surface/page-windows.ts`：`USAGE_PAGE_CHROME_ROWS`、`usagePageBodyHeight`、`usageDaySummaryLines`、`usagePageModelColumnWidth`、`resolveUsagePageWindows`
- [x] 1.4 `src/render/footer/usage-surface/renderer.ts`（原 `usage-surface.ts`，与 `page-windows.ts` 一起收进目录，对齐 `resume-surface/`）：导出 `projectUsageDayTable`、`projectUsageModelTable`、`sumUsageEntries`、`formatUsageDayLabel`（面板渲染与提示逻辑保持不变）
- [x] 1.5 `src/render/footer/surface-metrics.ts`：`surfacePageMetrics` 增加页面口径分支，按 `surface.view` 取栏

## 2. 页面渲染器

- [x] 2.1 新增 `src/render-fullscreen/surfaces/usage-page.ts`：外壳行号、全局汇总、双栏栏头（含可见区间）、左栏表头 + 日期行（`▌` 焦点行）、右栏摘要 + 表头 + 模型行、底部规则与键位
- [x] 2.2 活动栏取自 `surface.view`；窄终端只画活动栏并收起 `Tab 切栏` 提示，键位按宽度逐级降级
- [x] 2.3 偏移按 `resolveUsagePageWindows` 钳制后切片；表格行按栏宽截断，超长身份标签不越界
- [x] 2.4 指针：可见日期行发布 `command_usage_day`（footer 相对行 + 左栏列区间）；模型栏发布 `secondary` 滚轮区域，窄屏列表态不发布
- [x] 2.5 `src/render-fullscreen/surfaces/index.ts`：`isPageSurface` / `renderPageSurface` / `pageSurfaceBodyHeight` 纳入 `usage`

## 3. fullscreen 交互实现

- [x] 3.1 新增 `src/commands/fullscreen/usage-command-handler.ts`：双栏状态机（`view` + 两栏窗口 + 预取的当日模型），打开即预取最新一天
- [x] 3.2 键位：`Tab`/`Shift+Tab` 换栏，`Enter` 下钻，`Esc`/`Backspace` 返回，`q` 关闭，日期栏 `Esc` 关闭
- [x] 3.3 导航按活动栏分流：日期栏移动选中项并保持可见、模型栏滚动窗口；日期变化重置模型窗口并刷新聚合
- [x] 3.4 `handlePointer`（点日期行）与 `handleWheel`（模型栏滚轮，命中即换栏）
- [x] 3.5 新增 `src/commands/fullscreen/index.ts`：`createFullscreenCommandHandlers` 按命令名替换，其余命令原样保留
- [x] 3.6 `src/app/main.ts`：`fullscreenBackend` 为真时装配 fullscreen handler 集合；inline 与 `--once` 路径不变

## 4. 测试

- [x] 4.1 新增 `test/commands/fullscreen-usage-command-handler.test.js`：用真实视图端口 + 页面口径覆盖打开预取、换栏与下钻不重复查询、模型栏翻页与首尾、日期变化重置窗口、点日期行、滚轮换栏、`q` 关闭 / `Backspace` 返回 / `EXIT` 忽略、空账本、handler 集合只替换 usage
- [x] 4.2 新增 `test/render-fullscreen/usage-page.test.js`：外壳行号、双栏与窄屏单栏、区间标记、偏移钳制、极小终端降级、指针区域、超长身份标签行宽、主体高度自洽、两栏上界与末屏到底、整帧占满
- [x] 4.3 既有 fixture、golden 快照、inline 面板与共用 handler 的测试**零改动**（证明 inline 输出逐字节不变）

## 5. 文档与清理

- [x] 5.1 `docs/tui-architecture.md`：整屏页面段落补 `/usage`（双栏、活动栏、预取、预算来源、handler 选择），渲染后端分层表补 `src/commands/fullscreen/`，更新 usage 相关模块表
- [x] 5.2 删除原型 `usage-fullscreen-demo.js`、`scripts/demos/usage.js`、`test/demo/usage.test.js`
- [x] 5.3 `npm run typecheck`
- [x] 5.4 `npm test`
- [x] 5.5 `find bin src test scripts -name '*.js' -exec node --check {} \;`
- [x] 5.6 `openspec validate --all --strict` 与 `git diff --check`
- [ ] 5.7 真实终端手工走查：fullscreen 下 `/usage` 的双栏并排、`Tab`/`Enter`/`Esc` 换栏与下钻、`PgUp/PgDn`/`Home/End`、点日期行、滚轮模型栏、宽窄与矮终端；切回 inline 验证面板与共用 handler 行为不变
