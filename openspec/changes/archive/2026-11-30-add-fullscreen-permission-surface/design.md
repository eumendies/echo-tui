## Context

工具审批今天是一个 `kind: 'choice'` surface（`ToolApprovalPrompt.getSurface()`），inline 与 fullscreen 共用 `renderChoiceSurface`：带圆角边框、`── command` / `── action` 分区和底部提示的窄卡片，fullscreen 只是把它裁剪到 footer 预算里。fullscreen 已经为 `question`、`status`、`context`、`effort` 建立了专属 footer surface 的分派先例，其中 `question-surface` 以 `ChoiceCommandSurface.variant` 表达"同一份字段、不同呈现"，不新增 surface kind。

demo（`permission-fullscreen-demo.js` + `scripts/demos/permission-surface.js`）给出的是面板形态：内区 padding、主题底色铺满整行、命令单独成区、反馈输入同行/换行自适应、焦点行整行高亮。demo 同时携带一套独立的审批状态机（默认拒绝、已决议回执、Tab 重开、命令滚动），这部分与本仓库现有授权语义冲突，不能照搬。

## Goals / Non-Goals

**Goals:**

- 让 fullscreen 的工具审批呈现与 demo 一致的贴底全宽面板，同时保持 inline 输出逐字节不变。
- 审批的选项集合、顺序、默认焦点、键位、单击决议、反馈输入、会话授权缓存与 tool result 全部不变；`ToolApprovalPrompt` 只增加展示字段投影。
- 面板高度由 footer 预算驱动，始终为 transcript 保留 `MIN_TRANSCRIPT_ROWS`，极小终端退化为单行尺寸提示。
- 把全宽 surface 的行绘制与行内输入视窗收敛成共享原语，避免 question / permission 两份拷贝。

**Non-Goals:**

- 不实现命令正文滚动：无 PgUp/PgDn、无命令区滚轮、无 `1–3/4` 区间指示。
- 不实现 demo 的「已决议回执」态、Tab 重开审批、默认拒绝焦点、移除 Allow all，也不新增底部状态栏行。
- 不把审批改成新的 `CommandSurface` kind，不改变 modal 输入优先级、指针 target 与滚轮契约。
- 不改动审批模型（auto reviewer）、风险分类与 sidecar 持久化。

## Decisions

### 1. 用 `choice` + `variant: 'permission-surface'`，不新增 surface kind

新增 `kind: 'permission'` 会波及 `CommandSurface` 联合、`HintedCommandSurface`、`surfaceHint`、`renderCommandSurface`、`surfaceScrollDomain`、`surfacePageMetrics`、页面分派与全部按 kind 收窄的测试，而本次改动的全部诉求只是"同一份审批字段换一种 fullscreen 呈现"。沿用 `question-surface` 的先例，fullscreen footer 组装按 `variant` 分派，inline 渲染器继续忽略 `variant`，因此 inline 输出、命令会话与页面后端零变化。

### 2. 只补两个声明式展示字段，不引入任何视图状态

面板需要工作目录与"这是 shell 命令"两个事实，而 `ChoiceCommandSurface` 只有 `message` + `messageTitle` + `messageStyle`：

- `messageMeta?: string`：正文分区右上角的次要信息，审批投影为当前工作目录。
- `messageSyntax?: 'shell'`：正文按 shell 命令排版（首行 `$ `、续行悬挂缩进）；省略时按普通文本折行。`messageStyle: 'code'` 对 apply_patch / MCP 预览同样为 `code`，无法区分 shell，因此不复用它推导提示符。

两个字段都是纯展示信息，inline 渲染器不读取，`ToolApprovalPrompt` 只多两行赋值。反方案是把 cwd 拼进 `title` 或让渲染层按 `messageTitle` 的取值猜语法，前者会把布局信息塞进标题，后者与工具名文案耦合。

### 3. 面板不持有滚动状态，正文按预算截断

