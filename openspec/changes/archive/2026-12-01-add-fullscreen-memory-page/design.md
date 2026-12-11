## Context

`/memory` 是既有 command：`MemoryCommandHandler` 维护 `types / user-list / user-detail / catalog-list / catalog-detail / item-detail` 六个层级，外加 `edit` 与 `deleteConfirm` 两种 mode，`createMemorySurface()` 把状态投影成 `MemoryCommandSurface`（`section`、`scope`、`content.entries`、`selectedId`、`detailContent`、`catalogForm`、`editText`/`editCursor`、`error`）。

inline 与 fullscreen 今天共用 `renderCommandSurface` → `renderMemorySurface`：宽 44–84 列的圆角卡片，正文最多 10 行，列表最多 8 行且没有任何滚动。

fullscreen 已有整屏页面机制（`isPageSurface` / `pageSurfaceBodyHeight` / `renderPageSurface`），`/agents`、`/mcp` 已完成同类迁移，`/agents` 还建立了「页面与卡片共用行原语」的先例。

demo（`memory-fullscreen-demo.js` + `scripts/demos/memory.js` + `memory-layout.js`）给出的是页面形态：标题、副标题、列表/预览双栏、`正文` 标签与行区间、catalog 表单段落字段。demo 自带内存构造器、鼠标 hits 与 `closed` 预览页，这部分不迁移。

## Goals / Non-Goals

**Goals:**

- fullscreen 的 `/memory` 以整屏页面呈现，列表层有全文预览，详情层能读到正文最后一行。
- 管理语义零改动：层级、Enter/Space 语义、草稿事务、确认默认取消、动作行常驻。
- 页面与卡片共用折行、窗口与表单原语，只有外壳与列宽不同。
- inline 输出逐字节不变。

**Non-Goals:**

- 不新增 fullscreen 专属 command handler。
- 不实现同名 catalog 覆盖关系徽标（`被覆盖`/`覆盖全局`/`生效`），那是信息层新增，单开一轮。
- 不实现 `closed` 虚化预览页、`Tab` 重开与鼠标。
- 不改 `content.entries` 的可见文案（`3 items` 只在新页面按 canonical 计数本地化，inline 不变）。

## Decisions

### 1. 只做呈现迁移与详情阅读，不新增 handler 变体

demo 的层级与 handler 的 `section` 一一对应，`focused`/`run`/`toggle` 对应 `selectedId`/`submit`/`space`。唯一的交互增量是详情层翻页，它复用既有视图端口（`scrollContentByPage`）而不是在 handler 里自持偏移。

### 2. 预览单独成字段，不复用 detailContent

列表行只有 `previewMemory()` 截断后的单行文本，右栏需要原文。可选做法是让 `detailContent` 在列表层也带全文，但 inline 卡片在列表层会渲染 `detailContent`，那会改变卡片输出与 golden。因此新增 `MemoryCommandPreview`：`title`、`text`、`status`、`scope`、`itemCount`，全部是 canonical 取值，范围/状态文案由渲染层本地化；inline 忽略该字段。焦点落在开关/动作行时省略预览，右栏留白而不是沿用上一项。

### 3. `itemCounts` 加回 surface，只给页面用

一级菜单的 `detail` 是写死的 `3 items`（inline 依赖它）。页面要显示 `3 条` 又不能解析字符串，因此把数据层的 `MemoryItemCounts` 暴露到 surface；inline 继续读 `detail`，两条路径各自呈现同一份计数。

### 4. 详情窗口与滚动上界同源

页面详情布局是「`正文` 标签 1 行 + 正文窗口 N 行 + 底部动作行 M 行」，N = `bodyHeight - 1 - M`。这个 N 同时是 `surfaceScrollMetrics` 的 `windowSize` 与 `maxScroll` 的分母，两处都调用 `memoryPageDetailWindowSize()`；折行只有 `projectMemoryDetailRows()` 一份。正文短于窗口时不显示行区间，也不在提示里列 `PgUp/PgDn`（`surfaceHint` 的 `pannable` 由页面传入）。

进入另一条记忆或返回列表时 `host.view.resetContentScroll()` 归零，避免把上一条的阅读位置带给下一条；归零发生在 `update()` 之前，随后的重绘自然从首行开始。

