## Why

`@` 文件选择器目前只有一种呈现：inline 的 boxed 双栏面板，和 transcript 共用 footer 的行数预算。100×26 的终端里 `calculateFooterMaxLines(26, 3) = 23`，扣掉首行槽位与 6 行面板外壳后主体只剩 8 行左右——这和 `/resume` 当初迁移到整屏页面的理由是同一个。文件引用是高频动作，进两层目录后左栏就开始翻页，右栏预览基本看不到正文，挑选一个文件这个动作本身反而最费劲。

fullscreen 后端已经具备整屏页面（`windowRows = 0`、页面行吃满整帧）、按 `kind` 的分派、页面预算与滚动上界同源的推导，以及 footer 相对的指针区域。缺的只是把 `file_picker` 接进这条分派，并给它一份页面版式。

## What Changes

- 新增 **fullscreen `@` 文件选择器整屏页面**：把 `file_picker` 纳入页面分派集合（`isPageSurface` / `renderPageSurface` / `pageSurfaceBodyHeight`），fullscreen 下呈现页面标题、绝对路径行、过滤查询行、栏头、双栏主体、已选路径托盘与键位行；首行即标题，不渲染页眉。inline 后端仍走既有 boxed 面板，除面板标题文案本地化（`Paths` → `选择文件`）外输出不变。
- **页面版式复用现有 surface 数据**：右栏标题、元信息与正文直接取自 `previewLines[0]` / `previewLines[1]` / `previewLines.slice(2)`（`previewMode === 'code'` 时沿用语法高亮），左栏状态标记取自 `entries[].selected` / `selectable` / `kind`，托盘取自 `selectedPaths`，过滤行取自 `query`。`FilePickerCommandSurface` 与 `FilePickerController` SHALL NOT 因本变更新增或修改字段。
- **预览投影共享**：页面与 inline 面板共用同一份「preview 正文 → 物理行」投影；新增页面口径的列宽、主体高度与滚动上界推导，`surfaceScrollMetrics` 按 `presentation === 'page'` 取用，避免视图端口钳制的上界与页面实际可见行数错位。
- **页面内的指针与焦点**：只发布当前可见 entry 的点击区域与右栏预览主体的滚轮区域，沿用 `▌` / `●○-` / active 背景的既有焦点与 marker 语言。
- **极小终端降级**：列数或行数不足以容纳页面外壳与至少两行预览正文时，退化为一行的尺寸提示，`Esc` 仍可退出。
- **页面外壳统一去掉页眉**：`/resume`、删除确认与 `@` 文件选择器三个整屏页面都不再渲染「产品名 + 命令面包屑」页眉行，首行直接是页面标题，页眉与其上下空行占用的行全部还给主体；`PageSurfaceRenderOptions` 随之不再需要 `projectName`。inline 面板的标题框与状态行不受影响。
- **保持不变**：文件枚举与懒加载、query 过滤、多选、mention 插入与关闭语义、composer 的 trigger range 处理、除面板标题文案外的 inline 输出、鼠标与输入优先级。

## Capabilities

### New Capabilities

- `fullscreen-file-picker`: fullscreen `@` 文件选择器页面的布局与交互——页面外壳行号、左栏文件列表、右栏预览列、已选路径托盘、过滤查询行、键位提示、页面预算与滚动上界同源、指针与焦点语言、极小终端降级，以及 inline 面板不受影响。

### Modified Capabilities

- `composer-file-picker-context`: 「文件选择器预览与可见布局」现规定 file picker 使用 footer transient surface；改为限定 inline 后端，fullscreen 页面版式由 `fullscreen-file-picker` 承担。
- `terminal-tui-prototype`: 「composer @ 文件选择器临时界面」现规定选择器作为 transient footer surface 渲染；改为限定 inline 后端，fullscreen 后端按整屏页面呈现，输入优先级与懒加载语义保持不变。
- `fullscreen-page-surfaces`: 新增「页面外壳不渲染页眉」要求，把「首行即标题」提升为所有已迁移页面的共同契约。
- `fullscreen-resume-browser`: 「/resume 页面布局」现规定第 2 行显示页眉；去掉页眉后标题上移到首行，栏头与主体的行号随之改变。

## Impact

- 新增：`src/render-fullscreen/surfaces/file-picker-page.ts`（页面渲染器与页面主体高度推导）、`test/render-fullscreen/file-picker-page.test.js`。
- 修改：`src/render-fullscreen/surfaces/index.ts`（`file_picker` 纳入 `isPageSurface` / `renderPageSurface` / `pageSurfaceBodyHeight`；去掉 `projectName`）、`src/render/footer/file-picker-surface.ts`（导出共享正文投影，新增页面列宽、主体高度与滚动上界推导；面板渲染路径不变）、`src/render/footer/surface-metrics.ts`（`file_picker` 按呈现方式分派上界）、`src/render-fullscreen/surfaces/page.ts`（页眉常量移除，标题上移到首行）、`src/render-fullscreen/surfaces/{resume,confirm}-page.ts` 与 `src/render/footer/resume-surface/preview.ts`（页眉删除、页面外壳行数与主体高度同步）、`src/render-fullscreen/frame-layout.ts`（不再向页面传 `projectName`）、`src/app/modal/file-picker-controller.ts`（仅 `surface.title` 由 `Paths` 改为 `选择文件`，inline 面板标题随之本地化）。
- 不改：`src/types/command/surface.ts`（surface 数据模型）、`src/app/main.ts` 与 `view-command-port`（页面预算来源已按 surface 推导，接入后自动生效）、除面板标题文案外的 inline 渲染输出、配置 schema、provider 请求与 `--once`。
