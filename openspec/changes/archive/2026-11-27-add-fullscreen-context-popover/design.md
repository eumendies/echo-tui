## Context

三块现状决定了这次改动的形状：

1. **status line 的 `ctx` 段只是文本**。`createRightStatusSegments()` 把 `used/window` 压成 `ctx 42k/200k` 一段，`renderFullscreenStatusLine()` 为 `model` / `effort` / `title` 三段产出 footer 坐标区域，`ctx` 不在其中。点击它目前什么也不会发生。
2. **浮层系统只有两种用途**。`FullscreenPopoverSnapshot` 目前是 `list-picker`（模型 / 推理强度 / 会话切换，需要焦点、提交与滚轮）与 `notice`（瞬时通知，指针透明）。`frame-layout.selectFramePopover()` 按 `kind` 二选一分派，`renderFramePopover()` 各自渲染。context 卡两者都不像：它要遮挡、要接管指针关闭，但没有可选项、没有提交、也没有驻留时间。
3. **分类投影只服务 `/context`**。`src/render/footer/context-surface.ts` 内部有 `createContextSurfaceProjection()` 与 `SEGMENT_LABELS`：把 `ContextUsage.segments` 聚合成「系统提示词（含 Memory / Skills 子项）/ 工具 / 消息 / 推理」。它们是该文件私有函数，位置绑定在 footer 面板渲染器里。

`context-popover-demo.js` 已经把视觉验过一遍：通栏卡片贴 composer 上沿、宽屏双栏（左总览右明细）、窄屏堆叠、行不足时逐级丢明细。本次改动把它落到真实渲染层，并按交互约定调整三处：点击任意位置都关闭（不再区分卡片内外）、先丢表头再丢子项（表头信息价值最低）、不点亮 `ctx` 段（沿用列表浮层的降焦样式）。

## Goals / Non-Goals

**Goals**

- 不离开 composer 就能看清 context 构成：打开卡片不替换输入区、不移动 composer、不改变窗口几何。
- 复用既有浮层通道与几何规则：一帧至多一个浮层，卡片贴 composer 上沿、容量受会话窗口行数约束。
- 分类口径单一来源：`/context` 面板与 `ctx` 卡片读同一份投影，避免两处百分比对不上。
- 输入语义简单可预测：遮挡型、点任意位置关闭、`Esc` 关闭、其他按键关掉后继续交给下层。
- inline 后端零改动，`/context` 命令零改动。

**Non-Goals**

- 不做滚动。卡片内容定长（最多 12 行），超出预算按优先级降级而不是滚动。
- 不做卡片内的可选项、hover 高亮、复制按钮或跳转到 `/context` 的入口。
- 不新增 `Tab` 打开方式：`Tab` 已被 interaction mode 循环占用。
- 不改 `/context` command surface，也不把两者合并成同一个入口。
- 不改 `ContextUsage`、分类估算算法、usage 账本或主题字段。
- 不给 BTW 或只读子 Agent 视图加 `ctx` 入口（它们的 status line 不携带 `contextUsage`）。

## Decisions

### D1. 第三类快照 `context-usage`，走既有浮层通道

`types/fullscreen-popover.ts` 增加：

```ts
type ContextUsagePopoverSnapshot = {
  kind: 'context-usage';  // 帧布局据此外分流。
  title: string;          // 卡片标题，固定为「上下文占用」。
  usage: ContextUsage;    // 打开这一帧的真实 provider usage 快照。
};
```

它由 `ActiveInputResolver.getActivePopover()` 统一注入 `owner`，与列表浮层共用「一帧至多一个浮层」的规则，不引入第二个浮层来源，也不改 `FramePopover` 的 owner 语义。

选 `context-usage` 而不是复用 `list-picker`：列表快照的字段（`items` / `selectedIndex` / `badge`）对只读卡片全是噪声，而列表渲染器的焦点色带、`6–12 / 12` 区间提示、滚轮区域都不该出现。多一个变体只增加两处 `switch` 分支，换来两个渲染器互不牵连。

### D2. 遮挡型 + 单一遮罩区域

卡片从第 1 列起整行覆盖安全渲染宽度、向上铺开，因此走 `FullscreenOverlay` 的 `blocking` 分支，自动获得既有语义：整行替换合成、会话降焦、隐藏输入光标、抑制选区高亮与窗口滚轮区域。

指针只发布一条区域：

