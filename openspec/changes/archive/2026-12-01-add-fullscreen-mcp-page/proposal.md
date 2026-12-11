## Why

`/mcp` 在 fullscreen 后端仍复用 inline 的圆角卡片：正文硬顶 8 行、总览只有一个单栏列表、清单明细折成一行缩进备注、行内编辑只有文本块光标。同一份数据在 `/config`、`/agents` 等已迁移的页面上能铺成整屏两栏，而 `/mcp` 在一个有 20 个 server 的配置里既看不到全部条目，也看不到某个 server 的运行事实。

`mcp-fullscreen-demo.js` 已验证更适合全屏的形态：标题 + 规则 + 层级副标题 + 主从双栏 + 状态行 + 键位行，server 表单用定宽标签列并在行内编辑时给真实光标，清单有独立的只读详情栏。

本轮只迁移呈现方式，不改变任何管理语义：视图树、Enter 驱动的分层导航、Space 启停、`d` 删除/清空、草稿事务、显式保存与问题列表全部保持现状。

## What Changes

- **`mcp` surface 在 fullscreen 走整屏页面**：通过既有 `isPageSurface` / `pageSurfaceBodyHeight` / `renderPageSurface` 三处注册完成迁移，页面占满终端全部行数，不保留会话窗口、composer、status line 与 footer 首行槽位。
- **页面外壳**：首行标题（直接使用 surface 的层级标题，未保存草稿右对齐提示）、上分隔线、层级副标题、空行、栏头、主体、下分隔线、状态行、末行键位提示。副标题与状态行由渲染层按 canonical 取值本地化，handler 不携带文案。
- **总览主从双栏**：左栏 server 窗口 + 焦点位置，右栏选中 server 的运行事实（运行态、transport、三类计数、只读工具数、capabilities、诊断）。窄终端退回单栏列表，行尾恢复 `detail` 串。
- **清单分栏**：左栏清单条目，右栏选中条目的只读明细（`note`），因此不需要新增 `inventoryDetail` 视图。
- **server 表单与集合子视图**：定宽标签列 + 贴右值列（与动作行提示落在同一条右边线），长列表按「↑/↓ N 更多」窗口化，行内编辑在页面上返回真实终端光标；密钥缓冲只投影固定掩码，空缓冲显示「留空不改动」占位。
- **surface 增量字段**：`McpCommandServerSummary`（选中 server 的运行事实）与 `entriesSection`（集合子视图所属段）。两者都是领域事实，不含界面文案，且不改变 `content` / `selectedId`，因此 inline 输出逐字节不变。
- **共享单元格原语下沉**：把 `agents-surface/text.ts` 的文本清洗/裁剪与 `agents-surface/rows.ts` 的列宽推导、焦点行底色、双栏拼接提到 `src/render/footer/cells.ts`，`/agents` 卡片、`/agents` 页面与 `/mcp` 页面共用同一份「左标签 + 右值」公式。
- **不采纳 demo 的其余差异**：不实现 Esc 后的虚化预览页（`closed`）与 `Tab` 重开、不给清单新增可下钻的只读详情视图、不把 `Space`/`d` 的键位改成鼠标语义。
- **本轮不做鼠标**：页面不发布 `clickCandidates` / `wheelCandidates`，`McpCommandHandler` 不新增 `handlePointer` / `handleWheel`。
- **inline 完全不变**：inline 继续渲染现有 `/mcp` 卡片，由 `surface-golden` 快照守护。

## Capabilities

### New Capabilities

- `fullscreen-mcp-page`: fullscreen `/mcp` 整屏页面 —— 页面分派与外壳、层级副标题与状态行、总览主从双栏与运行事实右栏、server 表单与集合子视图的定宽标签列与真实光标、清单只读详情栏、窗口化与问题列表折行、页面预算与极小终端降级、键位提示来源，以及「视觉迁移不改变管理交互语义」的约束。

### Modified Capabilities

- `mcp-config-panel`: 把「运行事实与只读清单」的事实来源明确到 surface —— 选中 server 的 canonical 事实由 surface 以 `McpCommandServerSummary` 携带，任何呈现方式都读同一份数据，且不新增 MCP 调用、不引入界面文案。

## Impact

- 新增：`src/render/footer/cells.ts`、`src/render-fullscreen/pages/mcp-page.ts`、`test/render-fullscreen/mcp-page.test.js`。
- 修改：`src/render/footer/agents-surface/{rows,body,editor,summary,renderer,status}.ts`（import 改指 `cells.ts`，`agents-surface/text.ts` 删除）、`src/render-fullscreen/pages/{agents-page,index}.ts`、`src/types/command/mcp-surface.ts`（`summary` / `entriesSection`）、`src/types/command/index.ts`（聚合导出）、`src/commands/mcp/state.ts`（`createViewSummary`、`findServerByRowId`）、`src/commands/mcp-command-handler.ts`（surface 增量字段）、`docs/tui-architecture.md`。
- 不修改：inline 卡片渲染器 `src/render/footer/mcp-surface.ts`、`src/render/footer/surface-hints.ts`、`src/app/ui/{fullscreen,inline}.ts`、`src/render/footer/surface-metrics.ts`、`surface-golden` 快照。
