## Why

fullscreen 下的 `/context` 仍由通用 footer command surface 渲染成居中卡片，宽屏时浪费横向空间，用量总览和分类明细只能纵向堆叠；`context-fullscreen-demo.js` 已验证「全宽贴底 context surface + 保留 transcript」更适合查看最近一次 provider usage。该信息是只读快照，不需要整屏 page，也不应丢失会话上下文。

## What Changes

- fullscreen `/context` 改为全宽贴底 footer surface：transcript 保持可见，surface 无边框、使用主题底色，末行显示关闭提示。
- 概览和分类明细沿用 demo 的宽窄布局：宽屏左侧总览、右侧明细；窄屏按总览、明细堆叠。
- 面板高度受固定上限和 `MIN_TRANSCRIPT_ROWS` 约束；内容不足时按固定顺序裁剪，不新增滚动状态。
- 操作逻辑与 inline 保持一致：任意非 `EXIT` 键关闭 `/context`；不新增滚动键、滚轮区域或点击区域。
- inline 后端继续使用现有 context 卡片；`ContextUsageCommandSurface` 数据协议、command handler 和 provider usage 查询不变。

## Capabilities

### New Capabilities

- `fullscreen-context-surface`: fullscreen `/context` 的全宽贴底 footer surface、宽窄布局、内容裁剪、高度预算、关闭语义与 inline 不变边界。

### Modified Capabilities

- `context-usage-command`: 现有 context usage 详情 surface 要求改为区分 inline 卡片与 fullscreen footer surface，并保留任意非中断键关闭语义。

## Impact

- 新增：`src/render-fullscreen/footer/context-surface.ts`、对应渲染测试。
- 修改：`src/render-fullscreen/footer/surface.ts` 的 `context` 分派、`docs/tui-architecture.md`。
- 不修改：`ContextUsageCommandSurface`、`ContextCommandHandler`、`context-surface/shape.ts`、`SurfacePolicy.scrollMetrics` 或 inline context renderer。
- 不新增 surface kind，不引入第三方 TUI 库，不读写 transcript records。