```ts
{kind: 'click', space: 'screen', owner, target: {kind: 'popover', action: 'dismiss'},
 rowStart: 1, rowEnd: rows, columnStart: 1, columnEnd: width}
```

卡片本体不额外产出 `keep` 区域。这是本次刻意与 demo 不同的一处：只读卡片没有需要保护的选择状态，点任意位置关闭比「卡片内点不动、卡片外才关」更符合「扫一眼就走」的用法，也省掉了给 `PointerClickTarget` 增加新动作的成本。`dismiss` 已经由 `createListPopoverConsumer` 的 `handleClick` 分支与 `popover` 处理器覆盖，新消费者只需把 `dismiss` 映射为 `close()`。

### D3. 分类投影抽成共享纯函数

新增 `src/render/footer/context-surface/shape.ts`，承载：

- `SEGMENT_LABELS`、`TOP_LEVEL_CATEGORIES`、`SYSTEM_PROMPT_CHILD_CATEGORIES`；
- `createContextUsageProjection(usage)`：顶层聚合（`system` = system + memory + skills，其余分类原样）与非零子项；
- `contextSegmentToken(category)`：分类到 `FooterThemeColors` 键名的映射；
- `humanizeTokens()`：从 `context-surface.ts` 迁出。

`context-surface/renderer.ts` 改为引用该模块并保留既有导出（`humanizeTokens` 继续从原路径 re-export），`overlay/context-popover.ts` 与 `usage-surface/{renderer,page-windows}.ts` 也只读这一份，因此 humanizer 在仓库里只剩一处实现。两个文件收进 `context-surface/` 目录，与 `resume-surface/{renderer,preview}.ts`、`usage-surface/{renderer,page-windows}.ts` 的既有组织方式对齐。

备选方案是让 overlay 直接 import `context-surface.ts`：能跑，但会把 footer 面板的边框/行预算代码拖进浮层，且让「overlay 依赖 footer 渲染器」变成事实上的耦合。抽纯函数文件没有这层代价。

### D4. 行预算与降级顺序

几何与列表浮层保持同源：

```
capacity = min(windowRows - reserve, anchorRow, MAX_CONTEXT_POPOVER_ROWS)  // reserve 与列表一致：windowRows >= 7 时留 2 行
topRow   = anchorRow - lines.length                                        // anchorRow 即 composer 首行，卡片不覆盖它
```

固定上限 12 行（demo 的经验值，够放下总览 + 全部子项）。宽度取 `safeRenderWidth()`；可用宽度 ≥ 72 且预算 ≥ 5 时双栏（左总览、右明细），否则单栏堆叠。

降级顺序（从最易丢到最不易丢）：

1. 上下内边距；
2. 「用量构成 / tokens / 占已用」表头；
3. Memory / Skills 子项；
4. 顶层分类明细（从末尾分类开始丢，保留顺序靠前的分类）；
5. 剩余容量行。

`已用/窗口 + 百分比` 摘要行与 gauge 属于最后保留项；预算不足 2 行时渲染器返回 `null`（不绘制，也不发布区域），与列表浮层「无空间不画」的边界一致。

### D5. 输入消费者：只读浮层端口

`active-input-resolver.ts` 增加一个最小端口：

```ts
type InfoPopoverInputPort = {
  isActive(): boolean;
  handleEvent(event: InputEvent): boolean;
  getSnapshot(): ContextUsagePopoverSnapshot | null;
  close(): void;
};

function createInfoPopoverConsumer(id: string, port: InfoPopoverInputPort): InputConsumer;
```

不复用 `createListPopoverConsumer`：列表端口要求 `activate(index)` 与 `handleWheel`，为只读卡片实现两个空方法会让「没有选项」变成需要解释的约定。新消费者只映射 `popover.getSnapshot` 与 `popover.handleClick → close()`，不声明 `handleWheel`，因此既不会产出滚轮区域，也不会接管滚轮。

### D6. 键盘语义：`Esc` 关闭，其他键关掉后放行

与列表浮层和 `/context` 面板的既有习惯一致：

- `Esc` → 关闭并返回 `true`（消费）；
- 其他任何语义事件 → 先关闭、返回 `false`，由下层消费者继续处理（打字即回到 composer，斜杠命令照常提交）。

不实现「任意键消费」：`/context` 面板关闭后不留下输入影响，而浮层若把字符吞掉，用户会以为键盘失灵。

### D7. 数据每帧读取，usage 失效即消失

控制器不缓存 `ContextUsage`：

