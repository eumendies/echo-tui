## Context

fullscreen 后端把会话投影写进 `LineBuffer`，每帧按 `windowRows` 取窗口切片，再由 `composeFullscreenFrame` 合成整帧。鼠标链路是 `PointerFrame`（区域集合）+ `PointerRouter`（命中与派发）+ `PointerHandler`（语义动作）：

- 当前只派发 `activate`（按下）与 hover；`MouseInputEvent.phase === 'up'` 已被解析但无人消费。
- 会话窗口只发布 `wheel` 区域（`createViewportWheelRegions`），没有任何可拖拽的点击区域。
- 终端处于 `?1003h` 模式（hover 需要），拖动移动事件可以拿到，但应用没有消费方。

约束：

- 选区必须跟随滚动。窗口位置由「缓冲行数 + 距底部偏移 + 窗口高度」推导，屏幕行号不是稳定标识；把选区绑在屏幕行上会在滚动后错位。
- 行内容带 ANSI 与主题底色（代码块、diff），选区高亮不能破坏既有背景。
- 渲染层不应直接依赖 `src/app/clipboard.ts`（app 层实现）；复制由组合根完成。
- 既有输入优先级、hover 与点击语义不能改。

## Goals / Non-Goals

**Goals**

- 在会话窗口内用鼠标拖选文本，松手后写入系统剪贴板。
- 选区随 viewport 滚动、回看、流式追加、缓冲头部裁剪保持正确。
- 选区高亮可读且不破坏行内既有背景；浮层打开时不绘制。
- 单击窗口不产生选区、不复制；Esc 清除选区。

**Non-Goals**

- 双击选词、三击选行、块级选择。
- 拖到窗口边缘自动滚动。
- tmux/终端原生选区透传或 OSC52 复制（先用本地剪贴板命令）。
- 选择 pending（未提交流式尾部）内容；只允许选择已提交缓冲行。

## Decisions

### D1. 选区用缓冲绝对行号 + 显示列

```ts
type SelectionPoint = {line: number; column: number}; // line: 缓冲绝对行，0-based；column: 显示列，1-based 含端点
type TranscriptSelection = {anchor: SelectionPoint; head: SelectionPoint};
```

屏幕行在每帧都会因滚动、追加、裁剪而变化，缓冲绝对行才是稳定标识。渲染时用 `firstIndex`（窗口首行的缓冲下标）把缓冲行换算回屏幕行；滚动只会改变这个偏移，选区自动跟随。

备选：保存「距底部行数」——追加时同样要补偿，且回看时语义更绕，否决。

### D2. 窗口切片必须同时给出缓冲下标

`getBufferWindow` / `takeConversationTail` 只返回行数组，无法把屏幕行映射回缓冲。新增 `getBufferWindowWithIndex` / `takeConversationTailWithIndex`，返回 `{lines, firstIndex, committedCount}`：

- 屏幕行 `s < committedCount` → 缓冲行 `firstIndex + s`；
- `s >= committedCount` 属于 pending 尾部，不可选。

原函数改为调用新函数并取 `.lines`，保持既有调用方不变。

### D3. 高亮在 dim 之后、浮层之外

合成顺序：窗口行 dim → 选区高亮 → footer/浮层。实现上在 `composeFullscreenFrame` 之后、`paintFrame` 之前逐行叠加；浮层存在时跳过（浮层整行替换会覆盖选区，且遮罩期间不应显示旧选区高亮）。

高亮算法：进入选区压一层主题选中背景，区间内遇到 SGR 后重新压一次（SGR 可能改写背景），离开区间时恢复进入前的背景（跟踪 `48;5` / `48;2` / 16 色背景 / 49）。这样 diff 的增删行、代码块底色都不会被选区块洗掉。

解析 SGR 时必须整段跳过 `38`/`48`/`58` 的扩展色参数：用户消息行是「整行 `48;5;235` 底色 + `38;2;0;170;170` 前缀色」，把 RGB 通道里的 `0` 当成 reset 会让选区外的整行丢掉底色，出现肉眼可见的缺口。

### D4. 拖拽与点击互斥

窗口新增 `{kind:'transcript', action:'select'}` 区域（`space: 'screen'`，覆盖整个窗口）。`PointerRouter` 维护拖拽状态：

