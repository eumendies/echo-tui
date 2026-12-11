## Why

fullscreen 目前只有 footer 一处交互面：用户想换模型必须记快捷键（`Ctrl+T`）或打 `/model`，而 status line 上的 model / effort 只是一段不可点的文本。同时，fullscreen 缺少「浮层」这一维度——任何需要覆盖会话区、又不该撑高 footer 的临时界面（模型选择、后续的 effort 与标题编辑）都无处安放。

本变更交付第一个浮层：hover status line 的 model / effort 段高亮；点击任一段都在 composer 上方打开紧贴输入框的通栏选择面板。可用点击或回车提交，面板上方的会话仍可读，但对比度降低。

## What Changes

- fullscreen 的 composer 和状态栏由独立 surface 渲染；状态栏随文本返回 `model` / `effort` 的局部命中区域，帧布局统一平移、裁剪和合并。inline 不接收 fullscreen 的 UI 选项，输出不变。
- 新增 fullscreen **浮层图层**：以起始行和安全全宽的逐行内容表达，合成时替换整行。矩形内完全不透明，矩形上下的会话仍可见；两个选择面板打开时降低会话文字对比度，不覆盖原底色。
- 新增 **popover 输入消费者**：↑/↓ 改选中，列表溢出时面板内滚轮也可逐项移动焦点；Enter 应用、Esc 关闭，非导航键先关闭浮层再透传。浮层打开时点击不会穿透到底层控件，滚轮不会滚动底层会话。
- 菜单选择复用既有会话级模型提交通道（与 `/model`、`Ctrl+T` 一致），不新增配置项、不改变持久化格式。

## Capabilities

### New Capabilities

- `fullscreen-overlay-layer`: 浮层矩形在整帧中的合成规则——矩形内不透明、矩形上下保留会话、整行覆盖与两端样式隔离、浮层区域层级与遮挡语义。
- `fullscreen-status-line-interaction`: status line 段的可交互性（hover 高亮、点击打开浮层）与模型面板、推理强度菜单的显示、导航、提交语义。

### Modified Capabilities

（无：指针协议、footer 布局与既有模型提交通道均保持不变。）

## Impact

- 新增：`src/render-fullscreen/footer/` 下的 `status-line-popover.ts`（浮层矩形与区域）、`composer-surface.ts`、`status-line.ts`，以及 `src/app/modal/status-line-popover-controller.ts`。
- 修改：`src/render-fullscreen/frame-layout.ts`（组合与裁剪 surface）、`src/render-fullscreen/app-renderer.ts`（读取生效的浮层快照并合成）、`src/types/pointer.ts`（`ComposerControlId` 扩展、popover 目标分支）。无后端依赖的输入框部件、状态段内容和坐标运算供两边复用。
- `src/app/main.ts` 装配单一 fullscreen 浮层入口；`src/app/active-input-resolver.ts` 同时仲裁输入与浮层快照。快照定义在 `src/types/fullscreen-popover.ts`，不经共享 `RenderState`。
- 不涉及：transcript 记录、会话持久化、provider 请求、配置 schema、inline 的可见输出与鼠标行为。
