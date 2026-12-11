## Context

`/hooks` 是既有 command：`HooksCommandHandler` 持有草稿（`LifecycleHookConfigDraft`）、`mode`（`events` | `entries` | `entryDetail`）、`eventIndex`、`entryIndex`、`detailIndex`（0–5）与可选的 `editTarget` / `editBuffer` / `editCursor`；按键是 ↑↓ 移动、Enter 进入或执行、`d` 删除、`t` 测试、Space 启停、Esc 逐级返回，entryDetail 首行的 `←/→` 按行滚动命令正文。

inline 与 fullscreen 今天共用 `renderCommandSurface` → `renderHooksSurface`：圆角卡片、`HOOKS_MAX_VISIBLE = 8`、宽度压在 56–110 列，`details` 的固定行按 `HOOKS_DETAIL_FIXED_ROWS = 9` 预算，命令正文只剩 2–3 行。

fullscreen 已有整屏页面机制（`isPageSurface` / `pageSurfaceBodyHeight` / `renderPageSurface`），`/agents`、`/mcp`、`/memory`、`/skills` 完成同类迁移，建立了「呈现迁移可以不改 handler」的先例。

## Goals / Non-Goals

**Goals:**

- fullscreen 的 `/hooks` 以整屏页面呈现：事件与条目可对齐阅读，焦点项有完整摘要，命令正文可读。
- 零 surface 增量、零 handler 改动：页面只读现有字段。
- inline 输出逐字节不变（`surface-golden` 零 diff）。

**Non-Goals:**

- 不引入 `PgUp/PgDn` 与 `Home/End`：命令正文仍用 `←/→` 按行滚动，与卡片一致。
- 不实现「未保存改动」徽标：`HooksCommandSurface` 没有 `dirty` 字段，补它要改 handler 并可能影响卡片标题。
- 不支持多行命令编辑：`applyComposerEditEvent` 不处理 `INSERT_NEWLINE`，`Ctrl+J` 今天在卡片里也没有效果。
- 不实现 demo 的「配置诊断」独立页与「删除 / 丢弃」确认层：surface 的 `mode` 只有三态，删除按 spec 直接改草稿。
- 不接入鼠标点击与滚轮。

## Decisions

### 1. 纯呈现迁移，不新增 fullscreen handler

`/hooks` 的交互在整屏下没有语义变化，双栏只是排版。因此不引入 `src/commands/fullscreen/hooks-command-handler.ts`，也不在组合根替换 handler——与 `/agents`、`/mcp`、`/memory`、`/skills` 一致。

代价是滚动上界必须按呈现方式分叉：`surfaceScrollMetrics` 的 `hooks` 分支新增 `presentation === 'page'` 路径，读页面自己的折行投影与窗口行数。投影函数放在 `render/footer/hooks-surface.ts` 而不是页面模块，保持 `render/footer → render-fullscreen` 的依赖方向不反向（`/memory` 的 `projectMemoryDetailRows` 是同一处理）。

### 2. 列表分栏要自己的左栏宽度

`resolvePageMasterColumns()` 给出的左栏是 28–42 列（按「名称 + 详情」设计）。`/hooks` 的左栏至少要放下 24 列的 `assistant_turn_cancelled` 与 `0 个 Hook`（35 列），而 `renderSelectableCell()` 的列推导还会为标签保留 45% 上限，实测 37 列才是「焦点行与非焦点行都不截断」的下限。因此页面另给一组常量：`contentWidth ≥ 75` 才分栏、左栏 `clamp(37, 48, 40%)`、右栏 ≥ 35 列。两组判据服务不同行形状，硬套同一比例会把事件名压成省略号，因此**不**扩展 `page-columns.ts` 的共享推导。

### 3. events 的摘要列不需要新字段

handler 在 events 层用 ↑↓ 同时移动 `eventIndex` 与焦点行，因此 `surface.entries` 永远是焦点事件下的条目。摘要列直接铺这些条目即可，不需要像 `/memory` 那样新增 `preview`。计数取 `surface.entries.length` 而不是 `events[].event.count`：摘要列列出的就是这些条目，两者必须自洽。

### 4. 可见区间放栏头，不插「更多」行

events 恒有 11 行、entries 恒有「条目 + 添加 + 保存」，窗口溢出时若只给焦点位置，被挡住的保存行会无声消失。`/mcp`、`/memory` 会用 `createSelectedWindowRows` 插入「↑/↓ N 更多」行，但这里列表与右栏逐行拼接，插入非列表行会破坏对齐，因此改成栏头右侧的 `1–7 / 11`：窗口起点由 `calculateSelectedWindowStart()` 推导，与卡片同一份居中策略。

### 5. entryDetail 的固定行与矮屏让位

页面 entryDetail 的固定行是 `HOOKS_PAGE_DETAIL_FIELD_ROWS = 7`（命令标签、超时、启用与三个动作），比卡片的 9 少两行——标题已经承担了「当前事件」与「#N / 总数」。命令正文预算 = 主体高度 − 7，余量不足两行时先让出分隔线；行数与分隔线可见性由 `hooksPageDetailLayout()` 一次给出，页面不再自己算一遍余量，正文预算为 0 时标签行显示卡片的同款文案 `共 N 行（当前高度放不下）`。14 行终端因此仍能完整显示字段与三个动作。

### 6. 状态行取代底部消息区

卡片把保存错误与 synthetic test 结果放在底部消息区、诊断放在正文尾部。页面只有一行状态行，因此定优先级：保存错误 > synthetic test > 首条配置诊断；诊断总数改由副标题右侧的 `诊断 N 项` 承担，同一份原因不会同时占两行。测试文案（`模拟测试：运行中/成功/失败/超时`）与启停词（`启用/禁用`）从卡片提到模块导出，卡片继续调用自己的拼装。

### 7. 键位提示按宽度降级

`hooksHint()` 接收可用列数，按「完整 → 去掉说明 → 只留主操作」逐级收起。inline 卡片不传宽度（缺省 `Infinity`），因此仍然拿到完整提示并自行裁剪，可见输出不变。

## Risks / Trade-offs

- **同一 surface 两套行渲染**：卡片的 entry 行是「pill + 超时 + 右对齐命令摘要」，页面是「`#N` + pill + 超时 + 余量命令」，两者服务不同列宽，合并会得到一堆分支。共用的是措辞与投影，不共用行拼装。
- **命令正文仍只能用 ←/→ 逐行滚动**：整屏后正文更长，缺翻页键会更明显。`pageMetrics` 这条缝已经存在，需要时另开一轮。
- **events 摘要列与列表信息重复**：两者都给出 Hook 数量；摘要列的价值在于提前看到条目本身，窄屏时直接消失。若后续认为重复，可换成「最近一次 synthetic test 结果」之类的增量信息。
