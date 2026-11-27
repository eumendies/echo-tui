## 1. 共享投影与页面口径推导

- [x] 1.1 `src/render/footer/file-picker-surface.ts` 导出 `createPreviewBodyRows`（当前私有），面板渲染路径与输出保持不变
- [x] 1.2 新增并导出 `filePickerPagePreviewWidth(columns)`：按 `calculatePageColumns` 取预览列宽（分栏取右栏、单栏取内容宽度）
- [x] 1.3 新增并导出 `filePickerPagePreviewHeight(rows, hasNotice)`：`rows - 13`（有 notice 时 `rows - 14`），并导出对应 chrome 行常量供页面渲染器共用
- [x] 1.4 新增并导出 `calculateFilePickerPagePreviewMaxScroll(surface, width, bodyHeight, theme?)`，与页面渲染器使用同一份正文投影
- [x] 1.5 `src/render/footer/surface-metrics.ts`：`file_picker` 分支按 `viewport.presentation === 'page'` 选择页面口径上界与 `windowSize`；面板分支保持原样
- [x] 1.6 测试：页面测试文件覆盖宽度分档、notice 增减一行、上界与投影行数一致；既有面板用例零改动通过

## 2. 接入页面分派

- [x] 2.1 `src/render-fullscreen/surfaces/index.ts`：`isPageSurface` 纳入 `file_picker`，`renderPageSurface` 增加 `case 'file_picker'`，`pageSurfaceBodyHeight` 返回 `filePickerPagePreviewHeight(...)`
- [x] 2.2 确认 `src/app/main.ts` 的 `usesPagePresentation` 与 `src/app/command/view-command-port.ts` 无需改动即按页面口径提供预算与 `presentation`
- [x] 2.3 测试：`test/render-fullscreen/page-frame.test.js` 的分派一致性用例覆盖 `file_picker`；新增整帧断言 `windowRows === 0`、页面区域按 footer 相对行发布、不发布 transcript 区域

## 3. 页面渲染器

- [x] 3.1 新增 `src/render-fullscreen/surfaces/file-picker-page.ts`：本页行号常量、`Array(rows).fill('')` 填充与 `createPageLayout` 组装，复用 `page.ts` 的 `ROW_HEADER` / `ROW_TITLE` / `pageKeyHint`，并把栏头与双栏拼接抽成 `pageHeading` / `pageAlignRow` / `pageJoinColumns` 供两个页面渲染器共用
- [x] 3.2 标题行：首行即 `surface.title`，不渲染页眉与前置空行（`@` 不是 slash 命令，没有面包屑可展示）
- [x] 3.3 路径行：`路径` + 绝对 `currentDir`，超宽保留尾部（页面本地 `clampPlainTextKeepEnd`），左侧 `…` 前导省略
- [x] 3.4 过滤查询行：`@` + `query`，为空时显示占位说明与块状光标 `▏`；查询超宽保留尾部
- [x] 3.5 栏头：左 `▌文件` + 选中序号/总数，右 `预览` + 可见行区间；`pageJoinColumns` 竖线分隔
- [x] 3.6 左栏列表：`▌`/`●○-`/名称/右对齐类型标签，窗口中置选中项，溢出显示 `↑/↓ N 更多`，空列表显示 `surface.notice` 或中性说明
- [x] 3.7 右栏预览：`previewLines[0]` 标题、`previewLines[1]` 元信息、`slice(2)` 正文（code 高亮），按 `view.scroll` 切片
- [x] 3.8 已选托盘：`● 已选 N` + 尽可能多的路径 + `+N`；空态 `○ 未多选`；整行不越界
- [x] 3.9 notice 行（`rows - 4`）与下分隔线、托盘、键位行位置；notice 非空时正文少一行，空列表时改由左栏说明承担
- [x] 3.10 键位提示：`Enter 插入` / `Space 多选` / `↑↓ 移动` / `→/Tab` 预览或进入目录 / `←` 上级 / `Esc` 取消，按宽度逐级收起
- [x] 3.11 窄屏（`split === false`）按 `view.focusedPane` 单栏显示；列数 `< 30` 或行数 `< 15` 退化为 `Resize terminal · Esc`

## 4. 指针区域

- [x] 4.1 左栏每个可见条目发布 `file_picker_entry` 点击候选（`rowStart === rowEnd`，列区间含页边距），`↑/↓ N 更多` 行不发布
- [x] 4.2 右栏预览正文行发布 `secondary` 滚轮候选；窄屏单栏且焦点在列表时 SHALL NOT 发布
- [x] 4.3 测试：`test/render-fullscreen/file-picker-page.test.js` 断言区域行号落在可见条目上、滚轮列区间在预览列内、单栏无滚轮区域

