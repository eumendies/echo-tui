## 1. 共享投影与模块拆分

- [x] 1.1 新建 `src/render/footer/copy-surface/`：把现有 `copy-surface.ts` 的折行投影、面板上界与页面口径推导收进 `preview.ts`，面板渲染器与面板布局常量收进 `renderer.ts`
- [x] 1.2 `preview.ts` 导出 `projectCopyPreviewRows(text, width)`（面板与页面共用）、`COPY_PAGE_PREVIEW_CHROME_ROWS`、`copyPagePreviewWidth(columns)`、`copyPageHasNotice(surface)`、`copyPageBodyHeight(rows, hasNotice)`、`calculateCopyPagePreviewMaxScroll(surface, columns, bodyHeight)`
- [x] 1.3 更新 `src/render/footer/command-surfaces.ts`、`src/render/footer/surface-metrics.ts` 与 `test/render/` 下三处 import 路径，保持面板渲染输出逐字节不变

## 2. 页面渲染器与分派

- [x] 2.1 新增 `src/render-fullscreen/surfaces/copy-page.ts`：标题、上规则、汇总行、双栏栏头、主体、下规则、notice 与键位行；首行即标题，不渲染页眉
- [x] 2.2 列表栏：`createSelectedWindowRows` 居中开窗、`▌` 焦点竖条 + `●/○` 勾选标记 + 角色配色，`more` 行显示未显示数量
- [x] 2.3 预览栏：预览标题（角色 · 勾选态）、元信息（`第 N 条 · M 行`）、折行原文与可见行区间；源文本不解析 Markdown
- [x] 2.4 指针：可见消息行发布 `command_copy_message` 点击候选（footer 相对行 + 左栏列区间），`more` 与空态不发布；预览可见时发布 `secondary` 滚轮区域
- [x] 2.5 键位提示按宽度逐级降级；`isPageTooSmall` 时退化为单行 `Resize terminal · Esc`
- [x] 2.6 `src/render-fullscreen/surfaces/index.ts`：`isPageSurface` / `pageSurfaceBodyHeight` / `renderPageSurface` 纳入 `copy`
- [x] 2.7 `src/render/footer/surface-metrics.ts`：copy 分支按 `viewport.presentation` 选择页面/面板上界与一屏行数

## 3. 共用 handler 键位

- [x] 3.1 `src/commands/copy-command-handler.ts`：`PAGE_UP`/`PAGE_DOWN` 内容焦点走 `scrollContentByPage`，列表焦点按 `COPY_LIST_PAGE_STEP = 10` 移动当前消息
- [x] 3.2 `MOVE_HOME`/`MOVE_END` 内容焦点走 `scrollContentToEdge`，列表焦点跳到首/末条
- [x] 3.3 `moveSelection` 补 `resetContentScroll`，与指针 hover 的偏移重置口径一致
- [x] 3.4 边界与未变化路径不写 session、不产生多余重绘
- [x] 3.5 `surfaceHint` 的 copy 分支按 `pannable` 与可用列宽给出降级候选链，面板传入实际可用列宽

## 4. 测试

- [x] 4.1 新增 `test/render-fullscreen/copy-page.test.js`：整帧占满、首行标题、宽窄分栏、勾选标记与焦点语言、预览折行保留原文、列表溢出提示、notice 让行、点击与滚轮区域、极小终端降级
- [x] 4.2 同一文件断言页面切片与视图端口同源：`pageSurfaceBodyHeight === copyPageBodyHeight`、`surfaceScrollMetrics(presentation: 'page')` 的末屏与页面输出一致、超上界偏移被钳制
- [x] 4.3 `test/commands/slash-command.test.js`：补预览分页/首尾不改变选中项、列表分页/首尾移动当前消息、边界不产生更新、键盘移动后预览偏移归零
- [x] 4.4 既有 `test/render/copy-surface.test.js`、`surface-golden`、`footer-wheel-regions`、`command-surface-pointer`、`page-frame.test.js` 的 dispatch 用例零改动通过
- [x] 4.5 补 `surface-hints` 与 `copy-surface` 的提示降级用例：溢出才列分页、宽终端不丢字、窄终端保留 `Esc`、无溢出时不列分页

## 5. 文档与清理

- [x] 5.1 `docs/tui-architecture.md`：整屏页面段落补 `/copy`（外壳行号、列表/预览高度、预算来源、指针），surface 表格与模块表同步
- [x] 5.2 删除原型 `copy-fullscreen-demo.js`、`scripts/demos/copy.js`、`test/demo/copy.test.js`
- [x] 5.3 `npm run typecheck`
- [x] 5.4 `npm test`
- [x] 5.5 `find bin src test scripts -name '*.js' -exec node --check {} \;`
- [x] 5.6 `openspec validate --all --strict` 与 `git diff --check`
- [ ] 5.7 真实终端手工走查：fullscreen 下 `/copy` 的双栏与窄屏单栏、`Space`/`Enter`/`Tab`/`←→`、`PgUp/PgDn`/`Home/End`、滚轮与点击消息行、复制成功与失败提示、resize 与极小终端；切回 inline 验证面板输出与行为不变
