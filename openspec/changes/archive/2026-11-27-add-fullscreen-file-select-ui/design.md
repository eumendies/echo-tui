## Context

四条现状决定了这次改动的形状：

1. **页面机制已经就位**。`render-fullscreen/surfaces/index.ts` 已提供 `isPageSurface` / `renderPageSurface` / `pageSurfaceBodyHeight` 三处分派点，`frame-layout.ts` 在页面命中时把 `windowRows` 置 0、跳过首行槽位与浮层，`app-renderer.ts` 在无窗口时归零视口且不发布会话窗口区域。`file_picker` 只需要接进去，不需要新的呈现机制。
2. **预算来源已经按 surface 推导**。`main.ts` 的 `usesPagePresentation` 与 `view-command-port` 的 `surfaceBodyHeight(rows, surface)` / `surfacePresentation(surface)` 都以 `isPageSurface` 为准，加入 `file_picker` 后控制器拿到的可用高度与 `presentation` 自动切到页面口径，`FilePickerController` 一行不用改。
3. **surface 已经带齐页面需要的全部文本**。`previewLines` 是「标题行 + 元信息行 + 正文行」的有界三段结构（正文行带 `N ` 行号前缀），`entries[]` 带 `kind` / `selectable` / `selected`，另有 `query`、`selectedPaths`、`currentDir`、`notice`。面板渲染器已经在 `parsePreviewLine` 里消费这套格式，页面可以沿用同一口径。
4. **面板路径有回归基线**。`test/render/footer.test.js`、`surface-golden.test.js`、`footer-wheel-regions.test.js`、`app/file-picker-controller.test.js` 都断言 inline 面板的输出与区域。页面化必须让这些用例零改动通过。

## Goals / Non-Goals

**Goals**

- fullscreen 下 `@` 文件选择器以整屏页面呈现，布局对齐 `file-select-fullscreen-demo.js`：标题、绝对路径、过滤查询行、栏头、双栏主体、已选托盘、键位行（不渲染页眉行）。
- 页面预算、预览投影与滚动上界同源：视图端口钳制的上界等于页面实际可滚行数，滚到底不早停、不越界。
- 零改动接进既有分派：不改 surface 数据模型、不改 `FilePickerController`、不改 `src/commands/` 与 `src/app/main.ts`。
- 除面板标题文案本地化外，inline 面板输出逐字节不变，可作为回归基线。

**Non-Goals**

- 不做 demo 里「目录子项列表预览」与「每项 代码/文本 细分标签」——两者都需要 controller 额外读盘或新增字段，超出「只用现有数据」的范围。
- 不做页面内的 `PageUp` / `PageDown` / `Home` / `End`：`FilePickerController` 当前不消费这些事件，本变更不扩展键位语义。
- 不做页面内搜索、标题编辑或页眉化的产品标识（页面已无页眉，产品名只在 banner 与状态行出现）。
- 不改文件枚举、懒加载、query 过滤、多选与 mention 插入的任何语义。

## Decisions

### D1. 接入既有页面分派，不新增呈现机制

`file_picker` 加入 `isPageSurface`，`renderPageSurface` 增加 `case 'file_picker'`，`pageSurfaceBodyHeight` 返回页面预览主体高度。fullscreen 后端因此自动把 `windowRows` 置 0、跳过首行槽位与浮层、不发布会话窗口区域。

**为什么不新增页面合成器**：`composeFullscreenFrame` 只做「窗口切片 + footer 行」，`windowRows = 0` 时窗口切片天然为空，帧长仍恒为 `rows`。新增分支只会多一条需要维护的等价路径，也和 `fullscreen-page-surfaces` 已归档的契约冲突。

### D2. 页面行号用局部常量，不复用 `page.ts` 的行常量与 helper

`page.ts` 的行常量假设顶部是「空行 + 页眉 + 空行」、底部只有「规则 + 键位」两行。文件选择器页首行就是标题（没有页眉），且在规则与键位之间还有一行已选托盘，顶部又多了路径行与查询行。直接复用会把「托盘算成正文」「正文压到规则上」或浪费三行在页眉上。因此在 `file-picker-page.ts` 内定义本页行号，只复用 `page.ts` 的 `createPageLayout`、`pageKeyHint`、`pageHeading`、`pageAlignRow`、`pageJoinColumns`、`rowHints`。

0-based 行号：

| 行 | 内容 | 行 | 内容 |
| --- | --- | --- | --- |
| 0 | 页面标题 `surface.title`（无页眉、无前置空行） | 5 | 栏头 `▌文件 …/N` 与 `预览 i–j/K 行` |
| 1 | `路径  <绝对 currentDir>`，超宽保留尾部 | 6 | 空行 |
| 2 | 上分隔线 | 7 | 列表首行 ｜ 预览标题 `previewLines[0]` |
| 3 | `@ query ▏` 或占位提示 | 8 | 列表续行 ｜ 预览元信息 `previewLines[1]` |
| 4 | 空行 | 9 | 空行 ｜ 空行 |
| | | 10 | 列表续行 ｜ 预览正文首行 |

