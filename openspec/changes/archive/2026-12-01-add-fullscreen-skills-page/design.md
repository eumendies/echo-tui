## Context

`/skills` 是既有 command：`SkillsCommandHandler` 持有 `skills`（`CommandSkillSurfaceInfo[]`，含 `enabled`、`sourceKind`、`modelLabel`、可选的 `modelProfileId` / `reasoningEffortOverride`）、`selectedIndex`、`activeField`（`model` | `effort`）与 `emptyLines`，按键是 ↑↓ 移动、Tab 换字段、←→ 循环取值、Space 切启停、Enter 保存、Esc 丢弃。

inline 与 fullscreen 今天共用 `renderCommandSurface` → `renderSkillsSurface`：圆角卡片、`SKILLS_MAX_VISIBLE = 8`、一行里拼 pill + 名称 + 两列策略 + 截断描述。

fullscreen 已有整屏页面机制（`isPageSurface` / `pageSurfaceBodyHeight` / `renderPageSurface`），`/agents`、`/mcp`、`/memory` 完成同类迁移，其中 `/agents`、`/memory` 建立了「呈现迁移可以不改 handler」的先例。

## Goals / Non-Goals

**Goals:**

- fullscreen 的 `/skills` 以整屏页面呈现：表格可读、策略分列、焦点项有完整描述。
- 零 surface 增量、零 handler 改动：页面只读现有字段。
- inline 输出逐字节不变（`surface-golden` 零 diff）。

**Non-Goals:**

- 不实现 `PgUp/PgDn`、`Home/End` 或 `surfacePageMetrics` 的 skills 分支。
- 不实现「未保存 N 项」徽标（需要 surface 增 `changedCount` 与 handler 基线快照，单开一轮）。
- 不显示覆盖策略的**有效值**（例如「当前模型（balanced）」「模型默认（medium）」），需要 surface 增 `currentModelLabel` 与 implied effort。
- 不实现 demo 的 `已返回` 虚化页与 `Tab` 重开，不接入鼠标。
- 保存成功后仍静默关闭，不新增瞬时通知。

## Decisions

### 1. 纯呈现迁移，不新增 fullscreen handler

`/skills` 的交互（↑↓、Tab、←→、Space、Enter、Esc）在整屏下没有语义变化，双栏只是排版。因此不引入 `src/commands/fullscreen/skills-command-handler.ts`，也不在组合根替换 handler——这与 `/agents`、`/mcp`、`/memory` 的选择一致，与 `/usage`（双栏同屏改变窗口与活动栏归属）形成对照。

### 2. 五列表格需要自己的分栏几何

`resolvePageMasterColumns()` 给出的左栏是 28–42 列（按名称 + 详情设计）。`状态 / Skill / 来源 / 模型 / effort` 五列在 59 列才勉强不折字，因此页面另给一组常量：`contentWidth ≥ 91` 才分栏、左栏 `clamp(59, 84, 63%)`、右栏下限 20 列。两组判据服务不同行形状，硬套同一比例会把表格压成省略号，因此这里**不**扩展 `page-columns.ts` 的共享推导。

### 3. 右栏只给显式策略，不推断有效值

`modelLabel` 在未覆盖时就是「当前模型」，`reasoningEffortOverride` 为 `undefined` 时就是「模型默认」。页面据此写成 `模型：当前模型` / `effort：模型默认`，覆盖时追加「（固定）」。demo 里的「当前模型（balanced）」需要 surface 新增当前模型标签与 profile 的 effort，属于信息层增量，本轮不做，避免为了文案往 surface 里塞渲染层假设。

### 4. 可见区间放副标题，不插「更多」行

`/mcp`、`/memory` 的列表用 `createSelectedWindowRows`，溢出时首/末行变成「↑/↓ N 更多」。表格里插入非表格行会破坏列对齐，因此改用副标题右侧的 `1–5 / 12`：窗口起点由 `calculateSelectedWindowStart()` 推导，与卡片同一份居中策略。

### 5. 堆叠模式的预览预算

窄屏把预览压到列表下方。预览行数取 5，主体高度不足 11 行时只取 3；同时保证列表至少保留 3 行——否则窄屏会退化成「一行列表 + 一段描述」，反而不如卡片。分栏模式不受此影响，列表直接吃满主体高度。

### 6. 共用措辞，不共用行拼装

卡片的行是「pill + 名称 + 模型 + effort + 描述」，页面是定宽列，两者的行形状不同，强行合并会得到一堆分支。共用的是**文案与列内取值渲染**：`skillStateLabel(enabled)`、`renderSkillPolicyValue(label, width, fixed, focused, theme)`、`SKILL_EFFORT_DEFAULT_LABEL` 从 `skills-surface.ts` 导出，卡片继续调用自己的列宽算法，页面调用表格列宽。来源文案直接复用 `agents-surface/status.ts` 的 `formatSource()`，不再新建第三份「内置/项目/用户」映射。

### 7. 键位提示按宽度降级

`skillsHint()` 现在接收可用列数，按「完整 → 去掉括号说明 → 去掉当前字段 → 只留主操作」逐级收起。inline 卡片不传宽度（缺省 `Infinity`），因此仍然拿到完整提示并自行裁剪，可见输出不变。

## Risks / Trade-offs

- **同一 surface 两套行渲染**：卡片与页面的行形状不同，这是两条后端各自的呈现选择，代价是表格列宽逻辑只服务页面。若将来要统一，应先把「行 → 列」抽成参数化原语，而不是让卡片也变成表格。
- **窄屏三列丢掉了来源**：44 列时名称与活动字段更重要；来源与状态在堆叠预览的首行里给出。
- **没有翻页键**：技能数量多时只能用 ↑↓ 逐条移动。`pageMetrics` 这条缝已经存在，需要时再补。
