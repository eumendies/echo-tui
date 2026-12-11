## Context

四条现状决定了这次改动的形状：

1. **浮层通道已经完整**。`ActiveFullscreenPopover` + `ActiveInputResolver.getActivePopover()` + `createPopoverPointerHandlers()` 已经支持「任意输入消费者提供一份快照」；`frame-layout.ts` 负责渲染成遮挡型矩形、遮罩区域与菜单项区域；`app-renderer` 每帧读取一次。新增浮层不需要新的合成机制。
2. **渲染器只差一层泛化**。`overlay/status-line-popover.ts` 已经实现通栏卡片、header + `Esc`、焦点条、选中行背景、悬停色、窗口化、遮罩点击与滚轮区域；它唯一的模型专属部分是 `menu === 'model'` 决定的标题、provider 右栏与 `还有 N 项` 提示。
3. **status line 已经是可点控件**。`STATUS_LINE_TARGETS` 把模型段与推理强度段映射成 `{kind:'composer', control}` 区域，`main.ts` 的 composer 指针处理器按 `control` 调 `statusLinePopover.open()`。会话标题段目前只有文本，没有区域。
4. **会话切换事务已经存在**。`/resume` 的 `confirmResumeData()` 是 `session.close()` → `transcript.loadSession()` → `stopSessionTasks(leavingSessionId)`；`appContext.loadTranscriptSession()` 会清空排队消息与历史引用、恢复 change history / 模型 / 授权。

另有一条环境事实：`ui.mouseInteractionEnabled` 默认 `false`，而 fullscreen 状态行的可点区域正是按该设置产出（`renderFullscreenStatusLine` 的 `mouseEnabled`）。所以本次入口只在开启该设置时可用。

## Goals / Non-Goals

**Goals**

- 在 composer 上方用一次点击完成会话切换，不需要进入整屏页面。
- 复用既有浮层机制与渲染器，不复制遮罩、窗口化、滚轮逻辑。
- 切换事务与 `/resume` 同源，不引入第二套会话切换路径。
- inline 后端与键位表零改动。

**Non-Goals**

- 不做键盘快捷键打开（用户决定：只用鼠标点击；后续补一条键位不冲突）。
- 不做会话预览列（浮层是单列，与 demo 一致）；不引入按选中项异步加载预览。
- 不在运行中打开或排队切换（用户决定：运行中只提示）。
- 不做会话重命名、删除、分组标签或搜索过滤。
- 不做按屏翻页键：列表可见行数只由渲染器按终端高度推导，控制器拿不到同一份来源，`Home`/`End` 与方向键已够用。
- 不改变 `/resume` 页面的任何行为，也不在浮层里提供删除。

## Decisions

### D1. 会话浮层复用 status line 浮层通道，快照泛化为列表型

`StatusLinePopoverSnapshot` 从「模型/effort 专用」泛化为列表快照：`title`、`items[{label, meta?, badge?}]`、`selectedIndex`——「当前会话」这类状态标记是条目自带的 `badge`，渲染器不为某个菜单预留专用字段。会话浮层是同一形状的第三个实例，`menu` 语义留在各自控制器里，渲染器不感知。

**为什么不新写一个 `session-popover.ts`**：复制的是 170 行遮罩/窗口化/悬停/区域代码，而三个浮层唯一的差异是标题文案与行内容；泛化之后新增浮层只是新增快照变体。

### D2. 入口只有鼠标点击状态行会话标题段

`ComposerControlId` 增加 `'session'`，`status-line.ts` 把标题段纳入 `STATUS_LINE_TARGETS`；`main.ts` 的 composer 指针处理器按 `control` 分派到会话控制器。**门控沿用 `ui.mouseInteractionEnabled`**（与模型/推理强度段完全同一条规则），设置关闭时状态行不产出任何区域。

不在标题后追加 `▾`：用户明确不要；可发现性由 hover 变 `white` 与既有 placeholder 提示承担。

**代价**：没有键盘入口，且默认设置下不可达。补一条 `INPUT_EVENTS` + key parser 映射即可，不冲突，留作后续。

### D3. 运行中不打开，点击只提示

助手回合进行中（`turnContext.responding`）点击标题段时，系统 SHALL NOT 打开浮层，SHALL 通过 `notices.notify({level: 'warning', ...})` 给出一条中文提示。门控放在 `main.ts` 的指针处理器里（与 `statusLinePopover.open()` 同一处），控制器不感知 turn 状态。

**为什么不排队切换**：排队需要一个「turn 结束再切换」的待办状态与竞态处理（中断、pending dispatch、回调迟到），而这些复杂度只换来一次点击的省事；提示后让用户重试更简单，也避免切换与流式回调交错。

