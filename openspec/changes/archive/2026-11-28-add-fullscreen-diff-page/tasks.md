## 1. 视图态与受控端口

- [x] 1.1 `src/types/command/view.ts`：新增 `DiffViewMode = 'auto' | 'unified' | 'split'`；`SurfaceViewSnapshot` 与 `SurfaceContentView` 增加可选 `diffView`（含字段注释）；`SurfaceViewport` 增加 `diffView` 供上界推导
- [x] 1.2 `src/app/command/surface-view-store.ts`：持有并读写 `diffView`，`reset()` 回到默认偏好
- [x] 1.3 `src/app/command/view-command-port.ts`：实现 `toggleDiffView(surface)`，按当前呈现方式求详情列宽、判定可切换并翻转有效布局；返回是否变化
- [x] 1.4 `CommandViewPort` 协议补 `toggleDiffView`；`renderCommandSurface` 与 `renderPageSurface` 把 `diffView` 传进渲染输入

## 2. 共享投影与模块拆分

- [x] 2.1 新建 `src/render/footer/diff-surface/projection.ts`：`resolveDiffLayout`、`projectDiffDetailRows`、行号宽度、`diffPanelDetailWidth`、`diffPageDetailWidth`、`diffPageHasNotice`、`diffPageBodyHeight`、面板与页面滚动上界
- [x] 2.2 `diff-surface.ts` → `diff-surface/renderer.ts`：面板渲染读 `view.diffView`，提示改走 `surfaceHint`，导出面板上界；面板输出除提示行外不变
- [x] 2.3 更新 `command-surfaces.ts`、`surface-metrics.ts` 与 `test/render/`、`test/render-fullscreen/` 下的 import 路径；`surfaceScrollMetrics` 的 diff 分支按 `viewport.presentation` 与 `viewport.diffView` 选择上界

## 3. 页面渲染器与分派

- [x] 3.1 新增 `src/render-fullscreen/surfaces/diff-page.ts`：标题、上规则、汇总（来源 + 统计）、双栏栏头、主体、下规则、notice 与键位行；首行即标题
- [x] 3.2 列表栏：按目录分组（组标题、组间空行）、`M/A/D/R` 类型字母、`+n −n`、`▌` 焦点与窗口/more 行
- [x] 3.3 详情栏：文件名 + 中文类型、目录/旧路径行、空行、hunk 与 unified/split 行；视图模式取自 `view.diffView`
- [x] 3.4 指针：可见文件行发布 `command_diff_file`（footer 相对行 + 左栏列区间），分组/空行/更多不发布；详情可见时发布 `secondary` 滚轮区域
- [x] 3.5 notice 让行；`isPageTooSmall` 时退化为 `Resize terminal · Esc`；键位提示按宽度降级，仅在可切换时列 `v 视图`
- [x] 3.6 `src/render-fullscreen/surfaces/index.ts`：`isPageSurface` / `pageSurfaceBodyHeight` / `renderPageSurface` 纳入 `diff`

## 4. handler 与提示

- [x] 4.1 `src/commands/diff-command-handler.ts`：`v` 调用 `host.view.toggleDiffView(session.surface)`，成功时聚焦详情并重绘，失败时不写 session、不重绘
- [x] 4.2 `src/render/footer/surface-hints.ts`：diff 分支接受 `diffViewSwitch` 与 `width`，按可用性列出 `v 视图` 并按列宽降级（保留退出键）
- [x] 4.3 面板与页面都传 `diffViewSwitch`；页面用 `pageKeyHint` 拼装着色提示

## 5. 测试

- [x] 5.1 新增 `test/render-fullscreen/diff-page.test.js`：整帧、首行标题、宽窄分栏、目录分组与类型字母、焦点、自动/显式视图模式、notice 让行、点击与滚轮区域、极小终端、整帧分派
- [x] 5.2 同文件断言页面切片与视图端口同源：两种模式下 `pageSurfaceBodyHeight` 与 `surfaceScrollMetrics(presentation: 'page')` 的末屏一致、超上界偏移被钳制
- [x] 5.3 `test/commands/slash-command.test.js`：补 `v` 在可并排时不改变选中文件、切换 store 偏好、窄屏 no-op 不重绘；补 store/端口用例
- [x] 5.4 `test/render/surface-hints.test.js`：`v 视图` 只在可切换时出现，窄宽度降级保留退出键
- [x] 5.5 更新 `test/render/surface-golden.snapshot.js`：`/diff` 120 列因提示新增 `v 视图`、48 列因提示改为降级链而变更，其余指纹不变；既有面板/指针/滚轮用例零改动通过

## 6. 文档与清理

- [x] 6.1 `docs/tui-architecture.md`：整屏页面段落补 `/diff`、视图偏好归属、预算来源与指针；surface 表格与模块表同步
- [x] 6.2 删除原型 `diff-fullscreen-demo.js`
- [x] 6.3 `npm run typecheck`
- [x] 6.4 `npm test`
- [x] 6.5 `find bin src test scripts -name '*.js' -exec node --check {} \;`
- [x] 6.6 `openspec validate --all --strict` 与 `git diff --check`
- [ ] 6.7 真实终端手工走查：fullscreen 下 `/diff` 的双栏与窄屏单栏、目录分组、`v` 切换与宽度回退、滚轮与点击文件行、notice、resize 与极小终端；切回 inline 验证面板与 `v` 行为、提示降级
