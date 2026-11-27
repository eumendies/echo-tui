## Context

四块现状决定了这次改动的形状：

1. **所有 command surface 都进 footer**。`frame-layout.ts` 无条件调 `renderCommandSurface(...)`，预算来自 `calculateFooterMaxLines(rows, MIN_TRANSCRIPT_ROWS)`，并额外给首行槽位留一行。`/resume` 面板因此只能在 26 行终端里拿到 8 行主体。
2. **整帧合成天然支持零窗口**。`composeFullscreenFrame(windowLines, layout)` 只是「窗口切片 + footer 行」，帧长恒为 `rows`；`app-renderer` 的窗口区域与滚轮区域在 `windowRows = 0` 时本就不会发布（`resolveTranscriptHitArea` 要求窗口有高度）。
3. **滚动上界由视图端口统一钳制**。`view-command-port` 用 `surfaceBodyHeight(rows)` + `surfaceScrollMetrics(surface, viewport)` 计算上界，handler 只表达意图。页面化后「可用高度」的来源要按 surface 区分，否则 handler 钳制的上界与页面实际可视行数不一致。
4. **预览投影已经有两份口径**。面板把每条 record 压成单行摘要（`projectPreviewRows`），页面需要折行 + 悬挂缩进；而上界计算又必须与投影同源。

## Goals / Non-Goals

**Goals**

- 一条可在 fullscreen 独占整屏的 surface 呈现路径，`/resume` 是第一个使用者。
- 页面预算、投影与滚动上界同源，滚动到底不早停、不越界。
- `src/commands/` 不感知渲染后端；inline 的 `/resume` 面板输出逐字节不变。
- 页面在宽、窄、矮终端下都有确定的降级，且不越过安全渲染宽度。

**Non-Goals**

- 不迁移 `/copy`、`/diff`、文件选择器、`/reference`、`/mcp` 等其余 surface（底座复用留待后续变更）。
- 不改 `/resume` 的候选枚举、预览懒加载、缓存与删除持久化语义。
- 不做页面内搜索、标题编辑、会话重命名，也不做整屏页面的鼠标标题栏交互。
- 不改 inline 后端的任何可见输出。

## Decisions

### D1. 整屏页面 = `windowRows = 0` + footer 吃满整帧

不新增"页面合成器"，也不给 `composeFullscreenFrame` 加分支：页面渲染器返回 `rows` 行 `FooterLayout`，帧布局把 `windowRows` 设为 0，`composeFullscreenFrame` 的窗口切片自然为空，帧 = 页面行。附带收益：窗口选区、视口滚轮、拖选自动失效，不需要新开关。

页面态要显式跳过的三件事：`calculateFooterMaxLines` 的 `MIN_TRANSCRIPT_ROWS` 预留、footer 首行槽位（`renderScrollBottomSlot`，回看态无关）、composer surface 渲染。

`app-renderer` 需要两处配合：页面态把视口偏移视为 0（`clampViewport` 在 `windowRows = 0` 时会算出非零上界，不能让它把偏移留在中间），以及页面态不发布会话窗口的选区与滚轮区域。

### D2. 渲染分派按 kind，handler 不感知后端

`render-fullscreen/surfaces/` 提供 `resolvePageSurfaceRenderer(kind)`：命中则用页面渲染器，未命中回落到既有 `renderCommandSurface`。分派键是 `CommandSurface.kind`，不是"页面/面板"开关，也不是 surface 上的字段——surface 数据不携带呈现方式，inline 与 fullscreen 各自决定怎么画。

这条约束来自 `command-surface-view-model` 的「视图布局变更不得要求修改 command handler」：页面化是纯布局决策，`src/commands/` 不应出现 `presentation`、终端尺寸或后端判断。

### D3. 页面预算与滚动上界同源

`view-command-port` 的 `surfaceBodyHeight` 从 `(rows) => number` 改为 `(rows, surface) => number`：面板沿用现有 footer 预算，页面返回 `rows - 页面固定外壳行数`。`surfaceScrollMetrics` 的 resume 分支按同一份规则取"内容区高度"，并用同一份投影计算 `maxScroll`。

handler 仍然只调 `scrollContent` / `scrollContentByPage` / `scrollContentToEdge`，不读尺寸。`scrollContentByPage` 用的 `windowSize` 因此自动等于页面主体高度。

### D4. 预览投影抽成两个后端共用的纯计算

面板与页面的差别只在「一条 record 投影成几行」：

```ts
// src/render/footer/resume-surface/preview.ts
export function projectResumePreviewRows(records, options: {width: number; mode: 'single-line' | 'wrapped'}): string[]
export function calculateResumePreviewMaxScroll(records, options: {width: number; height: number; mode: ...}): number
```

两份渲染器与 `surface-metrics` 都从这里取行数与上界，SHALL NOT 各自重算。

