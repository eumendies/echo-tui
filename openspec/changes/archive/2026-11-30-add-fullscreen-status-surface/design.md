## Context

`/status` 目前是一个 `kind: 'status'` 的 command surface：inline 和 fullscreen 都由 `renderCommandSurface` 进入 `renderStatusSurface`，渲染成带边框的居中卡片。`StatusCommandSurface` 已包含概览、压缩摘要、Todo 三页所需的 snapshot、Codex/DeepSeek/OpenCode 账户状态和页面字段，command handler 也已有异步查询、刷新、迟到结果隔离和关闭流程。

`status-fullscreen-demo.js` 展示的是同一份信息的另一种呈现：全宽贴底 footer、transcript 保留、宽屏运行信息与配额并排、窄屏堆叠、宽页签和正文滚动。该 demo 的 transcript、假账户和本地开关状态不是产品数据源；产品必须继续使用现有 surface 数据与 command session。

## Goals / Non-Goals

**Goals:**

- fullscreen `/status` 使用全宽贴底 footer surface，不再使用 choice card。
- 概览页在宽终端并排展示运行信息和适用账户用量，窄终端按阅读顺序堆叠。
- 三个页面共用独立的正文阅读位置和可滚动窗口；概览在 fullscreen 也可滚动。
- surface 渲染与 command 层滚动上界使用同一份投影。
- status 换页统一改为 `Tab` / `Shift+Tab`，不再使用 `←` / `→`。
- 页签可点击，surface 正文可滚轮；transcript 滚轮继续由视口处理。

**Non-Goals:**

- 不新增 `status` surface kind 或数据字段。
- 不改变 Codex、DeepSeek、OpenCode Go 的查询端口、结果结构或迟到结果隔离。
- 不改变 `/status` 的本地只读语义、snapshot 结构、关闭语义或 transcript 写入边界。
- 不把 `/status` 改成整屏 page；transcript 必须继续可见。
- 不重做 inline status card 的视觉布局。

## Decisions

### D1. Status 仍是现有 surface kind，由 fullscreen footer 组合器分派

`StatusCommandSurface` 继续作为唯一数据协议；fullscreen `renderFullscreenFooterSurface` 对 `kind === 'status'` 调用新的 `renderFullscreenStatusSurface`，其他 command surface 继续委托 `renderCommandSurface`。这样不会把 fullscreen 布局写进共享 `renderCommandSurface`，也不会改变 inline 的卡片路径。

status surface 占用完整 footer 预算，不插入「回到底部」首行；它仍发布 footer 区域，因此 transcript 的屏幕视口滚轮区域可以独立存在。status 是 command surface，允许瞬态 notice 覆盖；菜单和 context 卡仍由现有 command surface 门控阻止。

### D2. 独立的 status surface 投影与 renderer

新增 `src/render-fullscreen/footer/status-surface.ts`，提供三类纯投影/渲染能力：

- `projectStatusSurface(surface, {width, maxLines, theme, view})`：计算页签、固定 header/footer、正文完整视觉行、可见窗口、位置提示和 `maxScroll`。
- `renderFullscreenStatusSurface(...)`：把投影结果绘制成全宽、无边框、带主题底色的 footer 行，并返回页签点击候选和正文滚轮候选。
- `calculateStatusSurfaceNavigation(...)`：给 command view port 使用的 `maxScroll` 与一屏行数。

概览投影直接消费现有 `snapshot`、`usage`、`deepseekBalance` 和 `opencodeUsage`。宽屏阈值沿用 demo 的 88 个安全列；宽屏左右两栏，窄屏先运行信息后账户用量。压缩摘要使用现有 Markdown 投影，Todo 使用 `todoState.items` 的原有顺序和状态标识。

**为什么不复用 `renderStatusSurface`**：它按 82 列卡片和卡片边框/分区行排版，正文宽度与可见高度都和全宽 surface 不同；直接复用会让宽屏并排和滚动上界都失真。

### D3. 滚动 metrics 与 surface 投影同源

现有 `surfaceScrollMetrics` 对 status 调用 `calculateStatusNavigation`，后者按旧卡片的 `createDetailProjection` 计算。新 surface 必须避免两套布局：

- fullscreen 的 `SurfacePolicy` 为 status 提供 surface 专用 `scrollMetrics`，其他 surface 仍使用共享 `surfaceScrollMetrics`。
- `ViewCommandPort` 接受可选的 `surfaceScrollMetrics` 回调；inline 不注入，fullscreen 注入 status-surface 版本。
- status 的 `bodyHeight` 使用完整 footer 预算（`calculateFooterMaxLines(rows, MIN_TRANSCRIPT_ROWS)`），`calculateStatusSurfaceNavigation` 在同一组 `footerBudget` 下减去 header/footer 得到正文窗口。

