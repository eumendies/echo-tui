## Why

`/hooks` 在 fullscreen 后端仍复用 inline 的圆角卡片：宽度被压在 56–110 列、列表最多 8 行，`assistant_turn_start  2 个 Hook` 与 `#1 ● 启用 5000ms  command` 挤在同一行里；entryDetail 的 `命令` 正文只能读到 2–3 行，剩下的整屏高度全空。诊断、保存错误与 synthetic test 结果还共用同一个底部消息区，窄屏时互相挤占，键位提示一旦放不下就被截成省略号。

`hooks-fullscreen-demo.js` 已经验证过整屏形态：标题 + 事件列表、焦点事件的摘要栏、命令正文的独立阅读区、可见区间与一行键位提示。

本轮只迁移呈现方式：`HooksCommandSurface` 一个字段都不加，`HooksCommandHandler` 一行不改，inline 卡片继续渲染原样。

## What Changes

- **`hooks` surface 在 fullscreen 走整屏页面**：通过既有 `isPageSurface` / `pageSurfaceBodyHeight` / `renderPageSurface` 三处注册完成迁移，页面占满终端全部行数；列表层主体高度 `rows - 9`（多出栏头与栏头下的空行），entryDetail 为 `rows - 7`。
- **events 与 entries 分左右两栏**：左栏是可聚焦列表（事件 + 计数 / `#N ● 启用 5000ms` + 命令摘要 + 「添加 Hook」「保存更改」），右栏是焦点项摘要——events 给焦点事件下的 Hook 清单，entries 给焦点 Hook 的完整命令、启停与超时。左栏宽度下限 37 列：24 列的 `assistant_turn_cancelled` 与 `0 个 Hook` 需要 35 列，主从双栏的 28–42 列会在 100 列终端把最长事件名截成省略号。
- **窄终端 entries 把摘要压到列表下方**：3–5 行，主体高度不足时先收缩预览再动列表；events 只保留列表，不再浪费半屏。
- **可见区间替代「更多」行**：列表窗口溢出时栏头给出 `1–7 / 11`，因为「添加 Hook」「保存更改」也是可聚焦行，被窗口挡住的保存行不能无声消失。
- **entryDetail 单栏，命令正文吃满页面余量**：`命令` 标签行右侧给出 `第 a-b 行 / 共 N 行`，正文按页面宽度折行并保留原始换行（inline 只能读 2–3 行，24 行终端可读 9 行）；`←/→` 仍按行滚动，滚动上界与页面渲染共用同一份投影与窗口行数。
- **状态行取代底部消息区**：按「保存错误 > synthetic test > 首条配置诊断」取值，诊断总数落在副标题右侧，同一份原因不再同时占两行；synthetic test 的四态文案与 inline 共用一份实现。
- **键位提示按宽度降级**：`surfaceHint(surface, {width})` 的 `hooks` 分支逐级收起次要动作；inline 卡片不传宽度，输出仍是完整提示。
- **不新增按键与指针**：不加 `PgUp/PgDn`、`Home/End`，不发布点击/滚轮区域，`d` / `t` / Space / Enter / Esc 的语义与卡片一致。
- **inline 完全不变**：卡片渲染器与 golden 指纹都保持原样；`hooksTestStatus`、`hookEntryStateLabel`、`projectHooksCommandRows`、`hooksPageDetailLayout` 只是从卡片内部提到模块导出，供页面共用同一份措辞与投影。

## Capabilities

### New Capabilities

- `fullscreen-hooks-page`: fullscreen `/hooks` 整屏页面 —— 页面分派与零 surface 增量、标题/副标题/栏头外壳、事件与条目列表的分栏和焦点摘要、窄屏堆叠摘要与可见区间、entryDetail 的命令正文窗口与真实光标编辑、状态行优先级、矮屏与极小终端降级，以及「呈现迁移不改变草稿与按键语义」的约束。

### Modified Capabilities

- `hooks-command`: 在「`/hooks` 展示 hooks 管理面板」需求中明确 fullscreen 以整屏页面呈现同一份 surface，并补充页面呈现的场景。

## Impact

- 新增：`src/render-fullscreen/pages/hooks-page.ts`、`test/render-fullscreen/hooks-page.test.js`、本 change。
- 修改：`src/render-fullscreen/pages/index.ts`（三处注册）、`src/render/footer/hooks-surface.ts`（导出 `hooksTestStatus`、`hookEntryStateLabel`、`projectHooksCommandRows`、`hooksPageDetailLayout`）、`src/render/footer/surface-metrics.ts`（`hooks` 分支按 `presentation` 分叉）、`src/render/footer/surface-hints.ts`（`hooks` 分支接收可用列数）、`src/render/footer/page-columns.ts`（注明管理页面为何自带左栏几何）、`docs/tui-architecture.md`。
- 顺带收敛（复核提出）：`src/render-fullscreen/pages/page.ts` 新增 `resolveStackedListLayout()` 与 `clipPreviewRows()`，`/skills` 与 `/memory` 改为调用同一份实现（行为不变，`surface-golden` 与两个页面的测试零 diff）。
- 不修改：`HooksCommandSurface` 与 `management-surface.ts` 的字段语义、`src/commands/hooks-command-handler.ts`、inline 卡片的可见输出、`surface-golden` 快照。