**为什么放 `src/render/footer/`**：这里不是重犯 `line-slice.ts` 的错误。判断标准是消费者数量与输出目标假设——`line-slice` 只有 fullscreen 一个消费者，所以挪进了 `render-fullscreen/`；本模块同时被 inline 面板、fullscreen 页面和 app 层视图端口消费，且只做文本投影、不碰终端，符合该目录「两个后端共用的纯计算底座」的准入条件。

### D5. 删除确认保留独立 `confirm` surface，只做页面化渲染

demo 把删除确认画在 `/resume` 页面里，但**不**把确认态塞进 `ResumeCommandSurface`。理由：`resume-session-browser-performance` 现成的「删除前切换到独立确认 surface」条款、以及「取消后恢复焦点与预览滚动」的语义都与 handler 绑定；把确认态塞回 resume 会让 handler 需要知道后端（inline 仍用独立 surface），并直接违反 D2。

页面化后的差异只有页眉：demo 的确认页保留 `/resume` 面包屑，通用页面确认页显示 `删除会话` 作为页面标题，正文（目标标题、更新时间、不可恢复提示、失败原因）与键位提示保持一致。这是刻意的取舍——用一条通用的确认页面换来 `src/commands/` 的零改动。

### D6. 分组标签由 command 层计算

`ResumeCommandSurfaceSession` 增加 `group: string`（`今天` / `昨天` / `更早` 之类的可读标签），由 `createSessionBrowserSurface` 依据 `updatedAt` 计算。渲染层不解析时间、不读本地时区，只按相邻 `group` 变化插入分组行与空行。

### D7. 分页与首尾键位

`CommandViewPort` 已提供 `scrollContentByPage` / `scrollContentToEdge`，`/usage`、`/status` 已在用。`/resume` 补 `PageUp` / `PageDown` / `Home` / `End`：焦点在预览时滚动内容，焦点在列表时移动选中项到首/尾（`PageUp/PageDown` 在列表上按一屏移动选中项，与列表窗口一致）。

### D8. 页面几何与降级

- 页眉在第 2 行，标题与计数在第 4 行，分隔线在第 5 行，末两行分别为分隔线与键位提示，其余为双栏主体。
- 页边距：安全宽度 ≥70 用 3 列，≥45 用 2 列，其余 1 列；预览正文跟随右栏宽度（只留 2 列悬挂缩进），不设固定列宽上限——栏位本身就是排版预算，再钉一个上限会在宽终端右栏留下大片空白。
- 宽度 ≥82 分双栏（左栏 32%，25–39 列）；不足 82 收单栏，按焦点在列表/预览之间切换（+`│` 分隔列消失）。
- 列数 <30 或行数 <14：整页只显示一行 `Resize terminal · Esc`，仍可退出（14 行是「外壳 + 一行主体」的下限）。
- 主体高度不足时优先保住标题与列表，预览至少保留一行。

### D9. 坐标系沿用 footer 相对行

页面即整屏，`footerTopRow = 1`，现有 `stampFooterRegions`、`clickCandidates`（footer 相对行）与 `pointer-router` 的归一化原样适用，不需要为页面引入 `screen` 坐标或第二套换算。会话行 hit region 只覆盖可见的语义行，预览列的滚轮区域限定在页面主体列区间。

## Risks / Trade-offs

- [风险] `windowRows = 0` 时 `clampViewport` 仍按 `max(1, windowRows)` 推导上界，可能把视口留在中间位置 → 页面态显式归零，并加断言测试。
- [风险] 页面渲染器行数不足会让帧底部留白或错位 → 渲染器自己 `Array(rows).fill('')` 填满，帧布局只做裁剪、不做补齐。
- [风险] 上界与折行投影不同源会导致滚到底后仍有内容不可见 → D4 的单点实现 + 表格驱动测试（宽度、记录长度、跨行数）。
- [权衡] 删除确认页没有 `/resume` 面包屑 → 换取 `src/commands/` 零改动与 inline 行为不变。
- [权衡] 页面态菜单不可达、通知被冻结 → 与 `notice-delivery` 现成的「命令会话接管时冻结」一致，不额外加规则。
- [风险] 超宽终端里标题与计数左右对齐需要 `displayWidth` 口径一致 → 复用 `padVisibleText` / `clampPlainText`，不引入新的宽度实现。

## Migration Plan

- 无数据迁移、无配置变更。inline 输出逐字节不变，可作为回归基线。
- 顺序：先抽共享投影（inline 面板行为不变），再落页面框架与分派，最后接 `/resume` 页面与键位；每步都能独立跑通测试。
- 回滚：删除 `render-fullscreen/surfaces/` 的分派条目即回到面板渲染，不需要动 command 层。

## Open Questions

- 其余 surface（`/copy`、`/diff`、文件选择器、`/reference`）的页面化顺序与本变更无关，留待后续变更。
- 页面是否需要在超宽终端做成三栏（列表 / 预览 / 元数据）——本变更不做。
