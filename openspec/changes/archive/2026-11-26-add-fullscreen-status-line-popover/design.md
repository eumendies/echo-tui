## Context

三块现状决定了这次改动的形状：

1. **status line 只有字符串**。`renderStatusLineText()` 内部已经在用 `StatusSegment[] = {key, plain, rendered}` 组装并按宽度降级丢弃低优先级段，但 `joinStatusSegments()` 拼完就丢掉了每个段的显示列范围。要让它可点，先得把区间留下来。
2. **整帧只有两层**。`composeFullscreenFrame(windowLines, layout)` = 窗口补齐 + 追加 footer；`paintFrame` 逐行以 `cursorTo(row, 1) + reset + 内容 + EL` 覆写，因此"只覆盖某一列区间、两侧保留会话"只能在**帧字符串**里按列拼接实现。
3. **区域模型已支持层级**。区域是单一列表 + `kind`/`space` 标签，命中倒序遍历（后写者在上）；`space: 'screen'` 的行是屏幕绝对行，覆盖会话区的浮层天然可表达。

约束：inline 的编排、输出和鼠标行为不变；fullscreen 专用 UI 不再进入 inline surface，双方只复用不依赖输出后端的绘制和布局部件。

## Goals / Non-Goals

**Goals**

- status line 的 model / effort 段可 hover 高亮、可点击打开贴住 composer 上沿的通栏选择面板。
- 浮层矩形内完全不透明，矩形外仍显示会话内容。
- 菜单支持键盘与鼠标选择，提交复用既有会话级模型通道。
- 浮层不改变 footer 行数、`windowRows` 与 `footerTopRow`，打开/关闭不引起视口跳动。

**Non-Goals**

- 不做菜单内搜索或独立于焦点的滚动位置（项过多时裁剪并提示剩余数量）。
- 不做标题编辑、effort 内联编辑、其它浮层（命令面板、文件搜索等）。
- 不做半透明/渐变等视觉特效——"不透明"是唯一的渲染语义。
- 不改变 inline 的 status line 外观、键位或鼠标行为。

## Decisions

### D1. fullscreen 自己组合 composer 和状态栏

`render-fullscreen/footer/composer-surface.ts` 以共享的编辑状态组合输入框、引用、排队提示、slash 建议及状态栏；只读子 Agent 视图复用同一 fullscreen 状态栏，不渲染输入框。两种后端复用 `render/footer/composer-parts.ts` 的输入框绘制部件、`render/footer/status-line-segments.ts` 的状态段内容与默认配色，以及文本宽度和坐标运算，不复用彼此的 composer surface。命令面板和 modal 不在此次迁移范围内。

`render-fullscreen/footer/status-line.ts` 同时返回文本和该行的局部指针区域；它拥有各段的点击目标、悬停和浮层退焦样式。帧布局只平移、裁剪和合并区域，不识别具体段。悬停的整段可见文字（包括窄屏裁剪后的前缀和 effort 标签）使用主题 `white`，不改底色、不加下划线。inline 保持既有纯文本投影，不读取浮层或悬停状态。

只读子 Agent 视图显示该 run 的模型与推理强度，但不生成其命中区域或悬停样式；主会话和 `/btw` 仍可点击。菜单入口用当前视图拦住切窗前遗留的状态栏命中，不影响视口滚轮或「回到底部」。

### D2. 浮层用矩形表达，整行覆盖

```ts
type FullscreenOverlay = {
  topRow: number;  // 屏幕内 0-based 起始行
  lines: string[]; // 每行恰好覆盖安全渲染宽度
};
```

`footer/status-line-popover.ts` 和状态栏同目录，产出屏幕坐标的浮层；顶层 `frame-layout.ts` 的 `composeFullscreenFrame()` 把矩形内的每一行整行替换为 `reset + 浮层行 + reset`，两端复位隔离底层样式。会话投影与退焦配色留在 `transcript/`。

早期设计按显示列拼接（`左片段 + 浮层行 + 右片段`），为此实现过 `sliceByColumns`；D6 把面板定为安全全宽后左右片段恒为空，该机器连同它的列切片测试一并删除。**将来若真出现部分宽度卡片，应重新引入列切片，不要在类型里预留 `leftColumn`**：恒为 1 的字段只会让调用方误以为存在窄卡片路径。

### D3. 图层即数组顺序，不新增协议字段

浮层打开时，帧的区域列表末尾依次追加：遮挡区域（整屏，`target: {kind:'popover', action:'dismiss'}`）与菜单项区域（`space: 'screen'`，覆盖矩形内的行与列）。区域的 `owner` 是生效的消费者身份。命中倒序遍历 + 后写者在上，于是：菜单项 > 遮挡层 > 其它一切，而路由层与注册表的实现不需要改。