- `down` 命中该区域：记录起点、开始拖拽，**不派发 `activate`**；
- `move` 且按钮仍按下：更新终点并请求重绘，**不更新 hover**；
- `up`：结束拖拽，返回选中文本；
- 起点与终点相同（单击）：清除选区、不复制。

区域顺序沿用 `footer → 浮层 → 窗口滚轮`，窗口选区区域插在浮层之前，浮层打开时由遮罩先命中，避免拖选穿透。

### D5. 指针协议增加可选的拖拽入口

```ts
type PointerHandler = {
  ...;
  handleSelection?(phase: 'start' | 'move' | 'end', point: {row: number; column: number}): void;
};
```

不扩展 `handlePointer` 的 `phase`：点击语义（hover/activate）与拖拽语义（start/move/end）的目标不同，混在一个方法里会让所有既有 handler 都要处理新阶段。拖拽只对命中 `transcript/select` 区域的 handler 派发。

`resolveTrackingMode` 把「有 `handleSelection` 的区域」视为需要 move 上报，保持 `?1003h`。

### D6. renderer 返回文本，组合根负责复制

`AppRenderer` 增加可选端口：

```ts
type TranscriptSelectionPort = {
  beginSelection(row: number, column: number): boolean;
  updateSelection(row: number, column: number): void;
  endSelection(row: number, column: number): string | null;
  clearSelection(): void;
  hasSelection(): boolean;
};
```

`endSelection` 返回 `extractSelectionText(buffer.lines, selection)` 的结果，main 调用 `writeClipboardText` 并 emit 本地提示。renderer 不 import 剪贴板实现，inline renderer 不实现该端口。

**已定取舍**：复制成功后**保留**选区高亮（作为「复制了哪一段」的确认，下一次按下/Esc 才清除），成功不写本地提示，避免每次拖选都往 transcript 里插一条记录；只有失败才提示错误。这与 `/copy` 的成功路径（直接关闭面板、不产生记录）一致。

### D7. 生命周期

- 缓冲头部裁剪：`appendLines` 返回 `trimmed`，按它平移选区行号；整段越界则丢弃。
- 破坏性重建（`renderInitial` / resize 恢复 / 投影重建）：清空选区，因为行内容已重建、列宽可能变化。
- Esc：输入层的 composer fallback 之前清除选区；若选区存在，Esc 只清选区、不中断 assistant turn。

### D8. 分批交付

1. 选区纯函数 + 窗口索引（可独立测试）。
2. renderer 集成：状态、映射、高亮、复制文本。
3. 指针路由与接线：`handleSelection`、main 注册、Esc 清除。
4. 测试补齐、文档与手工走查。

### D9. 边界自动滚动由 tick 驱动，滚动后必须重钳制选区头

指针到达窗口边界时按固定节奏继续滚动，`50ms` 一行。

- **上边界没有窗口外的行**：会话窗口第一行就是屏幕第一行，终端最小只报到 `row = 1`，所以「`row < 1`」永远不成立——按坐标判定会让向上拖动完全不滚。这里改用「停在窗口首行 **且** 本次拖拽到过更下方」推断向上意图：从首行按下再横向拖动属于普通选字，不能触发滚动，否则在第一行选几个字就会被自动滚走。下边界是 footer，`row > windowRows` 直接可用。

- **为什么需要 tick**：终端在指针静止时不发送移动事件。只在收到 move 时滚一次，用户必须反复抖动鼠标才能继续，否决。
- **为什么滚动后要重钳制**：选区头钳制在「当时的窗口边界行」。滚动后该行会滑进窗口内部，选区就不再贴边，视觉上永远落后一行。因此在绘帧前用记录的原始指针坐标重算头部，一次绘制完成，不做「滚一帧、再改头、再绘一帧」的两段式。
- **停止条件**：指针回到窗口内（`edge === null`）、释放（`end`）、Esc、以及 `scrollViewport` 返回 null（已到缓冲头/尾）。缓冲边界兜底意味着即使终端丢失 `up` 事件，最多滚到边界后自然停住，不会无限滚。
- **越界期间列不生效**：指针在窗口外时水平位置没有意义，沿用鼠标列会让首行只选中一段（拖到顶部却只选到第 40 列），复制结果像缺角。因此越界时头部列固定为窗口首列/末列，边界行整行选中；指针回到窗口内立刻恢复按列精确拖选。
- **速度**：固定 1 行/50ms（约 20 行/秒）。滚轮的 3 行/次不适合持续滚动；"越界越远越快"会让行为在慢终端上难以预测，不做。
- **归属**：节奏与生命周期放在 `src/app/pointer/selection-autoscroll.ts`，滚动本身仍由 coordinator 发布新帧；renderer 只负责「边界意图」与「重钳制」，不持有 timer。