demo 的命令窗口需要 `commandOffset`、`1–3/4` 区间和 PgUp/PgDn。要复现它就必须把视图 offset 放进 modal 或 `SurfaceViewStore`，并给 modal 注入滚动上界端口（`surfaceScrollDomain` 的 `content` 域会被 command session 的 reset 清掉，modal 得另开一份）。这与"操作方式与原版一致、handler 基本不变"直接冲突，因此本轮把正文当作有上限的静态块：最多 4 行，超出在末行加省略号。用户仍能通过既有 `message` 看到完整命令前缀，长命令末尾可见性弱于 demo，但没有任何新增交互状态。

### 4. 预算算法照搬 demo 的固定行口径

demo 的口径是：`base = 标题 + 命令头 + 提示行 (+ 堆叠的反馈输入行)`，选项窗口 `min(选项数, budget - base)`，剩余行按 `spare` 决定 gap / 顶部 padding / 提示前 padding，正文占用 `min(换行行数, 4, budget - fixed)`。该口径在任何尺寸下都保证面板总行数 ≤ 预算，因此 `constrainLayoutTail` 不会从面板头部裁行。选项窗口围绕焦点项居中，窗口化时焦点行右侧显示 `n/total`，窗口外存在反馈项时补一行空白保持行数稳定（demo 同款）。

### 5. 全宽行绘制与行内输入视窗下沉为共享原语

`question-surface` 已有一份 `paintSurfaceRow` 与 `formatInlineInputViewport`；permission 需要的语义完全相同（gutter 同底色、焦点行改用 `selectionBackground`、超宽先剥样式再截断、光标跟随尾部并用 `…` 标记前缀）。直接复制会产生第三份实现，因此抽到 `render-fullscreen/footer/choice-surface/row.ts` 与 `choice-surface/inline-input.ts`，`question-surface` 改为引用；纯搬移，输出不变。两个 choice 变体连同这两份原语一起收进 `render-fullscreen/footer/choice-surface/`（`question.ts`、`permission.ts`、`row.ts`、`inline-input.ts`），共享层的 inline card、文本净化与阅读器同样收进 `render/footer/choice-surface/`（`renderer.ts`、`text.ts`、`reader.ts`），与 `copy-surface/`、`diff-surface/` 的目录约定一致。分派仍由上层 `footer/surface.ts` 按 variant 决定，目录内不新增 barrel——`pages/index.ts` 式的转发层在这里只会多一次间接跳转。

### 6. 标题分层着色通过显式来源字段表达

surface 新增可选 `source` 字段：`ToolApprovalPrompt` 投影 `title: 'PERMISSION'` + `source: <Agent 名>`，渲染层分别着色并用 `formatChoiceSurfaceTitle()` 拼出 `PERMISSION · 主 Agent`（inline card、阅读卡片与整屏阅读页共用）。不再在渲染层用 `indexOf(' · ')` 反解析标题字符串，因此 Agent 名含分隔符也不会解析错。

### 7. 提示行继续由 `surfaceHint` 生成

`src/render/footer/surface-hints.ts` 是 command surface 键位文案的唯一来源。面板直接渲染 `surfaceHint(surface)` 并按内区宽度裁剪，不复制 demo 的 `↑↓ 选项 · Enter 确认 · Esc 拒绝`，因此 hint 与 inline card 一致（`鼠标悬停/点击 · ↑/↓ 移动 · Enter 确认 · Esc 取消`），不会出现两套键位文案。

### 8. 正文使用剩余预算，取消固定 4 行上限

demo 的 4 行是"面板固有高度"的产物：它固定占用底部几行，剩下的才给正文。fullscreen 的 footer 预算是 `rows - MIN_TRANSCRIPT_ROWS`，80×24 时有 21 行可用，硬编码 4 行会让九行命令不可见——这是相对旧 choice card 的能力退化。因此把正文预算改为 `budget - fixed`：标题、命令分区头、选项窗口、间距与提示先结清，剩余全部给正文，只有内容本身放不下才截断。截断提示从裸 `…` 改为 `… 还有 N 行`，并在共享提示行补 `i 查看完整`。

### 9. 阅读模式使用 `SurfaceViewStore` 的独立滚动域，surface 只带模式标记

