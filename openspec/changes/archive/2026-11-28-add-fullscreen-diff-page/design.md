## Context

四条现状决定了这次改动的形状：

1. **页面机制与先例已就位**。`isPageSurface` / `renderPageSurface` / `pageSurfaceBodyHeight`、`frame-layout.ts` 的整页分支与 `app/ui/fullscreen.ts` 的 `surfacePolicy` 都已被 `/resume`、`/usage`、`@`、`/copy` 使用，`diff` 只差接入。
2. **surface 已带齐页面数据**。`DiffCommandSurface` 有 `files[]`（`path` / `kind` / `added` / `removed` / `hunks`）、`selectedId`、`source` 与 `notices`；目录分组、类型字母、中文类型都能从现有字段派生，不需要新增字段。
3. **面板详情投影已是共享底座**。`createDetailRows`、`splitCellWidth`、`resolveNumberWidth`、`shouldUseSplitLayout` 决定 unified/split 与每行行号，页面必须复用同一份投影，否则滚动上界与真实行数错位。
4. **现有 spec 明确约束了旧行为**。`diff-command` 写着「SHALL NOT 使用 alternate screen」「SHALL NOT 要求手动 layout toggle」；`surface-viewport-delegation` 要求偏移由视图层持有。这两条决定了本变更必须区分后端、并把 `v` 的布局偏好放进视图层，而不是 surface。

## Goals / Non-Goals

**Goals**

- fullscreen 下 `/diff` 以整屏页面呈现：目录分组文件列表、类型字母、详情头部、unified/split 详情、notice 与键位行。
- `v` 在 inline 面板与 fullscreen 页面都能切换 unified/split；宽度不足时提示不显示 `v`，切换请求不生效。
- 详情行投影、布局解析、可见高度与滚动上界只有一份实现；宽度或视图模式变化后偏移按新上界重新钳制。
- inline 面板除提示行外输出不变；surface 协议不新增呈现字段。

**Non-Goals**

- 不做跳 hunk（`[`/`]`）、搜索、PgUp/PgDn、hjkl 或自动折行开关。
- 不改 diff source、文件统计、change history fallback 与 `/undo` 语义。
- 不把 `diffView` 放进 surface 或 handler session data，也不按命令名写特例渲染。
- 不做分栏列的深度折行优化：split 单元格沿用现有「超宽截断」口径。

## Decisions

### D1. 接入既有页面分派

`diff` 加入 `isPageSurface`、`renderPageSurface` 与 `pageSurfaceBodyHeight`。`frame-layout` 自动把 `windowRows` 置 0、跳过首行槽位与浮层；`app/ui/fullscreen.ts` 的 `presentation` / `bodyHeight` 自动切到页面口径。surface 数据与 handler 不感知后端。

### D2. `v` 是视图偏好，不是 surface 字段

`src/types/command/view.ts` 增加：

```ts
export type DiffViewMode = 'auto' | 'unified' | 'split';
```

- `SurfaceViewSnapshot.diffView?: DiffViewMode`：视图层持有，缺省按 `auto`。
- `SurfaceContentView.diffView?: DiffViewMode`：渲染器输入，页面与面板都读它。
- `SurfaceViewport.diffView?: DiffViewMode`：`surfaceScrollMetrics` 用它选择同一模式下的行数与上界。
- `SurfaceViewStore` 增加 `diffView()` / `setDiffView()`，`reset()` 清空偏好（新 session 回到 `auto`）。
- `CommandViewPort` 增加 `toggleDiffView(surface): boolean`：端口按当前呈现方式算出详情列宽与可用性，只在能并排时把当前有效布局翻到另一侧；返回是否发生变化。
- `DiffCommandHandler` 收到 `v` 时只调用端口；成功时把焦点交给详情并重绘，失败时不产生更新。

**为什么不放进 surface**：呈现偏好属于「现在怎么看」而不是领域事实，放进 surface 会让 inline 与 fullscreen 的 handler 行为分叉，也违反 `command-surface-view-model` 的「surface 不承载布局」原则。

### D3. 布局解析单一来源：`resolveDiffLayout`

`projection.ts` 导出：

```ts
resolveDiffLayout(file, detailWidth, mode): {
  split: boolean;        // 本帧是否并排
  canSwitch: boolean;    // 是否允许用户切换
  cellWidth: number;     // 并排时单侧可用列宽
  numberWidth: number;   // 行号 gutter 列宽
}
```

- `auto`：沿用面板既有规则 `splitCellWidth(detailWidth, numberWidth) >= 56`，inline 面板的宽屏输出不变。
- 手动并排：`detailWidth >= 68`（对齐 demo 的 `canSplit`），让 100–160 列终端也能主动并排；低于阈值时 `canSwitch = false`，`v` 不生效且提示不列出该键。
- `unified` / `split` 是显式偏好：宽度不足容纳并排时渲染回退 unified，但偏好保留；终端重新变宽后恢复并排，避免 resize 悄悄改写用户选择。

`projectDiffDetailRows(file, detailWidth, theme, mode)` 使用同一份解析结果生成详情行，面板、页面与上界推导都调用它。

### D4. 拆 `diff-surface/{projection,renderer}.ts`

- `projection.ts`：布局解析、详情行投影、行号宽度、面板详情列宽（`diffPanelDetailWidth`）、页面详情列宽（`diffPageDetailWidth`）、页面主体高度（`diffPageBodyHeight` / `diffPageHasNotice`）、面板与页面滚动上界。
- `renderer.ts`：boxed 面板渲染、面板上界导出；除提示行外输出不变。

