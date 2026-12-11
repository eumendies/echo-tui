## Why

`/memory` 在 fullscreen 后端仍复用 inline 的圆角卡片：正文最多 10 行、列表只有单行截断预览、catalog 表单单字段一行、详情正文无法读到最后一行。同一份数据在 `/agents`、`/mcp` 已经能铺成整屏两栏，而 `/memory` 这个以「阅读长正文」为核心的命令反而在整屏下最受限。

`memory-fullscreen-demo.js` 已验证全屏形态：标题 + 副标题 + 列表/预览双栏 + 底部键位，详情有 `正文` 标签与可见行区间，编辑与 catalog 表单有真实光标。

本轮只迁移呈现方式与详情阅读，不改变管理语义：层级、Enter/Space 语义、草稿事务、确认层默认取消、动作行常驻全部保持。

## What Changes

- **`memory` surface 在 fullscreen 走整屏页面**：通过既有 `isPageSurface` / `pageSurfaceBodyHeight` / `renderPageSurface` 三处注册完成迁移，页面占满终端全部行数。
- **列表层主从双栏**：user memory 与 agent catalog 列表在正文宽度 ≥ 87 列时左右分栏，右栏是焦点条目的完整内容与所属范围/状态/条目数；窄屏退回单栏。右栏数据来自新增的 `MemoryCommandPreview`（列表行只有截断预览）。
- **一级菜单本地化计数**：surface 增回 `itemCounts`，页面显示 `3 条`；inline 仍读条目 `detail`，输出不变。
- **详情层正文翻页**：`正文` 标签 + 右侧可见行区间，`PgUp/PgDn` 通过视图端口滚动，进入另一条记忆或返回列表时归零；`surfaceScrollMetrics` 增加 memory 分支，与页面共用同一份窗口推导。
- **编辑层真实光标**：单字段编辑器与 catalog 三字段表单都在页面上返回真实光标；新建 catalog 的第三个字段按段落编辑（surface 增 `catalogForm.fields[].multiline`），编辑既有目录时副标题区分「编辑/新增」（surface 增 `editingId`）。
- **共享原语下沉**：`renderFactCell`、`resolveFieldLabelWidth`、`projectSingleLineEditor` 提到 `render/footer/cells.ts`，`/agents`、`/mcp`、`/memory` 共用同一份表单列宽与单行编辑窗口。
- **不采纳 demo 的其余差异**：不实现 `closed` 虚化预览页与 `Tab` 重开、不实现同名 catalog 覆盖关系徽标（单开一轮）、不接入鼠标。
- **inline 完全不变**：inline 卡片继续渲染现有 `/memory` 面板，`surface-golden` 零 diff。

## Capabilities

### New Capabilities

- `fullscreen-memory-page`: fullscreen `/memory` 整屏页面 —— 页面分派与外壳、列表主从双栏与全文预览、详情 `正文` 标签与可见行区间、`PgUp/PgDn` 阅读与位置归零、编辑层真实光标与 catalog 段落字段、空态与极小终端降级、键位提示来源，以及「视觉迁移不改变管理交互语义」的约束。

### Modified Capabilities

- `user-memory`: 把「新增与编辑在 memory 卡片内使用真实终端光标」明确到两种呈现（inline 卡片与 fullscreen 页面），并说明详情层在整屏页面可翻页阅读。

## Impact

- 新增：`src/render-fullscreen/pages/memory-page.ts`、`test/render-fullscreen/memory-page.test.js`。
- 修改：`src/types/command/management-surface.ts`（`MemoryCommandPreview`、`itemCounts`、`preview`、`editingId`、`catalogForm.fields[].multiline`）、`src/types/command/index.ts`、`src/commands/memory-command-handler.ts`（预览投影、表单标记、`PgUp/PgDn` 与阅读位置归零）、`src/render/footer/memory-surface.ts`（共享折行与窗口推导）、`src/render/footer/surface-metrics.ts`（memory 分支）、`src/render/footer/surface-hints.ts`（memory 提示支持 pannable）、`src/render/footer/cells.ts`（共享表单原语）、`src/render/footer/agents-surface/editor.ts`、`src/render-fullscreen/pages/{mcp-page,index}.ts`、`test/commands/memory-command-handler.test.js`、`docs/tui-architecture.md`。
- 不修改：inline 卡片渲染分支的可见输出、`MemoryCommandSurface` 既有字段语义、memory 存储与注入路径、`surface-golden` 快照。