阅读模式需要滚动，但 `command-surface-view-model` 明确禁止 surface 携带滚动偏移或已排版行。沿用 `FilePickerController` 的既有模式：modal 只负责开关与键位，偏移写入 `SurfaceViewStore` 的 `preview` 域，渲染层从 `RenderState.commandView` 读取，中止/决议时丢弃。`surfaceScrollDomain()` 对"permission 变体 + `messageExpanded`"返回 `preview`；`surfaceScrollMetrics()` 与两侧渲染器共用同一份折行投影（`projectPermissionReaderRows`），杜绝末行滚不到。

fullscreen 阅读页走 `windowRows = 0` 的整屏路径（与 `/copy`、`/diff` 页同一机制），因此不需要新的浮层类型；inline 没有整屏能力，改用受 footer 预算约束的圆角卡片，并由共享 `renderCommandSurface` 的 choice 分支按阅读标记分派（它只需要预算、主题与阅读位置，不需要后端组合层的额外几何）。正文预算的减法由 `permissionReaderBodyHeight()` 提供，`SurfacePolicy` 只传容器基数（fullscreen 是整帧行数，inline 是 footer surface 预算），因此外壳行数只有一份。`status` 的同类算式也收进 `statusSurfaceBodyHeight()` 与 `calculateStatusSurfaceScrollMetrics()`，`app/ui` 的两个策略都退化为纯分派，不再持有任何 surface 规格算术。

阅读模式刻意只读：决议入口只在面板上，`i`/Esc 返回、Enter 被消费。这样"边读边误批"不可能发生。

### 10. 审批工作目录来自请求携带的执行目录

受管 worktree 的 Worker 执行目录是 `workspace.execCwd`，可能是 worktree 内的子目录；而 modal 一直能拿到的只是父会话 cwd。本轮让审批请求携带 `origin.cwd`（由 `executeSubagentToolCall` 用运行状态里的执行目录填充），`ToolApprovalPrompt` 用它作为 `messageMeta`；没有 origin（主 Agent）继续用会话 cwd，有 origin 但缺 cwd（旧调用方/恢复路径）则不显示。宁可少一行信息，也不给错误依据。

## Risks / Trade-offs

- **长命令可见性**：正文使用剩余预算，面板仍保留 transcript 保底行，因此矮终端下正文可能只剩 0–1 行 → 由 `i` 阅读模式兜底，提示行始终给出入口。
- **阅读模式引入滚动状态**：偏移只存在于 `SurfaceViewStore`，surface 仅带 `messageExpanded`；若后续把阅读模式复用到其他 surface，需要再次确认 domain 不冲突。
- **阅读模式隐藏选项**：整屏读页不发布 option 区域，用户必须返回面板才能决议 → 这是刻意的安全取舍；提示行明确写出"Esc 返回"。
- **cwd 依赖请求携带**：旧调用方或恢复路径没有 `origin.cwd` 时面板不显示目录 → 测试需覆盖 worktree、shared_cwd、主 Agent 与缺失四种情况。
- **`title` 的 ` · ` 拆分依赖字符串格式** → 拆分失败即整串加粗，不影响可用性；若将来标题本地化，只需改这一处拆分规则。
- **反馈占位符文案映射**：共享 surface 使用英文 `Type instruction for the model...`，面板展示中文 `输入给模型的修改建议`，与 question-surface 对 `Type your answer...` 的处理同构；占位符变化时面板退回原文显示。
- **小屏行数紧张**：堆叠反馈输入会多吃一行，预算不足时选项窗口会缩小到焦点项 + `n/total` → 与 demo 行为一致，且提示行与焦点项始终保留。
- **裁剪兜底**：面板自身保证 ≤ 预算，但若 footer 组装的其它槽位变化导致溢出，`constrainLayoutTail` 会从头部裁行 → 通过尺寸矩阵测试锁住 `rows = 面板行数 + windowRows`。

## Migration Plan

纯呈现变更，无数据迁移：变体字段可选，旧 surface（无 `variant`）继续走 choice card。回滚只需让 `ToolApprovalPrompt` 不再声明 `variant`，面板分派分支随之不再命中，inline 与 fullscreen 均回到现有卡片。