### D10. 滚轮与拖选无视 `ui.mouseInteractionEnabled`

这两项是 fullscreen 的基础能力，关闭设置会把用户逼进死胡同：alternate screen 没有终端 scrollback，鼠标一关就既不能滚也不能选，等于会话历史不可访问。

- **作用域**：该开关只保留对状态栏（模型/推理强度段与浮层）这类可选交互的控制；`resolveTranscriptHitArea` 因此只看窗口高度，不再读设置。
- **后果一**：fullscreen 恒定上报鼠标（选区区域带拖拽入口 ⇒ `?1003h`），宿主终端的原生拖选让位；需要原生选择时按 Shift 拖拽——路由层在按下阶段就拒绝带 Shift 的事件，多数终端的 `XTSHIFTESCAPE` 默认也把 Shift 留给终端，两侧语义一致。
- **后果二**：「回到底部」是可点击控件，归该开关管：关闭时整行隐藏（首行保持空槽位、footer 行数不变），而不是显示成点不动的死按钮。回看态仍可继续用滚轮操作，不会卡死在顶部。
- **代价**：不能再用"关掉设置"换取 fullscreen 里的终端原生选择；这是刻意的，交替屏幕下原生选择本来就缺 scrollback。

### D11. 选区状态由独立控制器持有

选区是「视图状态」而不是「每帧输入」，因此不放进 `RenderState`：它跨帧存在、绑定渲染产物（折行后的行、ANSI、列宽），并且必须随视口滚动与缓冲裁剪一起平移。这类状态在 renderer 里已经有先例（`LineBuffer`、`TranscriptViewport`、`FramePaintState`）。

职责切成三块：

| 模块 | 拥有 |
|---|---|
| `transcript/selection.ts` | 纯计算：列区间、文本提取、单行高亮、裁剪平移 |
| `transcript/selection-controller.ts` | 选区与拖拽状态、屏幕坐标 ↔ 缓冲行换算、几何快照 |
| `app-renderer.ts` | 绘帧时同步几何、把 `highlight` 结果合帧、滚动后触发重钳制 |

控制器直接实现 `TranscriptSelectionPort`，`AppRenderer.selection` 就是该实例，没有转发层；`main.ts` 与 Esc 路径完全不用感知这次拆分。归属规则写在这里，避免下次再争：**renderer 拥有绑定渲染产物的跨帧视图状态（视口、选区）；app 拥有输入路由与副作用（剪贴板、提示）；`RenderState` 只传每帧输入。**

## Risks / Trade-offs

- [Risk] 每帧重建选区高亮带来额外字符串处理 → 只在选区存在时执行；`paintFrame` 仍只写变化行。实测长行（200 列）× 50 行的重建耗时可接受。
- [Risk] 宽字符边界切出半个字符 → 列切片与高亮都按 grapheme 整字处理，跨界保留整字。
- [Risk] 与 dim 叠加后选中背景偏亮/偏暗 → 使用主题 `selectionBackground`；开启浮层时干脆不绘制。
- [Risk] 拖拽与 hover 抢事件 → 拖拽期间直接跳过 hover 更新；`up` 后 hover 在下一帧恢复。
- [Risk] 用户误以为窗口内单击可复制 → 单击（空选区）明确不复制。
- [Risk] 终端在指针移出窗口后不再上报 `up` → tick 以「滚不动」为兜底停止条件；Esc 与 shutdown 也显式停表。
- [Risk] 自动滚动每 50ms 写一次终端 → 复用了整帧 diff，只有真正变化的行会写出。
- [Trade-off] 不做双击/三击 → 首版只保证"拖选 + 复制 + 跟随滚动"，词/行粒度另案。

## Migration Plan

- 无数据与配置迁移；行为是新增，不改变既有鼠标操作。
- 回滚：撤掉区域发布与 handler 注册即可，选区模块无外部状态。

## Open Questions

- 是否把 `?1003h` 降为 `?1002h`（只报按键期间移动）以降低事件量——hover 需要 1003，暂不动。
- 是否补双击选词 / 三击选行；首版只保证拖选 + 复制 + 跟随滚动。