```ts
open(): void;                                  // 无 usage 时直接返回，不进入 active。
isActive(): boolean;                           // opened && getUsage() !== null
getSnapshot(): ContextUsagePopoverSnapshot | null;
close(): void;
```

`getSnapshot()` 每次返回当前 provider usage 的副本，因此流式回合中到达的新 usage 会让卡片数字跟着更新，不需要重开。usage 被清空（切换模型、`/clear`、恢复会话）时 `isActive()` 立刻变 `false`：浮层不再投影，输入自动回到 composer，不会出现「没有卡片却占着输入」的空状态。

### D8. 装配：只接 fullscreen，`ctx` 段新增 target

- `ComposerControlId` 增加 `'context'`，`STATUS_LINE_TARGETS` 增加 `ctx → {kind:'composer', control:'context'}`；
- `createFullscreenUi()` 创建控制器，`appContext` 的 `Pick` 增加 `getContextUsage`；
- composer 指针处理器在 `session` 分支之后增加 `context` 分支，沿用既有 `blocked` 门控（模态提示、只读子 Agent 视图）但**不加** `responding` 门控：卡片是只读信息，允许运行中查看，与 `/context` 的 `allowDuringAssistantTurn` 一致；
- `inputConsumers` 顺序：`status-line-popover` → `context-popover` → `session-picker`。三者互斥（遮罩挡住其它入口），顺序只用于固定优先级链的稳定性；
- `renderFullscreenComposerSurface()` 的 `pickerOpen` 参数把 `context-usage` 也视为真，复用列表浮层的「可选段降焦」样式；`ctx` 段本身不额外点亮（本次选定方案）；
- `selectFramePopover()` 对 `context-usage` 沿用 `rows > 1 && !hasCommandSurface` 门控。

inline 后端不创建控制器、不注册指针处理，`ctx` 段保持纯文本。

### D9. demo 退役

按 `add-fullscreen-notice-popover` 的先例处理：`test/demo/context-popover.test.js` 的视觉基线迁移为 `test/render-fullscreen/context-popover.test.js`（120x24 双栏、34x20 堆叠、34x9 降级、16x20 窄屏、极矮只剩摘要），断言对象换成真实 `RenderState` + 主题渲染结果；随后删除 `scripts/demos/context-popover.js`、根目录 `context-popover-demo.js` 与该测试。

## Risks / Trade-offs

- [风险] 卡片是遮挡型，打开时会话文字降焦、光标隐藏，掩盖了「输入区其实还在」这一点 → 卡片贴 composer 上沿、composer 与 status line 保持在浮层之外照常绘制，关闭即恢复；文档与提示行（右对齐 `Esc`）说明退出方式。
- [风险] 行预算降级容易在阈值附近出现观感跳动（宽度 71/72、预算 4/5） → 阈值固定为常量、只依赖终端宽度与 `windowRows`，并用表格驱动测试锁定 5 组尺寸。
- [风险] 把分类投影抽离 `context-surface.ts` 可能让 `/context` 面板出现回归 → 先抽函数、保持原导出与既有 `test/render/footer.test.js` 断言不变，再接新渲染器。
- [风险] `ctx` 段在窄屏降级里排在被丢弃的倒数第二位（`rate → approval → dir → ctx → title`），入口可能先于标题消失 → 保持既有顺序：`ctx` 是附加信息入口，`title` 是导航入口，且这一顺序已有 spec 约束，本次不改。
- [权衡] 点击卡片任意位置关闭，无法在卡片内做「拖选复制数字」 → 接受；卡片只提供概览，需要复制或细看时用 `/context` 面板。
- [权衡] 每帧调用 `getUsage()` 会复制一次 `segments` 数组 → 只在浮层打开期间发生，量级是 6 个元素，可忽略。

## Migration Plan

- 无数据迁移、无配置变更、无依赖变更。
- 顺序：先抽共享投影并保持 `/context` 测试通过 → 落类型与渲染器（含纯渲染测试）→ 接控制器 → 接输入链与装配 → 退役 demo 与更新文档。每一步都能独立通过 `npm run typecheck` 与 `npm test`。
- 回滚：撤销本变更的提交；卡片不写入任何持久化状态，回滚后不留残留数据。

## Open Questions

- 是否需要在卡片内提供「打开 `/context` 面板」的快捷键（本变更不做）。
- 卡片是否需要记住上次位置或折叠状态（本变更不做，始终贴 composer）。
- 是否给 `ctx` 段在浮层打开时加点亮样式（本次按「与列表浮层一致降焦」处理）。