### 5. 编辑层与 catalog 表单：真实光标 + 段落字段

单字段编辑器按逻辑行开窗（与 inline 卡片一致，不做二次折行），光标行始终可见；catalog 表单复用定宽标签列，活动单行字段用 `projectSingleLineEditor()`（共享自 `/agents`），活动段落字段在字段行显示 `Ctrl+J 换行` 并在下方另起编辑器。`catalogForm.fields[].multiline` 由 handler 标记（只有新建目录的第三个字段），页面不猜 `editTarget`。编辑既有目录时副标题要区分「编辑/新增」，因此 surface 再带 `editingId`。

### 6. 列表层分栏，catalog 详情不分栏

demo 让 catalog 详情也分栏；但我们的 catalog 详情内容是「名称/描述字段 + 开关 + 条目 + 动作」的混合表单，字段在 30–42 列的左栏里会被压成省略号，而 demo 是把描述放在页头。本轮让 catalog 详情保持单栏（字段全宽），只对 user memory 与 catalog 列表分栏——它们的行是名称/内容预览，右栏补全文最划算。断点仍复用 `resolvePageMasterColumns()` 的 87 列。

### 7. 共享原语继续下沉

`renderFactCell`（定宽标签列 + 贴右值）与 `resolveFieldLabelWidth`（0.36 / 9–22）从 `/mcp` 页面提到 `cells.ts`，`/memory` 的 catalog 字段与确认目标行直接复用；`projectSingleLineEditor` 从 `agents-surface/editor.ts` 提到同一模块，供 `/memory` 活动字段使用。三者都是纯搬移，`surface-golden` 必须零 diff。

### 8. 复核后的去重

页面落地后暴露了四处「同一语义、各自实现」：

- **单行编辑窗口**：`/mcp` 页面自带一份保尾窗口，与 `cells.projectSingleLineEditor` 只差「是否为光标预留一列」。给共享函数加 `reserveCursorColumns`（缺省 1），`/mcp` 传 0 后删除本地实现，可见输出不变。
- **逻辑行切分**：`/agents` 的 `createLogicalLines` 返回 grapheme 下标且不折行，`/memory` 需要显示列并折行。合并为 `cells.splitLogicalRows(chars, cursor, wrapWidth?)`，同时给出 `cursorIndex`（单行编辑器入参）与 `cursorColumn`（页面光标定位）；`/agents` 传不折行、取下标，`/memory` 传栏宽、取列。
- **光标开窗**：两处 `provisionalStart / showUpHint / visibleCount / start` 完全一致，提取为 `cells.resolveCursorWindow`。
- **详情动作行**：`memoryPageDetailWindowSize` 与页面各算一次动作行数，统一由 `memoryDetailActionRows()` 给出；三处 `resetContentScroll` 也收敛为 handler 的 `updateWithScrollReset()`。

`FIELD_LABEL_GAP` 与 `renderFactCell`/`resolveFieldLabelWidth` 一并只保留在 `cells.ts`，`/mcp` 与 `/memory` 直接 import。

## Risks / Trade-offs

- **inline 回归**：surface 增量字段（`itemCounts`/`preview`/`editingId`/`multiline`）对卡片不可见，共享原语搬移只改 import → 先跑 `surface-golden` 与 `/memory` 卡片测试，再跑全量。
- **翻页与焦点**：`PgUp/PgDn` 在详情层被消费（即使已到边界），避免落到行导航上；测试断言「翻页不移动 `selectedId`」。
- **阅读位置粘滞**：只在「进入详情」与「返回列表」两处归零，翻页本身不清零；catalog 详情进入 item 详情也归零。
- **表单列宽**：活动行因焦点竖条少一列，`/mcp` 与 `/memory` 共用同一份标签列推导后，两侧的差异只在值列预算，测试锁住不越安全宽度。

## Migration Plan

纯呈现与阅读增量，无数据迁移：注册页面分派后 fullscreen 自动切换，inline 分支不受影响。回滚只需从 `isPageSurface` 与 `renderPageSurface` 移除 `memory`，fullscreen 立刻回到现有卡片；surface 增量字段与共享原语可独立保留。
