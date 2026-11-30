## Context

`/context` 当前是一个 `kind: 'context'` 的只读 command surface：inline 由 `renderCommandSurface` 进入共享 context card，fullscreen 也复用同一套 footer command surface 路径，因此呈现为居中卡片。`ContextUsageCommandSurface` 只包含 `title` 与最近一次 provider `usage`，分类聚合已由 `context-surface/shape.ts` 统一提供。

`context-fullscreen-demo.js` 展示的是同一份数据的贴底全宽布局：transcript 保留、宽屏总览与明细并排、窄屏堆叠、全部行使用主题底色。demo 还包含明细滚动、Tab 重开、假 transcript 和假 status line；这些属于 demo 运行器，不是产品语义。

## Goals / Non-Goals

**Goals:**

- fullscreen `/context` 使用全宽贴底 footer surface，保留 transcript。
- 宽屏总览与分类明细并排，窄屏按阅读顺序堆叠。
- 面板高度受 16 行上限与 `MIN_TRANSCRIPT_ROWS` 约束，内容不足时按固定顺序裁剪。
- 操作逻辑与 inline 完全一致：任意非 `EXIT` 键关闭，不新增滚动状态或滚动键。
- inline context card、surface 数据和 command handler 保持不变。

**Non-Goals:**

- 不把 `/context` 改成整屏 page。
- 不新增滚动位置、滚动 metrics、fullscreen 专属 handler 或滚轮/点击区域。
- 不保留 demo 的底部 status line、Tab 重开、假 transcript 或假 draft。
- 不改变 provider usage 查询、分类估算、`ContextUsageCommandSurface` 字段或 transcript 写入边界。

## Decisions

### D1. 仍是现有 context surface，由 fullscreen footer 组合器分派

`ContextUsageCommandSurface` 继续作为唯一数据协议。`renderFullscreenFooterSurface` 对 `kind === 'context'` 调用新的 `renderFullscreenContextSurface`，其他 command surface 继续委托 `renderCommandSurface`。该分支占用完整 footer 预算，不插入「回到底部」首行，不渲染 composer/status line，并返回 `allowOverlay: true`。

不把 context 加入 `isPageSurface`：页面会占满整帧并移除 transcript，与 demo 及只读快照的定位冲突。

### D2. 独立的静态 context surface renderer

新增 `src/render-fullscreen/footer/context-surface.ts`。renderer 复用 `createContextUsageProjection`、`humanizeTokens`、`SEGMENT_LABELS` 和 `contextSegmentToken`，只负责全宽 footer 的行布局、主题底色和安全宽度。

布局固定为：

- 标题行：`/context`，宽度足够时右侧显示「最近一次模型请求」。
- 总览区：used tokens/window、百分比、gauge、剩余容量、用量构成。
- 明细区：非零顶层分类及 system 子项。
- 末行：共享 `surfaceHint()` 的「上下文占用详情 · 按任意键关闭」。

安全内宽达到 72 列时左总览、右明细并排；否则单栏堆叠。面板最多 16 行，极小终端退化为单行尺寸提示。

### D3. 不引入滚动与 fullscreen 专属交互

用户确认 fullscreen 使用与 inline 相同的操作逻辑。因此不新增 `SurfacePolicy.scrollMetrics`、`calculateContextSurfaceNavigation`、滚动状态或 `FullscreenContextCommandHandler`；现有 `ContextCommandHandler` 的「任意非 `EXIT` 键关闭」语义直接复用。surface 不发布 wheel/click candidate，transcript 的视口滚轮仍由 fullscreen 路由处理。

内容超出高度时只做静态裁剪：先省略 Memory/Skills 子项，再省略顶层明细，最后省略次要留白；总览和 gauge 优先保留。

### D4. inline 路径保持原样

inline 继续由 `renderCommandSurface` 进入现有 `renderContextSurface` 卡片；fullscreen 分派只存在于 `renderFullscreenFooterSurface` 早退分支，不改共享 `renderCommandSurface`、`surfaceHint` 文案或 `ContextCommandHandler`。

## Risks / Trade-offs

- [风险] 去掉 demo 的滚动后，极窄/极矮终端可能放不下全部明细 → 用固定裁剪顺序保留总览与顶层分类，并覆盖 28×9、38×23 和 16 行上限测试。
- [风险] 不保留 demo 的底部 status line，与 demo 截图不完全一致 → 与 question/status footer surface 的现有契约一致，避免让 context surface 组合两套 footer 区域。
- [风险] 全宽布局与 inline card 的分类口径漂移 → 两侧共用 `context-surface/shape.ts`，测试断言 token 与父子分类一致。
- [权衡] 不新增 fullscreen handler，滚动能力留待后续独立 change；当前只读快照的固定分类数量可控。

## Migration Plan

- 无数据迁移；`ContextUsageCommandSurface` 与 provider usage 查询不变。
- 顺序：context surface renderer → footer 分派 → 测试 → 文档。
- 回滚：移除 `renderFullscreenFooterSurface` 的 context 早退分支即可恢复共享卡片路径。
