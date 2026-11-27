## Context

四块现状决定了这次改动的形状：

1. **`/usage` 当前是「两个互斥视图」**。`UsageCommandSurface.view` 是 `daily | dayModels`，handler 在 Enter 时调用 `listModelUsage({fromDay, toDay})` 再切到模型视图。这个数据模型只能显示一份列表。
2. **现有页面迁移都不改 operation logic**。`/resume`、确认页、`@` 文件选择器只换了呈现方式，handler 与 surface 一行没动；双栏同屏做不到这一点，因为它要求「两栏各有窗口 + 活动栏决定按键归属 + 当日模型预取」。
3. **页面预算已经是一条独立通道**。`main.ts` 用 `usesPagePresentation(surface)` 同时决定 `surfacePresentation` 与 `surfaceBodyHeight`，`surfacePageMetrics` 再据此返回滚动上界。
4. **两栏高度不同**。右栏要先让出当日摘要行与表头，模型行数比日期行数少，因此「一个 surface 一个窗口大小」的口径不够用。

## Goals / Non-Goals

**Goals**

- 宽终端同屏显示日期与当日模型明细，移动选中日期时右栏立刻跟随，不再有进入/返回的往返。
- 交互差异有明确归属：共用 handler 与 inline 呈现保持原样，整屏交互集中在 `src/commands/fullscreen/`。
- 焦点、窗口与滚动上界三者一致：`PageDown` 到头不早停、不越界。
- 单个 handler 不读取渲染后端；backend 选择只发生在组合根。

**Non-Goals**

- 不做日期区间筛选、模型排序切换、导出或图表切换。
- 不给 `/usage` 增加写入能力，也不改变账本聚合口径。
- 不把双栏同屏搬到 inline 面板。
- 不重构 `CommandViewPort` 的滚动协议（两栏窗口仍是分页语义，不是阅读偏移）。

## Decisions

### D1. 交互差异单独成 handler，由组合根选集合

```ts
// src/commands/fullscreen/index.ts
export function createFullscreenCommandHandlers(handlers: MatchableCommandHandler[]): MatchableCommandHandler[];
```

`main.ts` 在 `fullscreenBackend` 为真时用它替换默认列表里的 `usage`，其余命令（含 `MatchableCommandHandler` 实例身份）原样保留：

```ts
const defaultSlashCommandHandlers = createDefaultSlashCommandHandlers(...);
const slashCommandHandlers = fullscreenBackend
  ? createFullscreenCommandHandlers(defaultSlashCommandHandlers)
  : defaultSlashCommandHandlers;
```

**为什么不是「handler 里判断后端」**：那会让 `src/commands/` 依赖终端的呈现能力，也让 inline 线上多出从未执行的分支。**为什么不是「把双栏状态机塞进共用 handler」**：`/usage` 在 inline 下只画一栏，双栏的第二个窗口、`Tab` 语义与预取全是额外成本，且会让「/resume 迁移不动 handler」这条既有约定出现例外。选择留在组合根后，单个 handler 仍然只表达业务语义，`--once` 与 inline 装配路径无需改动。

命令名（`name = 'usage'`）与描述保持与共用实现一致，因此帮助列表与 slash 建议不变。

### D2. surface 只增 `modelOffset`，`view` 明确为「活动栏」

```ts
type UsageCommandSurface = {
  kind: 'usage';
  title: string;              // 当前呈现的标题（面板卡片 / 页面标题），由 command 层给出
  view: 'daily' | 'dayModels';// 活动栏：面板选卡片，页面决定焦点与窄屏可见栏
  dailyUsage: UsageDailyAggregate[];
  selectedIndex: number;
  offset: number;             // 日期窗口（单栏面板的模型窗口复用它）
  modelUsage: UsageModelAggregate[];
  modelOffset?: number;       // 双栏页面的模型窗口；单栏呈现可缺省
};
```

没有把焦点搬进 `SurfaceViewSnapshot.focusedPane`：usage 的焦点与数据同源（预取、窗口重置都跟着选中日期走），放在 surface 里只有一份真相，页面渲染器也就不必同时读视图态；`modelOffset` 是双栏才需要的增量，因此设为可选，共用 handler 无需提供它。

### D3. 当日模型在日期变化时预取

双栏同屏意味着模型数据在主流程里始终可见，懒加载会让右栏先空一帧再跳动。`FullscreenUsageCommandHandler` 在选中项变化的同一次 session 更新里调用 `listModelUsage({fromDay, toDay})`：

- 打开面板时只查一次最新一天；
- 每次日期变化查一次（一次账本扫读，与既有 `listDailyUsage` 同量级）；
- 换栏、翻页、滚动都不再查询。

不做防抖控制器：用量账本是按月分片的 JSONL，聚合成本远低于 `/resume` 的会话预览（后者要读完整 journal 并折行）。若将来账本显式变大，再按 `/resume` 的 `previewController` 模式引入，不影响协议。

### D4. 两栏窗口由 `usage-surface/page-windows` 单点推导

```ts
// src/render/footer/usage-surface/page-windows.ts
export const USAGE_PAGE_CHROME_ROWS = 7;
export function usagePageBodyHeight(rows): number;          // rows - 7
export function usageDaySummaryLines(day, width): string[]; // 1 或 2 行（窄栏折行）
export function usagePageModelColumnWidth(columns): number;
export function resolveUsagePageWindows({bodyHeight, dayCount, modelCount, selectedDay, width}): {
  dayWindowSize; dayMaxOffset; modelWindowSize; modelMaxOffset; modelSummaryRows;
};
```

