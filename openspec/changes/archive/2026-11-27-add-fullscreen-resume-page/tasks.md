## 1. 共享投影与预算

- [x] 1.1 新增 `src/render/footer/resume-surface/preview.ts`：`projectResumePreviewRows(records, {width, mode})` 与 `calculateResumePreviewMaxScroll(records, {width, height, mode})`，支持 `single-line`（面板）与 `wrapped`（页面）两种投影，纯计算、不依赖主题与终端
- [x] 1.2 `src/render/footer/resume-surface/renderer.ts` 改为调用共享投影，inline 输出逐字节不变；抽出 role 标记格式化供页面复用
- [x] 1.3 `src/render/footer/surface-metrics.ts`：resume 分支按呈现方式取主体高度与投影计算上界，`windowSize` 同步
- [x] 1.4 `src/app/command/view-command-port.ts` 与 `src/app/main.ts`：`surfaceBodyHeight` 改为 `(rows, surface) => number`，页面返回整屏预算，面板沿用 footer 预算
- [x] 1.5 测试：`test/render/resume-surface-preview.test.js` 覆盖单行/折行、宽字符、行数与上界；`test/render-fullscreen/resume-page.test.js` 用 `surfaceScrollMetrics(presentation: 'page')` 与页面切片对拍，并断言 chrome 行常量与页面行号一致

## 2. 页面框架

- [x] 2.1 新增 `src/render-fullscreen/surfaces/page.ts`（页面行常量与布局构造）与 `src/render/footer/page-columns.ts`（页边距分档 3/2/1、左栏 25–39、极小终端判定）；预览正文宽度跟随右栏，不设固定上限
- [x] 2.2 新增 `src/render-fullscreen/surfaces/index.ts`：`resolvePageSurfaceRenderer(kind)` 分派表，未命中返回 null 交给既有面板渲染器
- [x] 2.3 `src/render-fullscreen/frame-layout.ts`：页面态把 `windowRows` 设为 0、footer 吃满 `rows`，跳过 `calculateFooterMaxLines` 预留、首行槽位与 composer surface；帧高仍恒为 `rows`
- [x] 2.4 `src/render-fullscreen/app-renderer.ts`：页面态把视口偏移归零、不发布会话窗口选区与滚轮区域、不重钳制无窗口视口
- [x] 2.5 测试：页面占满整帧、关闭后恢复会话与 footer、页面态区域集合只含页面自身区域、`windowRows = 0` 时滚动与选区不产生写入

## 3. `/resume` 页面渲染器

- [x] 3.1 新增 `src/render-fullscreen/surfaces/resume-page.ts`：页眉（产品名 + `/resume`、右侧 cwd 可省略）、标题与会话计数、上下分隔线、键位行
- [x] 3.2 左栏：按 `group` 分组、组间空行、选中项 `▌` + 焦点态 active 背景与高亮文本、以选中项为中心的窗口与溢出提示
- [x] 3.3 右栏：会话标题、`selectedMeta`、折行记录与悬挂缩进、记录间空行、可见行区间与总行数指示、loading/error/空态中文文案
- [x] 3.4 窄屏（<82 列）收单栏并按焦点切换；`<30` 列或 `<14` 行退化为单行尺寸提示（14 行是「外壳 + 一行主体」的下限）
- [x] 3.5 页面区域：会话行 `clickCandidates`（footer 相对行，仅可见项）、预览列滚轮区域；不发布会话窗口区域
- [x] 3.6 测试：宽/窄/矮三种尺寸快照、分组与窗口平移、行号区间、空/失败态、区域坐标与命中范围、宽度不越界

## 4. 删除确认页面化

- [x] 4.1 `src/render-fullscreen/surfaces/confirm-page.ts`：以页面呈现 `confirm` surface（页面标题、正文行、确认/返回提示），沿用共享页面外壳
- [x] 4.2 确认页只列出该状态可用的键位，`Esc` 与 `Enter` 的语义与 inline 面板一致
- [x] 4.3 测试：确认页内容与 inline 一致（标题、目标、更新时间、不可恢复提示、失败原因）、提示不出现浏览态动作

## 5. command 层

- [x] 5.1 `src/commands/session/session-browser.ts`：为每个候选会话计算 `group` 标签（今天 / 昨天 / 更早）并写入 `ResumeCommandSurfaceSession`；只新增数据字段，不改选中与预览流程
- [x] 5.2 `src/commands/resume-command-handler.ts`：补 `PageUp` / `PageDown` / `Home` / `End`——预览焦点滚动内容、列表焦点移动选中项一屏或跳首尾，全部经 `CommandViewPort`
- [x] 5.3 测试：列表焦点翻页移动选中项、首尾键跳两端；预览焦点翻页滚动、首尾键落在 0 与上界；两者都不改变对方状态（`test/commands/slash-command.test.js`）
- [x] 5.4 确认 `/reference`、`/copy` 等复用同一浏览器的 surface 不受 `group` 字段影响

## 6. 收尾

- [x] 6.1 `docs/tui-architecture.md`：补整屏页面层（预算、分派、坐标系、与浮层/transcript 的关系）与 `/resume` 页面构成
- [x] 6.2 `npm run typecheck`
- [x] 6.3 `npm test`
- [x] 6.4 `find bin src test scripts -name '*.js' -exec node --check {} \;`
- [x] 6.5 `openspec validate --all --strict` 与 `git diff --check`
- [ ] 6.6 真实终端手工走查：宽/窄/矮终端、Tab 与方向键切焦点、PgUp/PgDn/Home/End、`d` 删除确认与取消、恢复会话、inline 后端回归
