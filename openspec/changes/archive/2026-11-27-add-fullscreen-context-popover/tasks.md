## 1. 共享分类投影

- [x] 1.1 新增 `src/render/footer/context-surface/shape.ts`：迁入 `SEGMENT_LABELS`、顶层与子项分类顺序、`humanizeTokens`，导出 `createContextUsageProjection(usage)`（`system` = system + memory + skills，非零过滤）与 `contextSegmentToken(category)`
- [x] 1.2 面板与投影收进 `src/render/footer/context-surface/{renderer,shape}.ts`（对齐 `resume-surface/`、`usage-surface/` 的目录组织）；renderer 保留既有导出；`usage-surface/{renderer,page-windows}.ts` 直接引用同一 humanizer，删除 usage 侧副本
- [x] 1.3 测试 `test/render/context-surface-shape.test.js`：分类总和等于 used、Memory/Skills 不重复计入、零值分类被过滤、非法数值归一化、humanizer 阈值

## 2. 浮层协议与渲染器

- [x] 2.1 `src/types/pointer.ts`：`ComposerControlId` 增加 `'context'`
- [x] 2.2 `src/types/fullscreen-popover.ts`：新增 `ContextUsagePopoverSnapshot`（`kind: 'context-usage'`、标题、usage）并加入 `FullscreenPopoverSnapshot` 联合
- [x] 2.3 新增 `src/render-fullscreen/overlay/context-popover.ts`：通栏 blocking 矩形、宽度 `safeRenderWidth`、容量 `min(windowRows - reserve, 12)`、`topRow = anchorRow - lines.length`、宽/窄两套布局、降级顺序、主题着色、单条全屏 `dismiss` 区域；预算不足两行返回 `null`
- [x] 2.4 只使用 `src/render/layout.ts` 与 `src/render/footer/text.ts` 的 `displayWidth`、`safeRenderWidth`、`clampPlainText`、`padVisibleText`，不保留 demo 的自实现宽度函数
- [x] 2.5 测试 `test/render-fullscreen/context-popover.test.js`：120x24 双栏、34x18 堆叠、34x14 丢子项、120x12 丢表头、28x10 只留摘要与 gauge、预算不足不绘制、行宽不超过安全宽度、区域只有一条 `dismiss`

## 3. 控制器与数据

- [x] 3.1 新增 `src/app/modal/context-popover-controller.ts`：`open` / `close` / `isActive` / `getSnapshot`；无 usage 时拒绝打开；`isActive` 与 `getSnapshot` 在 usage 失效时返回 false/null；投影时读取当前 usage
- [x] 3.2 测试 `test/app/context-popover-controller.test.js`：打开与关闭、无 usage 不打开、usage 失效自动隐藏、新 usage 更新内容、关闭不触发副作用

## 4. 输入链与装配

- [x] 4.1 `src/app/active-input-resolver.ts`：新增 `InfoPopoverInputPort` 与 `createInfoPopoverConsumer`（`handleClick` 一律 `close()`，不声明 `handleWheel`）
- [x] 4.2 `src/render-fullscreen/frame-layout.ts`：`FramePopover` 增加 context 分支并在 `selectFramePopover` / `renderFramePopover` 分派；`pickerOpen` 对 `menu` 与 `context` 都为真
- [x] 4.3 `src/render-fullscreen/footer/status-line.ts`：`STATUS_LINE_TARGETS` 增加 `ctx → composer/context`，更新 `STATUS_SEGMENT_DROP_ORDER` 注释（`title` 不再是唯一浮层入口）
- [x] 4.4 `src/app/ui/fullscreen.ts`：`appContext` 的 `Pick` 增加 `getContextUsage`；创建控制器；composer 处理器增加 `context` 分支（沿用 `blocked` 门控，不加 `responding` 门控）；`inputConsumers` 顺序 `status-line-popover → context-popover → session-picker`
- [x] 4.5 测试：`test/app/ui-mode-composition.test.js`（消费者数组、composer 打开路径、模态接管不可操作）、`test/render-fullscreen/context-popover.test.js`（第三类浮层的门控与区域）、`test/render-fullscreen/app-renderer.test.js`（点 `ctx` 打开、点任意位置关闭、关闭后 composer 与光标恢复）

## 5. 收尾

- [x] 5.1 删除 `scripts/demos/context-popover.js`、`context-popover-demo.js` 与 `test/demo/context-popover.test.js`
- [x] 5.2 更新 `test/app/main.test.js` 的 `controllers` 与 `pointerOwners` 期望
- [x] 5.3 `docs/tui-architecture.md` 补充第三类浮层与 `ctx` 段入口；`ROADMAP.md` 补条目（本地笔记，已被 `.gitignore` 的 `Roadmap.md` 规则忽略，不随提交发布）
- [x] 5.4 `npm run typecheck`
- [x] 5.5 `npm test`
- [x] 5.6 `find bin src test scripts -name '*.js' -exec node --check {} \;`
- [x] 5.7 `openspec validate --all --strict` 与 `git diff --check`
- [ ] 5.8 真实终端手工走查：点 `ctx` 打开与关闭、运行中打开、宽/窄终端与矮窗口降级、浮层打开时拖选与滚轮不生效、模态接管时浮层消失、`Esc` 与普通输入透传