页面主体是「表头 + 数据行」（左栏）与「摘要 + 表头 + 数据行」（右栏），因此 `dayWindowSize = body - 1`、`modelWindowSize = body - summaryRows - 1`。`surfacePageMetrics` 的页面分支按 `surface.view` 取对应一侧，`pageSurfaceBodyHeight` 直接返回 `usagePageBodyHeight(rows)`；渲染器用行号推导同一数值并在测试里钉住相等。

**为什么放在 `src/render/footer/`**：消费者是 app 层视图端口与 fullscreen 页面渲染器，且只做行数与列宽计算、不碰终端输出；放进 `render-fullscreen/` 会让 `surface-metrics.ts` 反向依赖后端。

### D5. 面板与页面共用列降级与表投影

`usage-surface/renderer.ts` 导出 `projectUsageDayTable` / `projectUsageModelTable`（返回 `{header, rows}`）、`sumUsageEntries`、`formatUsageDayLabel`，页面不重写「哪些列放得下」的阶梯：

- 日期表：`日期 / 输入 / 输出 / 缓存 / 命中 (+趋势)`；
- 模型表：`模型 / 输入 / 输出 / 缓存 / 命中 / 合计 / 调用 / 占比 (+趋势)`。

页面额外的差异只有外层：焦点竖条 `▌`、焦点行 `selectionBackground`、两栏拼接。日期行在页面里传 `selectedIndex: -1` 关闭表内的 `›` 标记（列宽是固定常量，去掉标记不改变对齐），由本层用竖条表达焦点。

### D6. 键位与语义

| 键 | 日期栏 | 模型栏 |
| --- | --- | --- |
| `↑↓ ←→` | 移动选中日期 | 滚动模型窗口 |
| `PageUp/PageDown` | 按一屏移动选中日期 | 按一屏滚动 |
| `Home/End` | 首/末日期 | 窗口首/末 |
| `Tab`/`Shift+Tab` | 换到模型栏 | 换到日期栏 |
| `Enter` | 下钻到模型栏 | 无 |
| `Esc` | 关闭面板 | 回到日期栏 |
| `Backspace` | 无 | 回到日期栏 |
| `q` | 关闭面板 | 关闭面板 |

日期变化时模型窗口归零、聚合刷新；回到日期栏保留模型窗口的阅读位置（再进模型栏仍停在原处）。

### D7. 指针与滚轮

- 每个可见日期行发布 `command_usage_day`（`id` 是 `localDay`，领域标识而非下标）；点击回到日期栏，直接激活时下钻。失效 id（账本已无该日）不改变选择。
- 模型栏发布 `secondary` 滚轮区域，滚一步一行的同时把活动栏交给模型栏，与 `/resume`、`@` 文件选择器一致；窄屏只显示日期栏时不发布。
- 页面即整屏，沿用 footer 相对行坐标，不需要 `screen` 空间或第二套换算。

### D8. 布局与降级

- 行号沿用 `page.ts` 外壳：标题 0、上规则 1、全局汇总 2、栏头 3、空行 4、主体 `5…rows-3`、下规则 `rows-2`、键位 `rows-1`；主体恰好 `rows - 7`。
- 栏头：活动栏用 `▌` 粗竖条与加粗，右侧给该栏可见区间（`1–18/40` 或 `40 项`）。
- 宽度沿用页面通用分档：安全宽度 ≥82 分双栏，否则只画活动栏；列数 <30 或行数 <14 退化为单行 `Resize terminal · Esc`。
- 表格行先按栏宽截断再补空格（`truncateStyledLine`），超长 provider/model 标识与超大 token 数量级不会顶破安全渲染宽度。

## Risks / Trade-offs

- [风险] 两栏窗口来自不同扣减，若端口与渲染器各算一次必然错行 → D4 单点推导 + 「主体高度与行号一致」「末屏到底」两条测试。
- [风险] 页面分支按 `surface.view` 选栏，若 handler 忘了更新 `view` 会拿到另一栏的上界 → fullscreen handler 的所有窗口操作都从 `surface` 派生，测试覆盖换栏、下钻、返回与滚轮四条路径。
- [权衡] 存在两份 `/usage` handler（`match`/`description`/空状态一致，状态机不同）→ 换取共用 handler 零改动与 inline 输出逐字节不变；`createFullscreenCommandHandlers` 只按命令名替换，新增 fullscreen 变体也只需改这一处。
- [权衡] 每次日期移动多一次账本聚合 → 换取右栏不空帧；成本与既有 Enter-下钻相同。
- [权衡] 模型栏没有「选中行」概念，只有窗口 → 交互更简单，代价是无法用键盘把某个模型设为焦点。

## Migration Plan

- 无数据迁移、无配置变更。inline 与 `--once` 走原装配路径，可作为回归基线（`test/render/surface-golden.snapshot.js` 不变）。
- 顺序：先加 surface 字段与共享推导，再落页面渲染器与分派，最后加 fullscreen handler 与组合根选择。
- 回滚：从 `isPageSurface` 移除 `usage` 即回到面板渲染；从 `createFullscreenCommandHandlers` 移除 `usage` 即回到共用 handler。两处互不依赖。

## Open Questions

- 页面是否需要在右栏顶部给出「当日相对全期占比」的额外图表——本变更不做。
- 是否把 `/status`、`/copy` 等其余列表型 surface 也迁移为页面，以及它们是否同样需要独立 handler——留待后续变更。
