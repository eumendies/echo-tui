## 1. 槽位渲染

- [x] 1.1 新增 `src/render-fullscreen/scroll-bottom-slot.ts`：`renderScrollBottomSlot(width, {scrollBack, hovered, mouseInteractionEnabled, theme})`；跟随态返回 `null`，回看态返回 `{line, region}`（`owner: 'composer'`、`target: {kind: 'composer', control: 'scroll_bottom'}`、`hover: 'highlight'`、行固定为 footer 相对 0-based 行 0），文本为居中的 ` 回到底部 `
- [x] 1.2 实现行宽约束：按 `safeRenderWidth(width)` 裁剪为单行，可命中列区间由裁剪后的实际可见文本推导；宽度不足时不得折行
- [x] 1.3 实现 hover 双态视觉：常态与 hover 均带背景，hover 加强调色与加粗；`mouseInteractionEnabled` 为 false 时仍返回 `line` 但 `region` 为 `null`
- [x] 1.4 新增 `test/render-fullscreen/scroll-bottom-slot.test.js`：居中位置、宽度不超安全宽度、窄终端截断、hover 双态输出不同、跟随态返回 `null`、鼠标关闭时 `region` 为 `null`

## 2. 帧整合

- [x] 2.1 `src/render/pointer-frame.ts` 导出共享的区域身份派生（`owner` + 语义目标），`src/app/pointer/pointer-router.ts` 改为复用同一实现，不保留两份键格式
- [x] 2.2 `src/render-fullscreen/footer-layout.ts`：`renderFullscreenFrameLayout(state, {scrollBack})` 把槽位行并入 footer 堆叠（最终实现见 6.6：首行由 fullscreen 自己组合，不再从共享布局切行）
- [x] 2.3 `src/render-fullscreen/app-renderer.ts`：绘制时传入 `scrollBack: !isFollowing(this.viewport)`，hover 判定读 `RenderState.hoveredRegionId`；槽位区域随 `layout.footer.regions` 一起进入帧（最终实现见 6.2/6.3，不再逐控件追加）
- [x] 2.4 把 `test/render-fullscreen/inline-parity.test.js` 改名为 `frame-layout.test.js`：删除 footer 逐行相等的断言，保留帧组装与垂直预算用例；槽位相关断言按最终实现改为对照 `renderFooterInputSurface`（见 6.6）

## 3. 回到尾部

- [x] 3.1 `src/types/render.ts` 为 `AppRenderer` 增加可选 `scrollViewportToBottom(): PointerFrame | null`；fullscreen 实现：已跟随返回 `null`，否则重置视口并重绘返回新帧
- [x] 3.2 `src/app/render-coordinator.ts` 新增 `scrollTranscriptToBottom()`，经既有 `finishFrame` 发布帧
- [x] 3.3 `src/app/main.ts` 注册 `composer` 指针处理器：仅 `activate` 且 `control === 'scroll_bottom'` 时调用协调器入口
- [x] 3.4 补充测试：`test/render-fullscreen/app-renderer.test.js`（跟随态首行为空行、回看态为控件文本、区域字段正确、鼠标关闭时无区域、回到尾部恢复跟随并返回帧）、`test/app/render-coordinator.test.js`（发布新帧、边界不发布）、`test/app/pointer-router.test.js`（激活派发到 handler、hover 只请求重绘不派发）

## 4. 验证

- [x] 4.1 `npm run typecheck`
- [x] 4.2 `npm test`
- [x] 4.3 `find bin src test scripts -name '*.js' -exec node --check {} \;`
- [x] 4.4 `git diff --check` 无尾随空格
- [x] 4.5 `openspec validate --all --strict`
- [x] 4.6 真实终端手工走查：fullscreen 滚轮回看 → 控件出现 → hover 高亮 → 点击回到尾部；跟随态无控件；窄终端截断；`ui.mouseInteractionEnabled = false` 时仅显示不可点（由用户在真实终端确认；本仓库沙箱无 PTY，自动化覆盖同层逻辑但不覆盖实际观感）

## 5. 文档

- [x] 5.1 `docs/tui-architecture.md`：补充 fullscreen footer 首行槽位、`composer` 指针处理器与「回到尾部」帧发布链路
- [x] 5.2 `docs/tui-architecture.md`：记录 footer 与 inline 逐行等价约束已退休，后续 footer 分化不需要跨后端对照

## 6. 区域模型收敛

- [x] 6.1 `src/types/pointer.ts`：区域只保留 `click` / `wheel` 两类，坐标空间改为每条区域的 `space` 标签；`PointerTarget` 拆成可点目标与滚轮目标
- [x] 6.2 `src/render/footer.ts`：裁剪后统一盖章（`owner` + `space` + 目标包装 + hover），布局输出完整 `regions`；`pointerOwner` 从布局类型移除
- [x] 6.3 `src/render/pointer-frame.ts`：只做版本包装，删除身份注入与坐标分组；fullscreen 把槽位区域并入 `footer.regions`，`rememberFrame` 不再逐控件追加
- [x] 6.4 `src/app/pointer/pointer-router.ts`：命中按 `kind` + `space` 过滤，两次遍历保持 footer 滚轮优先与屏幕点击优先；身份键、报告模式推导与 hover 清理改为单列表
- [x] 6.5 命名对齐：`FooterHitRegion` / `FooterWheelRegion` → `FooterClickCandidate` / `FooterWheelCandidate`，`FooterLayout.clickCandidates` / `wheelCandidates` 同步改名，明确它们是盖章前的 footer 空间候选而非完整区域
- [x] 6.6 fullscreen 拥有 footer 堆叠：抽出共享的 `renderFooterInputSurface()`（command/subagent/composer 三分支 + status line 派生），inline 与 fullscreen 各自组装首行；删除 `footer.lines.slice(1)` 与「共享布局首行必为 spacer」的不变量依赖
