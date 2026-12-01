## Why

`/agents` 在 fullscreen 后端仍复用 inline 的圆角卡片：边框、`[标签]` 方括号 Tab、九行左右的正文预算把来源列表与选中项摘要压在同一张小卡片里，与会话窗口争夺有限高度；同一份信息在 `/config`、`/resume`、`/usage` 等已经迁移的页面上却能铺开成整屏两栏。`agents-fullscreen-demo.js` 已验证更适合全屏的形态：标题 + 来源 Tab strip + 规则线 + 主从双栏 + 键位行，详情、表单、子页面共用同一外壳。

本轮只迁移呈现方式，不改变任何管理语义：范围切换、Enter 驱动的分层导航、Tools/Skills 多选、全局启停草稿、确认页默认取消、字段行内编辑、instructions 编辑器、错误与反馈文案全部保持现状。

## What Changes

- **`agents` surface 在 fullscreen 走整屏页面**：通过既有 `isPageSurface` / `renderPageSurface` / `pageSurfaceBodyHeight` 三处注册完成迁移，页面占满终端全部行数，不保留会话窗口、composer、status line 与 footer 首行槽位。surface 数据与 command handler 零改动。
- **页面外壳**：首行标题（直接使用 surface 提供的层级标题，列表层级右侧追加范围统计）、来源 Tab strip（仅列表层级）、上分隔线、空行、栏头、主体、下分隔线、末行键位提示。Tab strip 用 `selectionBackground` 整块高亮当前范围，取代 inline 卡片的 `[标签]` 方括号。
- **列表层级主从双栏**：左栏 Agent 窗口 + 焦点项计数，右栏当前选中项摘要；宽度不足时改为上下堆叠，与 inline 卡片同一份投影。
- **详情、表单、子页面共用同一外壳**：`detail` / `form` / `tools` / `skills` / `confirm` 走页面版焦点窗口 + `group` 分区标题；`instructions` 与 `name`/`description` 行内编辑在页面上投射真实终端光标。
- **共享行原语下沉**：把 `render/footer/agents-surface.ts` 拆成 `agents-surface/{renderer,body,rows,summary,status,editor,text}.ts`，inline 卡片与页面渲染器共用行绘制、摘要投影与编辑器视窗，避免两套排版漂移。
- **键位提示复用共享来源**：页面末行继续渲染 `surfaceHint(surface)` 的 `agents` 分支，不复制 demo 的键位文案。
- **不采纳 demo 的其余差异**：不实现 Esc 后的「虚化预览页」、不新增底部状态栏行、不把表单字段改成独立 picker 页（保留现有 `←/→` 行内循环）。
- **本轮不做鼠标**：页面不发布 `clickCandidates` / `wheelCandidates`，`AgentsCommandHandler` 不新增 `handlePointer` / `handleWheel`；指针支持列为后续增量。
- **inline 完全不变**：inline 后端继续渲染现有 `/agents` 卡片，可见输出逐字节不变，由 `surface-golden` 快照守护。

## Capabilities

### New Capabilities

- `fullscreen-agents-page`: fullscreen `/agents` 整屏页面 —— 页面分派与外壳、来源 Tab strip、列表主从双栏与摘要、详情/表单/子页面的行投影与真实光标、页面预算与极小终端降级、键位提示来源，以及「视觉迁移不改变管理交互语义」的约束。

### Modified Capabilities

- `agents-command`: 把「列表与选中项摘要使用响应式信息层级」的布局约束分成 inline 面板与 fullscreen 整屏页面两种呈现，明确页面复用同一份条目集合、选中标识与摘要数据，屏幕模式仍由渲染后端统一管理。

## Impact

- 新增：`src/render/footer/agents-surface/{body,rows,summary,status,editor,text}.ts`、`src/render-fullscreen/pages/agents-page.ts`、`test/render-fullscreen/agents-page.test.js`。
- 修改：`src/render/footer/agents-surface.ts` → `src/render/footer/agents-surface/renderer.ts`（纯搬移）、`src/render/footer/command-surfaces.ts`（import 路径）、`src/render-fullscreen/pages/index.ts`（`isPageSurface` / `pageSurfaceBodyHeight` / `renderPageSurface` 三处注册）、`test/render/agents-surface.test.js`（require 路径）、`docs/tui-architecture.md`。
- 不修改：`src/commands/agents-command-handler.ts`、`src/types/command/agents-surface.ts`、`src/render/footer/surface-hints.ts`、`src/app/ui/{fullscreen,inline}.ts`、`src/app/command/*`、Agent 管理存储与写入路径、`surface-golden` 快照。
