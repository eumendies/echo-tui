## Why

`/usage` 现在只有一种呈现：footer 里的 boxed 卡片，一次只能显示一份列表。看「哪一天用量高、那一天是谁在烧」必须在日期列表和模型明细之间来回切换，切换时还会丢掉另一侧的上下文；100×26 的终端里卡片主体只有十几行，切换一次就要重新定位。

fullscreen 后端已经具备整屏页面（`/resume`、确认页、`@` 文件选择器）与指针/滚轮区域的基础设施。把用量数据放进整屏页面后，日期列表与当日模型明细可以同屏并排：移动选中日期时右栏立即跟随，不需要「进入 / 返回」的往返。

但双栏同屏**不是纯布局改动**：两栏要各有窗口、方向键要按活动栏归属、当日模型必须随日期预取。把这些塞进共用 `/usage` handler 会让所有后端都背上双栏状态机，inline 面板却只画一栏。因此本变更把操作逻辑拆开：共用 handler 与 inline 呈现保持原样，整屏下的交互实现在 `src/commands/fullscreen/`，由组合根按渲染模式选择。

## What Changes

- 新增 **fullscreen `/usage` 整屏页面**：标题、全局汇总行、双栏栏头（左 `按日总览`、右 `<MM/DD> · 模型明细`）、左右各自表头与数据行的双栏主体、底部规则与键位提示；窄终端退化为只显示活动栏。
- 新增 **`src/commands/fullscreen/`**：`FullscreenUsageCommandHandler` 承载双栏交互——日期栏与模型栏各持窗口，`Tab`/`Shift+Tab` 换栏，`Enter` 下钻，`Esc`/`Backspace` 返回，`Esc`/`q` 在日期栏关闭；打开时预取最新一天的模型聚合，日期变化时刷新并重置模型窗口。
- **组合根选择 handler 集合**：`main.ts` 在 `fullscreenBackend` 为真时用 `createFullscreenCommandHandlers()` 按命令名替换默认实现，其余命令原样保留；handler 自身不读取渲染后端。`--once` 与 inline 装配路径完全不受影响。
- **共用 handler 保持不变**：`UsageCommandHandler` 仍是「日期视图 / 当日模型视图」两张卡片，Enter 时读取当日聚合、Esc 返回；inline 的可见输出与交互逐字节不变。
- **surface 只增一个字段**：`UsageCommandSurface` 增加可选 `modelOffset`（双栏页面的模型窗口起点，单栏面板继续用 `offset`）；`view` 保留并明确为「活动栏」，面板据此选卡片、页面据此决定焦点与窄屏可见栏，不引入第二份视图状态。
- **预算与投影同源**：新增 `src/render/footer/usage-surface/page-windows.ts` 推导页面主体高度、两栏窗口与当日摘要行数，`surfacePageMetrics` 的页面分支按 `surface.view` 选栏；`usage-surface/renderer.ts` 导出 `projectUsageDayTable`/`projectUsageModelTable`/`sumUsageEntries`/`formatUsageDayLabel`，页面与面板共用同一份列降级。
- **页面指针**：日期行按 footer 相对行发布 `command_usage_day` 点击目标，模型栏发布 `secondary` 滚轮区域并直接驱动模型窗口。
- **保持不变**：usage 账本格式、provider 上报、`/usage` 的精确匹配与 `allowDuringAssistantTurn`、帮助与 slash 建议（命令名与描述不变）、其余 command surface 的呈现。

## Capabilities

### New Capabilities

- `fullscreen-usage-page`: `/usage` 整屏页面的完整契约——外壳行号与双栏布局、两栏窗口与滚动上界同源、活动栏与键位语义、当日模型预取、页面指针与滚轮、极小终端降级、handler 集合的装配边界，以及 inline 面板不受影响。

### Modified Capabilities

- `fullscreen-page-surfaces`: 页面预算要求覆盖双栏（同屏多列表时每栏上界必须来自同一份主体高度推导），页面外壳不渲染页眉的场景列表加入 `/usage`。

## Impact

- 新增：`src/commands/fullscreen/{index,usage-command-handler}.ts`、`src/render-fullscreen/surfaces/usage-page.ts`、`src/render/footer/usage-surface/page-windows.ts`、`test/commands/fullscreen-usage-command-handler.test.js`、`test/render-fullscreen/usage-page.test.js`。
- 修改：`src/app/main.ts`（按后端选 handler 集合）、`src/render-fullscreen/surfaces/index.ts`（页面分派）、`src/render/footer/surface-metrics.ts`（页面口径）、`src/render/footer/usage-surface/renderer.ts`（导出共享投影）、`src/types/command/status-surface.ts`（`modelOffset`）、`src/types/render.ts`（`command_usage_day`）。
- 不改：`src/commands/usage-command-handler.ts`、inline 渲染输出、`RESUME_PAGE_CHROME_ROWS`、`CommandViewPort` 协议、`/resume` 与其他页面。
- 清理：删除原型 `usage-fullscreen-demo.js`、`scripts/demos/usage.js` 与 `test/demo/usage.test.js`。
