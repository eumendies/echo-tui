## Why

`/resume` 现在是 footer 里的 boxed 双栏面板，能和 transcript 共存，代价是高度被压到极限：100×26 的终端里 `calculateFooterMaxLines(26, 3) = 23`，扣掉首行槽位与 6 行面板外壳后主体只剩 **8 行**。聊到十几条消息的会话，右栏只能看到两三句正文，滚动几下就到底，恢复会话这个动作本身反而最难看清内容。

fullscreen 后端已经有整帧、行缓冲、浮层与指针区域的基础设施，缺的只是「整屏页面」这一种呈现方式。本变更建立该能力，并把 `/resume` 作为第一个迁移到页面的 surface：整屏 26 行里主体能拿到 19 行，并引入分组、预览折行与分页键位。

## What Changes

- 新增 fullscreen **整屏页面**呈现：`windowRows = 0`，页面的逐行内容吃满整帧；不再保留 transcript 窗口、composer、status line、footer 首行槽位与「回到底部」控件。
- 新增 **页面渲染分派**：fullscreen 后端按 surface `kind` 决定走页面渲染器还是既有共享面板渲染器；`src/commands/` SHALL NOT 感知渲染后端，inline 输出完全不变。
- 新增 **`/resume` 整屏页面**：页眉（`echo /resume` + cwd）、标题与计数、上下分隔线、双栏主体、末行键位提示；会话按「今天 / 昨天 / 更早」分组；预览按记录折行并显示行号区间；列表与预览都支持分页与首尾跳转。
- **删除确认页面化**：仍使用既有独立 `confirm` surface，仅改由页面渲染器呈现，`/resume` 的删除状态机与 `src/commands/` 的流程不变。
- **预览投影共享**：面板的单行截断与页面的折行投影共用同一份「记录 → 视觉行」纯计算，视图端口的滚动上界按当前呈现方式取同一份预算，避免 handler 与 renderer 各算一套。
- **保持不变**：inline 的 `/resume` 面板、`/reference`、`/copy`、文件选择器、`diff` 等其余 surface 的呈现与交互；会话 journal、索引、settings sidecar 与删除语义。

## Capabilities

### New Capabilities

- `fullscreen-page-surfaces`: fullscreen 整屏页面的呈现契约——占满整帧、与 transcript/浮层的关系、页面预算与滚动上界同源、按 kind 的渲染分派、页面内的指针坐标系与键位提示、极小终端的降级。
- `fullscreen-resume-browser`: `/resume` 页面的布局与交互——页眉与标题、双栏与窄屏单栏、分组会话列表、折行预览与行号区间、分页与首尾键位、焦点语言与中文文案。

### Modified Capabilities

- `resume-session-browser-performance`: 现有两条布局要求限定为 inline 面板（box 宽度规则与「预览单行投影」），页面路径的宽度、投影与高度规则改由新能力承担。

## Impact

- 新增：`src/render-fullscreen/surfaces/`（页面分派与 `resume` 页面渲染器、`confirm` 页面渲染器）、`src/render/footer/resume-surface/{renderer,preview}.ts`（面板渲染器与两个后端共用的预览投影）、`src/render/footer/page-columns.ts`（页面列宽预算）。
- 修改：`src/render-fullscreen/frame-layout.ts`（页面预算、跳过首行槽位与浮层）、`src/render-fullscreen/app-renderer.ts`（页面态不发布 transcript 区域、不重钳制无窗口视口）、`src/app/command/view-command-port.ts` 与 `src/app/main.ts`（按 surface 推导页面预算）、`src/render/footer/surface-metrics.ts`（预览上界按呈现方式分派）、`src/commands/session/session-browser.ts`（会话分组标签）、`src/commands/resume-command-handler.ts`（分页与首尾键位）、`src/render/footer/resume-surface/renderer.ts`（抽出共享投影）。
- 不涉及：会话 journal 格式、用户配置 schema、provider 请求、`--once`、inline 的可见输出与鼠标行为。