底部：`rows-4` 为正文末行（有 notice 时下移到 `rows-5`，notice 占 `rows-4`），`rows-3` 分隔线，`rows-2` 已选托盘，`rows-1` 键位提示。

由此得到两个高度，彼此独立、都由行号直接推导：

- 列表主体高 = `rows - 10`（有 notice 时 `rows - 11`）
- 预览正文高 = `rows - 13`（有 notice 时 `rows - 14`）；它同时是 `pageSurfaceBodyHeight` 的返回值与滚动上界的分母

**为什么列表与预览正文不等高**：预览列在正文之前固定占用标题、元信息、空行三行，而列表从第 7 行就开始铺条目。让两个 pane 各自用真实可用行数，比强行对齐多留出三行空间，也更贴近 demo。

**为什么删掉页眉**：`@` 不是 slash 命令，没有可展示的命令面包屑，产品名单独一行只是在重复预算；标题行已经能回答「这是哪个界面」，删掉这三行（页眉 + 上下空行）把空间还给主体。

### D3. 全部数据取自现有 surface 字段

| 页面元素 | 来源 |
| --- | --- |
| 页面标题 | `surface.title`（由 controller 给出，当前为 `选择文件`） |
| 路径行 | `surface.currentDir`（绝对值） |
| 过滤行 | `surface.query`；为空时显示占位提示与块状光标 `▏` |
| 左栏标记 | `entries[].selected ? '●' : selectable ? '○' : '-'`（与面板同口径） |
| 左栏类型标签 | `entries[].kind` → 目录 / 文本 / PDF / 图片 / 不支持 |
| 右栏标题、元信息、正文 | `previewLines[0]` / `previewLines[1]` / `previewLines.slice(2)` |
| 右栏正文高亮 | `previewMode === 'code'` 时沿用 `highlightCodeBlock` |
| 托盘 | `selectedPaths`（数量 + 可容纳路径 + `+N`） |
| 提示行 | `surface.notice`（放到底部规则上方） |

`previewLines` 的三段结构是渲染层与控制器之间的既有契约，页面与面板都从 `slice(2)` 开始取正文，因此「标题 / 元信息」不会重复出现在正文里。

**为什么不扩展 surface**：给 entry 加 `code` 标记、给目录加子项预览都需要 controller 读盘或新增字段，会把一次纯呈现迁移变成数据模型变更，并顺带影响 inline 面板与既有 fixture。这些需求记在 Open Questions。

### D4. 正文投影与滚动上界共用一份实现

`src/render/footer/file-picker-surface.ts` 导出 `createPreviewBodyRows`（今天的私有函数），并新增页面口径的三个导出：

```ts
export function filePickerPagePreviewWidth(columns: number): number
export function filePickerPagePreviewHeight(rows: number, hasNotice: boolean): number
export function calculateFilePickerPagePreviewMaxScroll(surface, width, bodyHeight, theme?): number
```

`surfaceScrollMetrics` 的 `file_picker` 分支按 `viewport.presentation === 'page'` 选择页面口径，`view-command-port` 用同一份 `pageSurfaceBodyHeight` 提供 `bodyHeight`。

**为什么放在 `src/render/footer/`**：这与 `resume-surface/preview.ts` 的定位一致——同时被 inline 面板、fullscreen 页面与 app 层视图端口消费，只做文本投影与列宽推导，不碰终端输出。放在 `render-fullscreen/` 会让视图端口反过来依赖渲染后端。

### D5. notice 放在底部规则上方，正文少一行

与 `/resume` 页一致：`surface.notice` 非空时占 `rows-4`，正文末行随之收到 `rows-5`，两个高度各减 1。这样规则、托盘、键位三行位置稳定，唯一变化的是正文容量，而容量变化会被视图端口按同一份推导重新钳制。

**替代方案**：用 notice 顶替托盘行（正文行数恒定）。否决理由是与 `/resume` 的分工不一致，且提示出现时看不到已选摘要。

### D6. 路径行显示绝对 `currentDir`，超宽保留尾部

`surface.currentDir` 是 `path.join(cwd, 相对目录)` 的绝对值，渲染层不掌握 cwd，无法反推 `echo-tui / src / render` 这样的面包屑。页面因此直接显示绝对路径，超出宽度时保留末尾（最深目录可见）并加前导省略号，实现为页面本地的 `clampPlainTextKeepEnd`。