## 5. 页面渲染测试

- [x] 5.1 外壳行号：标题第 1 行、路径第 2 行、规则第 3 行、查询第 4 行、栏头第 6 行、下规则 `rows - 3`、托盘 `rows - 2`、键位 `rows - 1`
- [x] 5.2 帧长恒等于 `rows`，任一渲染行 `displayWidth <= safeRenderWidth(width)`
- [x] 5.3 列表状态与类型标签（目录 `/` 结尾、`●○-`）与溢出提示
- [x] 5.4 预览标题/元信息/正文/行号区间；code 与 text 两种模式；空正文与说明文案
- [x] 5.5 托盘已选与空态、`+N` 溢出
- [x] 5.6 窄屏单栏按焦点切换；`< 30` 列或 `< 15` 行退化提示
- [x] 5.7 chrome 常量自洽：页面本地正文末行 `rows - 4`（有 notice 时 `rows - 5`）减去预览正文首行加 1 等于 `filePickerPagePreviewHeight(rows, hasNotice)`；不复用 `page.ts` 的 `rowBodyBottom`（它假设底部只有规则与键位两行）
- [x] 5.8 滚动上界对拍：`surfaceScrollMetrics(..., presentation: 'page')` 的 `maxScroll` 滚到底后末行是最后一条正文行，越界偏移被钳制为同一输出

## 6. 收尾

- [x] 6.1 `docs/tui-architecture.md`：补文件选择器页面在页面分派中的位置与页面主体高度来源
- [x] 6.2 `npm run typecheck`
- [x] 6.3 `npm test`
- [x] 6.4 `find bin src test scripts -name '*.js' -exec node --check {} \;`
- [x] 6.5 `openspec validate --all --strict` 与 `git diff --check`
- [ ] 6.6 真实终端手工走查：fullscreen 下 `@` 打开/过滤/进入目录/返回上级/多选/插入/Esc，宽窄与矮终端，鼠标 hover 与点击、右栏滚轮；inline 面板回归

## 7. 页面外壳去掉页眉

- [x] 7.1 `src/render-fullscreen/surfaces/page.ts`：删除 `ROW_HEADER`，行常量整体上移（标题 0、上规则 1、栏头 3、主体 5、预览元信息 6、预览正文 8）；`PageSurfaceRenderOptions` 去掉 `projectName`
- [x] 7.2 `src/render-fullscreen/surfaces/resume-page.ts`：删除页眉行与 `renderHeader`，标题上移到首行
- [x] 7.3 `src/render-fullscreen/surfaces/confirm-page.ts`：删除页眉行，标题上移到首行
- [x] 7.4 `src/render/footer/resume-surface/preview.ts`：`RESUME_PAGE_CHROME_ROWS` 13 → 10，页面主体高度与滚动上界同步
- [x] 7.5 `src/render-fullscreen/surfaces/index.ts` 与 `frame-layout.ts`：不再向页面传递 `projectName`
- [x] 7.6 测试：`resume-page` / `confirm-page` / `resume-surface-preview` 更新行号与主体高度断言，并断言页面不再出现产品名行

## 8. review 修正

- [x] 8.1 proposal / design 统一措辞：inline 面板输出「除标题文案本地化外」逐字节不变；把 `file-picker-controller.ts` 从「不改」移入「修改」并说明只改 `surface.title`；`design.md` 的 `Paths` 括注同步
- [x] 8.2 规范同步：`fullscreen-file-picker` 的「inline 面板不受影响」允许标题文案差异，页面预算要求补「notice 是否独占一行」的同源判据与空列表例外
- [x] 8.3 `file-picker-surface.ts` 导出 `filePickerPageHasNotice(surface)`，`surfaces/index.ts` 与页面渲染器共用，去掉重复谓词
- [x] 8.4 `BOTTOM_ROWS` 注释改为按 `bodyBottom = rows - BOTTOM_ROWS` 描述
- [x] 8.5 页面内行号常量改用 `PICKER_ROW_*` 前缀，避免与 `page.ts` 的同名异值常量混淆
- [x] 8.6 列表行 gap 下限改为 0 并注释真实不变量；修复 `createPreviewBodyRows` 的历史缩进错乱
- [x] 8.7 测试：`file-picker-controller` 补 `surface.title` 断言，钉住 inline 面板唯一可见变化
