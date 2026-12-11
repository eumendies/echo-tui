## Why

现有的鼠标交互层有三个结构性限制，后续 fullscreen 交互几乎每加一个都会撞上：

1. **一个动作一个回调**。回看态的滚轮是 `FooterPointerController` 上的 `onViewportWheel`；再加一个「回到底部」按钮就要加第二个回调，之后每个控件一个。扩展成本随 UI 数量线性增长，而回调都堆在同一个控制器上。
2. **坐标空间绑死 footer**。`FooterHitRegion` 的行区间是 footer 相对 0-based，`constrainLayoutTail` 也按此裁剪。会话窗口内的控件（折叠工具结果、点滚动条、点记录上的复制按钮）无法表达——它们要么需要负行号，要么得再造一套并行机制。
3. **区域必须挂在 command consumer 上**。`hitRegions` 的 `interactionId` 只能来自 `activeInputResolver.getPointerConsumer()`，而该 consumer 只由 command session、file picker、审批、提问、更新提示提供。后续 fullscreen 交互大多**没有 command handler**，因此连"可点击"都无法表达。

直接后果是：`FooterPointerController` 同时承担终端鼠标模式、CPR 校准、帧版本、命中、hover 去重、滚轮匹配和业务派发，任何新能力只能继续往里加字段或回调。

## What Changes

- **新增区域协议**：`PointerTarget`（判别式语义目标）、`PointerRegion`（owner + regionId + bounds + target + hover）、`PointerFrame`（版本 + 两套坐标空间）、`PointerHandler`（按 target 执行动作的处理器）。
- **新增处理器注册表**：`PointerRouter` 按 `region.owner` 把命中派发给已注册的 handler；未注册的 owner 区域不执行。路由层不解释任何业务。
- **`FooterPointerController` 演化为 `PointerRouter`**：保留 CPR 校准、帧版本校验、坐标换算、hover 去重与滚轮匹配逻辑；派发改为注册表。删除 `onViewportWheel` 这条专用回调。
- **区域身份从「consumer 身份」改为「UI 归属 + 元素身份 + 语义」**：owner 表示谁渲染并定义这块 UI 的行为，而不是它作用于什么。
- **坐标空间扩展为两套**：footer 相对（现有 surface 全部沿用）与屏幕绝对（fullscreen 窗口内控件）。命中前统一归一化到屏幕绝对坐标。
- **滚轮统一表达为区域**：`{kind: 'wheel', pane: 'secondary' | 'transcript'}`，不再有独立字段与回调。
- **hover 二分为两种语义**：`select`（转发 handler，保持现有列表"hover 即移动选中"的行为）与 `highlight`（只改视觉，经 `RenderState.hoveredRegionId` 回流下一帧）。
- **command 路径行为完全等价**：command 区域沿用 command session 身份作为 owner，由一个适配器转交给当前 pointer consumer；identity 不匹配时忽略，与现状一致。

**Non-Goals**

- 不新增任何用户可见交互。composer 的「回到底部」控件与 transcript 的折叠控件是**后续 change** 的首批消费者。
- 不改变 composer 渲染、command surface 布局、键盘路由与 `activeInputResolver` 的优先级语义。
- 不引入动态 handler 注册/注销生命周期（command 仍由单一适配器统一接收）。
- 不引入渲染期闭包（`onActivate: () => void`）形式的区域。
- 不修改 transcript 记录结构与持久化格式。

## Capabilities

### New Capabilities

- `pointer-region-dispatch`: 定义鼠标区域的表达方式（owner、元素身份、两套坐标空间、语义目标）、帧版本绑定、命中与 owner 派发规则、滚轮区域语义、hover 的两种语义，以及鼠标报告模式的推导来源。

### Modified Capabilities

- `terminal-mouse-list-interaction`: 「鼠标能力按交互列表生命周期启停」「当前 footer 布局提供版本化鼠标命中区域」「pointer 层通过当前消费者路由语义 target」「鼠标命中必须使用当前有效的屏幕坐标定位」四条要求需要改为以区域协议与注册表为中心，并声明屏幕绝对区域免定位。
- `command-surface-pointer-interaction`: 「明确支持的 command session 可接收语义 pointer target」需要说明 command 区域通过适配器接收，owner 为当前 session 身份。

## Impact

- 新增：`src/types/pointer.ts`、`src/app/pointer/pointer-router.ts`、`src/app/pointer/handler-registry.ts`。
- 修改：`src/types/render.ts`（区域/帧类型、`RenderState.hoveredRegionId`）、`src/app/footer-pointer-controller.ts` 演化为 router、`src/app/main.ts`（装配 router 与 handler）、`src/render/footer.ts`（区域字段改名）、`src/render-fullscreen/app-renderer.ts`（视口滚轮区域改为 screen region）、`src/app/state/app-context.ts`（hover 回流字段）。
- 删除：`FooterPointerSnapshot` / `FooterHitRegion` / `FooterWheelRegion` / `ViewportWheelRegion`（由 `PointerFrame` / `PointerRegion` 取代）。
- 测试：`test/app/footer-pointer-controller.test.js` 迁为 `test/app/pointer-router.test.js`；两个 main fixture 与相关断言按新类型改名，**断言值不变**；新增注册表与两套坐标的用例。
- 不涉及：命令 handler 实现、命令 surface 布局、transcript 渲染、持久化、headless `--once`。
