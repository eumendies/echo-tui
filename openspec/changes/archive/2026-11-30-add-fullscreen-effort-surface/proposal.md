## Why

fullscreen 的 `/effort` 仍复用 inline 的圆角 scale 卡片：它只占据一小块 footer，轨道、档位说明和当前值挤在边框里，和 fullscreen 已有的全宽 status/context 表面不一致。`effort-fullscreen-demo.js` 提供了更适合全屏的交互形态：贴底全宽面板、无边框、渐变轨道、当前值徽标和轨道点击预览。

## What Changes

- 新增 fullscreen 专属 `effort` command surface：全宽贴底 footer surface，保留 transcript，不渲染 composer、status line 或整屏页面。
- 新增 `FullscreenEffortCommandHandler`：无参数 `/effort` 打开 effort surface；带参数、非法参数、配置错误和保存失败继续复用共享 `EffortCommandHandler` 的路径。
- 面板显示应用中的档位徽标、预览档位轨道、全部档位短标签、当前预览档位的说明和键位提示。
- `Left` / `Right` 只预览；`Enter` 应用并关闭；`Esc` 取消并关闭；不保留 demo 的 Tab 重开和假状态行。
- fullscreen 的轨道与档位标签发布点击区域：hover 与点击只移动预览档位，不直接应用；inline 的 scale surface 继续保持键盘专用。
- 更新 fullscreen 分派、命令覆盖、pointer target、测试和架构文档。

## Capabilities

### New Capabilities

- `fullscreen-effort-surface`: fullscreen `/effort` 的全宽贴底 footer surface、布局与视觉、键盘预览/提交语义、轨道/标签鼠标预览、极小终端降级与 inline 隔离。

### Modified Capabilities

- `command-surface-pointer-interaction`: 原「`/effort` 保持键盘专用」限定为 inline scale surface；fullscreen effort surface 新增只预览不提交的轨道/标签命中区域。

## Impact

- 新增：`src/types/command/effort-surface.ts`、`src/commands/fullscreen/effort-command-handler.ts`、`src/render-fullscreen/footer/effort-surface.ts`。
- 修改：`src/types/command/index.ts`、`src/types/command/surface.ts`、`src/types/render.ts`、`src/commands/fullscreen/index.ts`、`src/commands/effort-command-handler.ts`、`src/render/footer/command-surfaces.ts`、`src/render/footer/surface-hints.ts`、`src/render-fullscreen/footer/surface.ts`、`docs/tui-architecture.md` 与相关测试。
- 不修改：`ModelContext` / `selectEffort` 持久化语义、`/effort <级别>` 直接设置、inline scale surface、模型配置格式、transcript、provider 请求或鼠标滚轮语义。