理由与 `copy-surface/`、`resume-surface/`、`usage-surface/` 一致：视图端口、两个渲染后端与测试共用一份「内容 → 可见行」推导，任何一处改折行或分栏规则都不会让另两处落后。

### D5. 页面外壳：7 行 chrome + 详情 10 行

| 行 | 内容 | 行 | 内容 |
| --- | --- | --- | --- |
| 0 | 标题 `surface.title`（无页眉） | 5 | 列表首行 ｜ 详情文件名 + 中文类型 |
| 1 | 上规则 | 6 | 列表续行 ｜ 目录 / 旧路径行 |
| 2 | 汇总：来源标签 ｜ `N 个文件 +A −R` | 7 | 空行 ｜ 空行 |
| 3 | 栏头：`▌文件 1/N` ｜ `差异 1–16/80 行 · 统一视图` | 8 | 列表续行 ｜ 详情 diff 首行 |
| 4 | 空行 | | |

底部为 `rows-2` 下规则与 `rows-1` 键位行。由此：

- 列表主体高 = `rows - 7`（有 notice 时 `rows - 8`）
- 详情 diff 可见行 = `rows - 10`（有 notice 时 `rows - 11`），同时是 `pageSurfaceBodyHeight` 的返回值与滚动上界的分母

`DIFF_PAGE_DETAIL_CHROME_ROWS = 10` 独立定义，不复用 `COPY_PAGE_PREVIEW_CHROME_ROWS`：数值相同只是排版巧合，耦合会让任一页面的调整隐式影响另一页面。

### D6. 文件列表按目录分组，点击只命中文件行

列表行由 `path` 的目录部分分组：分组标题（`dir/`，无目录时 `./`）、组间空行、文件行。文件行包含类型字母（`M/A/D/R`）、文件名、`+n −n`，选中行使用 `▌` + `selectionBackground`。窗口以选中项居中，溢出时首/末行换成 `↑/↓ N 更多`；分组标题、空行与 more 行都不发布 `command_diff_file`。

详情头部：文件名 + 中文类型（修改/新增/删除/重命名）；第二行为目录（renamed 显示 `oldPath → path`），超宽保留尾部。

### D7. 提示走 `surfaceHint`，按可用性与宽度降级

面板目前把 diff 提示硬编码在 renderer 内，`surfaceHint` 里另有一份同文案。本次统一为 `surfaceHint(surface, {diffViewSwitch, width})`：

- 可切换时列出 `v 视图`，不可切换时不列。
- 候选链从全量到「只留主操作」，最窄一档仍保留 `Enter/Esc 关闭`。
- 页面用 `pageKeyHint` 拼装着色版本，组合与降级顺序与面板一致。

### D8. 指针与滚轮

文件行按 footer 相对行发布 `command_diff_file`；详情可见时发布 `secondary` 滚轮区域，列区间与页面 `pageJoinColumns` 拼接后的右栏一致。窄屏只显示焦点栏时，详情滚轮区域仅在详情可见时发布。滚轮沿用现有 handler：滚动一格并把焦点交给详情，不改变选中文件。

### D9. notice 与极小终端

`surface.notices` 非空时在下规则上方占一行（多条以 ` · ` 拼接并截断），主体各减一行；history fallback 的完整性提示因此仍在页面内可见。列数 < 30 或行数 < 14 时整页退化为一行 `Resize terminal · Esc`，`Esc` 仍可关闭。

### D10. 不做跳 hunk

demo 的 `[`/`]` 需要把 hunk 起点换算成当前宽度下的物理行，属于新的视图端口能力；本次明确不做，避免把「视图标记」协议与 `v` 一起引入。键位提示也不列跳转键。

## Risks / Trade-offs

- [风险] 视图模式改变详情行数，上界仍按单一模式计算 → `surfaceScrollMetrics` 的 diff 分支从 `viewport.diffView` 取模式，面板与页面都走同一 `resolveDiffLayout`；测试对每种模式断言 `pageSurfaceBodyHeight` 与末屏切片一致。
- [风险] `diffView` 被误写进 surface 或 session data → 类型与 review 约束；只允许出现在 view 类型与渲染输入中。
- [风险] 手动并排在窄单元格下可读性下降 → 仅在 `detailWidth >= 68` 时开放，提示不宣传不可用键；宽度不足自动回退 unified。
- [风险] 面板提示接线改变可见输出 → 仅提示行：宽终端（详情列 ≥68）多出 `v 视图`，48 列由截断改为降级链；surface golden 显式更新 `/diff` 的 48 与 120 列指纹并在变更说明中记录。
- [风险] 目录分组使列表窗口与点击行错位 → 复用 `/resume` 的「分组条目 + 窗口切片 + 溢出提示降级为不可点击」模式，测试断言点击行文本与目标文件一致。
- [权衡] 不做跳 hunk → 长 diff 仍按行/屏滚动；换来本变更不引入新的视图标记协议。
- [权衡] `v` 成功时把焦点交给详情 → 与 demo 一致，且切换后继续按 ↑↓ 即滚动详情；列表焦点下切换会移动焦点，这是可选操作的预期代价。

## Migration Plan

- 无数据迁移、无配置变更、无新增依赖。
- 顺序：先扩展视图态与端口（`diffView` / `toggleDiffView`）→ 拆 `diff-surface` 并让面板读模式（跑 golden 与面板测试）→ 接分派与页面渲染器 → 补 handler `v` 与提示 → 测试、文档、删原型。
- 回滚：从 `isPageSurface` / `renderPageSurface` 撤销 `diff` 分支即回到面板；视图态字段为可选，撤销端口方法即可恢复旧交互。