遮挡区域同时覆盖 footer 行（`space: 'screen'` 的行是绝对行，可以覆盖任意行），因此点击输入框也会先关闭浮层，不会穿透。

鼠标启用且存在未显示项时，追加覆盖浮层矩形的 `wheel` 区域，指向 `popover` 栏位。关闭浮层前始终不发布会话视口的滚轮区域，滚轮不会穿透到会话。

### D4. 输入由独立 popover 消费者接管

新增 `status-line-popover` 消费者，插在 modal（包括审批、提问和文件选择器）之后、command / composer 之前：`↑/↓` 改选中、`Enter` 应用、`Esc` 关闭；其余键先关闭浮层再把事件交回下层，避免"打字打到一半变成菜单操作"。浮层关闭后该消费者 `isActive()` 为 false，链路上不留常驻拦截。

`ActiveInputResolver` 只投影当前生效消费者的浮层快照。`main.ts` 只向 fullscreen renderer 注入 `getActivePopover()`，renderer 每帧读取一次并交给帧布局；快照不经 `RenderState`。同一个消费者身份标记绘制出的点击和滚轮区域，派发时会重新检查仲裁结果。高优先级 modal 接管时，该帧不绘制浮层，未刷新的旧区域也不会把事件派发给浮层或穿透。每帧至多有一个浮层；新种类通过快照的 `kind` 分派布局，不引入独立的浮层栈。

面板内每次滚轮报告与方向键复用相同的单步焦点移动，边界停止；可见切片继续按焦点推导，不新设滚动状态，不提交。

### D5. 提交复用既有模型通道

选中项通过 `ModelContext.selectModel()` / `selectEffort()` 提交（与 `/model` 命令、`Ctrl+T` 调节同一路径），保持"会话级设置、不改写用户级默认配置"的既有语义。失败时关闭浮层并通过既有本地提示通道报错，保留当前选择。

### D6. 尺寸策略

- 两个选择面板都占满终端安全宽度，从 composer 第一条可见行的上一行向上展开。锚点由 composer 布局提供，按裁剪后的屏幕位置换算；面板可覆盖 spacer、引用及排队提示，不覆盖 composer 本身，不增减 footer 的行。空间充足时保留两列内边距与原有标题留白。模型名在左，provider 按每行剩余空间右对齐，空间不足时截断，窄屏仍可省略该列。
- 高度不超过会话窗口与 12 行；选项超出时优先保留键盘焦点与剩余数量提示。极小窗口至少保留一个可操作项。
- 卡片用主题局部底色和内边距区分层次。两个面板都用主题竖条（默认 `▌`）和强调底色表示键盘焦点；初始焦点在生效项，方向键只移动焦点，不提交。打开时隐藏输入光标、降低相关状态段的强调色，composer 边框与正文保持正常样式。合成帧时将会话的视觉前景向其底色混合 30%，保留底色、颜色差异和文本属性；默认终端颜色用主题估算，不铺色块。绘制面板前后复位样式，点击仍由屏幕级遮挡区域拦截。

## Risks / Trade-offs

- [风险] 按列拼接是本项目最易出错的一类代码（CJK 宽字符、背景色、SGR 断点、行尾不足）→ 独立纯函数 + 表格驱动测试先行，接入前单独验证；接线步骤放在最后。
- [风险] 浮层遮住会话窗口内部分内容 → 属预期语义（"框内不透明"），关闭后由帧 diff 原样重绘；矩形外仍可见。
- [风险] 菜单区域与将来 transcript 控件在同行重叠 → 数组顺序已定义层级（浮层在后），无需额外规则。
- [风险] 极小终端（`windowRows` 最小 3）放不下菜单 → 高度裁剪，空间足够时显示“剩余 N 项”，方向键和滚轮都能移动可见焦点。
- [权衡] `Ctrl+T` 调节态的 status line 段语义完全不同（`kind: 'tuning'`，含 `activeField`）→ 该态下不产出 model / effort 区域，避免与调节面板抢焦点。
- [权衡] 关闭该段的用户配置（`ui.statusLine`）下没有区域，浮层自然不可达；不为其单独做提示。

## Migration Plan

- 无数据迁移、无配置变更。
- inline 不接收 fullscreen UI 选项，维持既有可见输出和鼠标行为。
- 回滚：整体撤掉本变更的提交即可，浮层与段模型互不残留状态。

## Open Questions

- 是否需要 `Ctrl+T` 调节态与浮层统一为同一套交互（本变更先并存）。
- 菜单内搜索、独立于焦点的滚动与标题编辑留待后续 change。