### D4. 切换事务复用 `/resume` 的既有顺序

不重写事务，直接复用 `createCommandHost` 暴露的 `transcript` 端口（`/resume` 用的同一份实现）：

```
transcript.getCurrentSessionId()            // 离开会话身份；未落盘时为 null
  → transcript.loadSession(target)          // false: 保持原会话 + notify
  → transcript.stopSessionTasks(leaving)    // 先加载成功再停旧会话任务；自带空值守卫
```

`loadSession` 端口内部就是 `appContext.loadTranscriptSession` + `clearContextUsage` + `renderResizeRecovery`，并自带「清空排队消息、清空历史会话引用、恢复 change history / 模型 / 授权」。这样浮层与 `/resume` 只有一条代码路径，未来改动不会漂移；端口语义已由 `test/app/compacted-transcript-residency.test.js` 钉住。因为运行中已被 D3 挡掉，这里不需要任何中断逻辑。

**为什么事务留在 `main.ts`**：控制器只表达「用户选了哪个会话」，重绘与整屏重建属于组合根；这与 `StatusLinePopoverController` 只拿 `onChange`/`onError` 的分工一致。

### D5. 列表来源与「当前」标记

候选来自 `transcriptContext.listSessionSummaries()`（当前 cwd、按 `updatedAt` 降序，与 `/resume` 同源），打开时同步读取一次，不做异步预览。当前项由 `getCurrentSessionId()` 判定；新会话尚未落盘时它为 `null`，列表里也不会出现该会话，因此不显示任何「当前」徽标。

空列表（当前目录没有持久化会话）时 SHALL NOT 打开浮层，改用提示说明无可切换会话。

### D6. 渲染器泛化，溢出提示统一为可见区间

通用渲染器接收快照自带的标题与条目；每条右栏信息由快照给出（模型：provider；会话：更新时间），当前项整行追加「当前」徽标。列表溢出时底部显示 `start+1–end / total` 可见区间，替代原有的 `还有 N 项`。

**为什么统一**：同一份渲染器出现两种溢出文案会立刻分叉；区间行信息量严格更高。**代价**：模型与推理强度浮层的可见输出随之变化，相关断言需要同步更新。

### D7. 窗口化沿用既有实现

沿用 `start = max(0, selectedIndex - visibleRows + 1)` 的尾部锚定，不引入 demo 的 `offset` 记忆：选中项在窗口内移动时首行不动，`Home`/`End` 会直接跳到首尾窗口。会话通常十几条，可接受；引入 offset 需要额外的滚动状态与渲染/命中共用推导。

### D8. inline 不受影响

标题段区域只在 fullscreen 的 `renderFullscreenStatusLine` 里产出；`createLeftStatusSegments` 的文本保持不变（不加 `▾`）。inline 既不产出区域也不投影浮层，状态行与 composer 渲染逐字节不变。

## Risks / Trade-offs

- [风险] `ui.mouseInteractionEnabled` 默认关闭，功能默认不可达 → 文档与提示里写明前提；后续可补键盘快捷键（不冲突，成本约 10 行）。
- [风险] 泛化渲染器改变模型/推理强度浮层的溢出提示 → 统一测试覆盖三种列表的区间行，避免只测会话。
- [风险] 会话很多时尾部锚定窗口 + `Home`/`End` 跳窗 → 与既有模型菜单行为同构，接受；需要时再加 offset。
- [风险] 切换会清空排队消息与历史会话引用（`loadTranscriptSession` 的既有语义）→ 在规范里显式写明，避免被当成缺陷。
- [权衡] 运行中不切换 → 少一次点击的省事，换来无中断竞态与无「待切换」中间态。
- [权衡] 浮层不含预览 → 单列更紧凑，但选错会话的成本由「标题足够可读」承担；预览留给 `/resume`。

## Migration Plan

- 无数据迁移、无配置变更、无新增依赖。
- 顺序：先泛化快照与渲染器（模型/effort 行为保持可通过，只是溢出提示变化），再接状态行标题段与指针分派，最后写控制器与切换事务；每步可独立跑通测试。
- 回滚：删除标题段的 `STATUS_LINE_TARGETS` 条目与控制器装配即回到现状，渲染器泛化可保留（模型/effort 不受影响）。

## Open Questions

- 是否需要键盘入口（例如 `Ctrl+R`）——本次按用户决定不做。
- 是否需要在浮层里显示会话消息数或分组标签——本次只给标题与更新时间。
- 是否把「运行中」的判定放宽到「有后台子 Agent 或 shell 任务」——本次只看主 assistant turn。