这样 handler 的 `End`、`PageDown`、滚动钳制和 renderer 的可见正文行数来自同一份投影，不会出现「最后一屏滚不到」或「滚动到空白」。

**替代方案**：把全宽 surface 投影放进共享 `src/render/footer` 并让共享 metrics 识别 fullscreen 后端；这会把 fullscreen 布局耦合进共享 surface 层。另一方案是在 metrics 里复制一份布局；会产生两份需要同步的固定行数，直接制造漂移风险。

### D4. Tab / Shift+Tab 由共享 status handler 处理

`StatusCommandHandler` 继续服务 inline 和 fullscreen；页面切换只处理 `INPUT_EVENTS.TAB` 与 `SHIFT_TAB`，删除 `MOVE_LEFT` / `MOVE_RIGHT` 的切页分支。方向键在详情页和 fullscreen 概览页只滚动正文；inline 概览的 metrics 仍为 `maxScroll: 0`，因此不会产生可见变化。

概览滚动不引入 fullscreen 专属 handler：共享 handler 下发滚动意图，inline 的共享 metrics 自然返回无边界的零偏移。status hint 由渲染层更新为 `Tab / Shift+Tab`，不再宣传左右键。

### D5. 页签点击与正文滚轮

页签点击使用新的 `FooterMouseTarget`：

```ts
{kind: 'command_status_page'; page: StatusCommandPage}
```

renderer 只为可见页签文本发布点击候选；`StatusCommandHandler.handlePointer` 校验页面身份后更新 page，和现有 `Tab` 使用同一条 session update 路径。正文滚轮发布 `secondary` 滚轮候选，`handleWheel` 调用 `host.view.scrollContent(session.surface, direction === 'up' ? -3 : 3)`；命中 surface 时不会改 page，落在 transcript 时仍由 fullscreen viewport 处理。

页签与正文交互遵守 `ui.mouseInteractionEnabled`；transcript 视口滚轮继续是 fullscreen 基础能力，不因该开关关闭而失效。

### D6. 布局与状态降级

surface 固定为页签 header、正文窗口和键位/位置 footer；高度不足时优先保留页签和当前正文，页签文本按宽度降级但不使用方括号。极小终端退化为单行尺寸提示并保留 Esc。账户区块只展示 `not_applicable` 以外的状态；加载中、不可用、空数据和部分窗口缺失使用稳定文案，不因单个账户失败丢弃其他区块。

## Risks / Trade-offs

- [风险] surface 渲染与 metrics 使用不同固定行数，导致末行滚不到或空白 → 用同一份 `projectStatusSurface` 输出 `bodyHeight/maxScroll`，并覆盖 120×24、80×24、41×12 和 resize 测试。
- [风险] 宽屏账户区块超过右栏宽度 → 账户行按栏宽折行/裁剪，列数不足时回退单栏。
- [风险] `Tab` 与 composer/slash suggestion 冲突 → status command session 活跃时由 command handler 消费；关闭后恢复普通输入语义。
- [风险] 概览放开滚动改变 inline 行为 → inline 的 status metrics 仍为 `maxScroll: 0`，并保留卡片基线测试。
- [风险] surface 与 question surface 的 footer 分派重复 → 两者都在 `renderFullscreenFooterSurface` 早退；若后续 footer surface 继续增加，再抽公共 footer 组合器。
- [权衡] 首版不复制 demo 的假 transcript、假账户和关闭后 Tab 重开行为；这些属于 demo 运行器，不是产品状态。

## Migration Plan

- 无数据迁移；`StatusCommandSurface` 和账户查询端口不变。
- 顺序：surface 投影/渲染 → fullscreen 分派 → status metrics → handler/pointer/wheel → 测试 → 文档。
- 回滚：移除 fullscreen status 分派即可回到现有卡片；恢复 `MOVE_LEFT` / `MOVE_RIGHT` 切页分支即可回到旧键盘语义。

## Open Questions

- 宽屏双列阈值先采用 demo 的 88 安全列；实际视觉走查后可调整常量，但必须由 renderer 与 metrics 共用。
- surface 最大高度先使用 footer 预算；如果真实终端上过高，再引入由同一投影共享的 `STATUS_SURFACE_MAX_ROWS`。
