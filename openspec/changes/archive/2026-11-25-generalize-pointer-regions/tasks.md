## 1. 协议与注册表

- [x] 1.1 新建 `src/types/pointer.ts`：`PointerTarget`（command 载荷内嵌既有 `FooterMouseTarget`，另有 composer / transcript / wheel 三个分支）、`PointerRegion`（owner + bounds + target + 可选 hover；元素身份由 owner 与语义目标派生）、`PointerFrame`（version + footerCursorRow/footerCursorColumn + footerTopRow + footerTopStable + footerRegions + screenRegions）、`PointerHandler`
- [x] 1.2 新建 `src/app/pointer/handler-registry.ts`：`register(handler) => unregister`、`resolve(owner)`；未注册 owner 返回 `null`
- [x] 1.3 为 `apps` 侧新增 `requestRender` 通用回调约定（hover highlight 变化时触发一次重绘），不引入按动作的回调
- [x] 1.4 新增 `test/app/pointer-handler-registry.test.js`：注册、注销、重复 id、未注册解析

## 2. 路由层

- [x] 2.1 由 `src/app/footer-pointer-controller.ts` 演化出 `src/app/pointer/pointer-router.ts`：保留 CPR 校准、帧版本校验、hover 去重；新增 footer 行 → 屏幕绝对的归一化
- [x] 2.2 命中实现：screen 区域与 footer 区域分别命中，同类内倒序遍历；滚轮命中 footer 优先于 screen
- [x] 2.3 派发实现：按 `region.owner` 解析 handler；`hover` 按区域声明分派 `select`/`highlight`；`activate` 一律派发；未命中时清 hover 并消费事件
- [x] 2.4 鼠标报告模式推导：存在可执行点击区域 → `move`，仅滚轮 → `buttons`，无区域 → `off`
- [x] 2.5 新增 `test/app/pointer-router.test.js`：由现有 `footer-pointer-controller.test.js` 迁移并补充两套坐标、倒序命中、滚轮优先级、hover 去重与 `highlight` 不派发

## 3. 快照与渲染层迁移

- [x] 3.1 `src/types/render.ts`：`FooterLayout` 的 `hitRegions`/`wheelRegions` 改为 `regions`（footer 相对）；`FooterPointerSnapshot` 由 `PointerFrame` 取代；`RenderState` 新增可选 `hoveredRegionId`
- [x] 3.2 `src/render/footer.ts`：区域字段改名，`offsetHitRegions` 改为统一偏移；区域构造补 `owner`/`regionId`/`hover`
- [x] 3.3 各 footer surface：把 `FooterMouseTarget` 包进 `{kind:'command', target}`，`interactionId` 改为 `owner`；断言值保持不变
- [x] 3.4 `src/render-fullscreen/app-renderer.ts`：`viewportWheelRegions` 改为 `screenRegions` 的 wheel 区域；删除 `onViewportWheel` 相关产物；区域仅在 `mouseInteractionEnabled` 且窗口有高度时产出
- [x] 3.5 `src/app/state/app-context.ts` / `render-context.ts`：把 router 记录的 hover 标识写入 `RenderState.hoveredRegionId`

## 4. 组合根装配

- [x] 4.1 `src/app/main.ts`：创建 registry 与 router；注册常驻 `command` 适配器（委托 `activeInputResolver.getPointerConsumer()`，owner 身份不匹配即忽略）
- [x] 4.2 `src/app/main.ts`：把 `pointer` 从 `InputEventController` 选项改为 router；hover `highlight` 触发 `renderCoordinator.render()`
- [x] 4.3 删除 `FooterPointerController` 与 `FooterPointerSnapshot` 等旧类型；`activeInputResolver` 不再承担指针 consumer 的对外接口（command 适配器内部仍使用）
- [x] 4.4 更新 `test/app/fixtures/main-command-pointer-scenario.js`、`main-ui-mouse-interaction-scenario.js`：仅按新类型改名，断言值不变

## 5. 回归与验证

- [x] 5.1 全量跑 `npm run typecheck`、`npm test`、`find bin src test scripts -name '*.js' -exec node --check {} \;`
- [x] 5.2 确认 command 鼠标行为逐字不变：hover 改选中、点击确认、右栏滚轮优先、identity 不匹配丢弃
- [x] 5.3 确认 `ui.mouseInteractionEnabled = false` 时不产出区域且关闭鼠标报告
- [x] 5.4 手工 TTY 走查：`/resume`、`/diff`、`/copy`、`@` 文件选择器、choice 卡片的 hover 与点击；fullscreen 会话窗口滚轮（由用户在真实终端确认；本仓库沙箱无 PTY，自动化不覆盖该面）

## 6. 文档

- [x] 6.1 `docs/tui-architecture.md`：补充指针层分层（区域 → router → handler）、两套坐标空间、hover 两种语义、报告模式推导
- [x] 6.2 在 change 说明中登记：`composer` 的「回到底部」与 transcript 折叠是后续 change 的首批消费者，本 change 不新增用户可见交互

## 7. 评审修复

- [x] 7.1 滚动重绘经 `renderCoordinator.scrollTranscript` 发布新帧；`AppRenderer.scrollViewport` 返回 `PointerFrame | null`，补「滚动后立即点击」相关测试
- [x] 7.2 修正滚轮守卫：校准缺失只影响 footer 相对区域，屏幕绝对区域仍可命中
- [x] 7.3 修正 hover 离开 `highlight` 进入 `select` 时丢失重绘
- [x] 7.4 `PointerHandler.handleWheel` 改为无返回值并统一走 `settleAsync`；删除 router 对 `createPointerFrame` 的再导出
- [x] 7.5 规格措辞对齐实现（命中只使用当前帧区域集合，不承诺识别报告来源帧）；清理 4 处尾随空格
- [x] 7.6 命名对齐空间归属：`calibration.rowOrigin` → `footerTopRow`、`originStable` → `footerTopStable`、`PointerFrame.cursorRow/cursorColumn` → `footerCursorRow/footerCursorColumn`；守卫与归一化收口为 `footerRowOf()`，`findRegion` 接受 `null` 行表示该空间不可命中
- [x] 7.7 补 `test/app/pointer-handler-registry.test.js`（1.4 声明的用例此前缺失）：精确 id 优先于匹配规则、未注册返回 null、重复 id 覆盖与注销语义