**代价**：demo 的面包屑更短好看。**理由**：不改 surface、不臆测 cwd，且绝对路径本身对「我在哪」更准确。

### D7. 指针区域只覆盖可见语义项

- 左栏：每个当前可见 entry 发布一个 `file_picker_entry` 点击候选，`rowStart == rowEnd`，列区间为该栏在页面内的实际左右边界（含页边距）。
- 右栏：预览正文行区间发布一个 `secondary` 滚轮候选；窄屏单栏且焦点在列表时不发布。
- 复用 `stampFooterRegions`，行坐标仍为 footer 相对行（页面态 `footerTopRow = 1`），不需要第二套坐标换算。

溢出顶替的那一行（`↑/↓ N 更多`）不发布点击候选，与 `/resume` 的降级口径一致。

### D8. 极小终端与窄屏降级

- 列数 `< 30` 或行数 `< 15`：整页退化为一行 `Resize terminal · Esc`，`Esc` 仍可关闭选择器。15 = 13 行固定外壳 + 2 行预览正文。
- 安全宽度不足以分栏（`calculatePageColumns().split === false`）：按焦点单栏显示列表或预览，与 `/resume` 页同策略；此时不发布预览滚轮区域。
- 列表条目不足一屏时不留滚动条或占位提示；溢出时首/末行换成 `↑ N 更多` / `↓ N 更多`。
- 托盘行宽不足时逐个尝试路径，剩余以 `+N` 收尾；一个都放不下时退化为单条路径的尾部截断。

### D9. 页面外壳统一去掉页眉，`/resume` 与确认页同步

三个整屏页面（`/resume`、删除确认、`@` 文件选择器）都不再渲染「产品名 + 命令面包屑」页眉行：`page.ts` 删除 `ROW_HEADER` 并把行常量整体上移 3 行（标题 0、上规则 1、栏头 3、主体 5、预览元信息 6、预览正文 8），`RESUME_PAGE_CHROME_ROWS` 由 13 变为 10。

**为什么连确认页一起改**：页眉是页面外壳的一部分，只删一个页面会把「有没有页眉」变成新的不一致。**代价**：确认页失去了 `/resume` 面包屑的来源提示；该页面本来就不携带来源信息（D5 已记录），标题行仍然说明动作。**顺带收益**：`PageSurfaceRenderOptions.projectName` 失去唯一消费者，随之删除；`/resume` 页此前因 `commandSurface` 活跃时 `statusLine` 为空而根本渲染不出项目名的问题一并消失。

## Risks / Trade-offs

- [风险] 页面正文高度与视图端口上界各算一套，滚到底仍缺行 → 高度只由一处常量推导，测试断言 `rowBodyBottom(rows) - ROW_PREVIEW_BODY + 1 === filePickerPagePreviewHeight(rows)`，并用 `surfaceScrollMetrics(presentation: 'page')` 与页面切片对拍。
- [风险] 复用 `previewLines` 解析时与面板口径分叉（行号前缀、Tab 展开）→ 页面直接调用面板已有的 `createPreviewBodyRows`，不新写折行逻辑。
- [风险] 页面态行数计算错误导致帧底部留白或越界 → 渲染器先 `Array(rows).fill('')` 再按行号填内容，帧布局只裁剪不补齐。
- [风险] 15 行下限在矮终端（如 12 行）上退化为尺寸提示 → 与 `/resume` 的既有降级一致，属可接受行为。
- [权衡] 目录条目在右栏只显示「目录 + 操作提示」而没有子项列表 → 用一次纯呈现迁移换取 controller 与 surface 零改动。
- [权衡] 列表不显示文件大小与逐项代码/文本细分 → 同上；`composer-file-picker-context` 现成的「列表 SHALL NOT 显示文件大小」条款继续成立。
- [风险] 极窄终端上托盘与键位行争抢宽度 → 两者都走逐步降级链，最终只保留主操作与 `Esc`。

## Migration Plan

- 无数据迁移、无配置变更、无新增依赖。
- 顺序：先导出共享投影与页面口径推导（inline 行为不变，先跑既有面板测试），再接分派与页面渲染器，最后补指针区域与测试。
- 回滚：从 `isPageSurface` 与 `renderPageSurface` 的 `file_picker` 分支撤销即可回到面板渲染，`src/app` 与命令层无需改动。

## Open Questions

- 是否给 `FilePickerSurfaceEntry` 增加「代码」细分（页面显示 代码 / 文本），以及是否让目录条目在右栏预览子项。
- ~~是否把 `projectName` 真正接进页面页眉~~ —— 页面已取消页眉行，该问题作废；如果将来需要展示项目名，应放到状态行或标题行。
- 是否为文件选择器页面补 `PageUp` / `PageDown` / `Home` / `End`（需同时扩展 `FilePickerController` 的键位语义）。
