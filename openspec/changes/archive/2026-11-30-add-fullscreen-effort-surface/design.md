## Context

`/effort` 当前由共享 `EffortCommandHandler` 打开 `scale` surface。fullscreen footer 的通用命令分支直接复用共享 `renderScaleSurface`，因此得到的是居中、带圆角边框的卡片；它没有全宽轨道、应用档位与预览档位的区分，也没有轨道点击。

fullscreen 已有 status、context、question 等专属 footer surface：它们保留 transcript、替换 footer 输入区、由 `renderFullscreenFooterSurface` 按 surface kind 分派。`/effort` 的 demo 也属于同一类：它是贴底全宽 footer surface，不是整屏 page，也不是 overlay。

当前 command surface 活跃时 `RenderContext` 不生成 `statusLine`，因此 demo 底部的样例状态行不能直接复用；本变更不改变这一全局约束。

## Goals / Non-Goals

**Goals**

- 让 fullscreen `/effort` 使用全宽、无边框、主题底色的贴底面板。
- 明确区分「已应用档位」与「当前预览档位」，并且只在 Enter 时应用。
- 保留 demo 的轨道、档位标签、说明和鼠标预览交互。
- inline `/effort` 保持现有 scale 卡片与纯键盘语义。

**Non-Goals**

- 不接入 demo 的假 transcript、假状态行或「关闭后 Tab 重开」。
- 不改变 `selectEffort` 的会话级持久化语义或 `/effort <级别>` 的参数路径。
- 不新增滚动、分页、通知或 overlay。
- 不改变鼠标滚轮回看 transcript 的语义。

## Decisions

### D1. 新增 `effort` surface kind，而不是复用 `scale`

`scale` 是通用有序选择器，靠 `leftLabel` / `rightLabel` 和 option label/description 生成卡片；fullscreen effort 需要独立的 `appliedIndex`、全宽轨道、档位说明和 pointer target，复用会把这些字段塞进通用类型。

新类型只服务 fullscreen `/effort`：

```ts
type EffortCommandSurface = {
  kind: 'effort';
  modelLabel: string;       // 标题右侧的当前模型名
  appliedIndex: number;     // 当前已应用档位
  selectedIndex: number;    // 当前预览档位
  options: Array<{value: ReasoningEffort; label: string; description: string}>;
};
```

`value` 是提交给 `host.model.selectEffort()` 的领域值，`label` 是 `NONE` / `MED` 等轨道短标签，`description` 是当前档位说明，避免复用一个字符串同时承担三种语义。

### D2. fullscreen handler 组合共享 handler

`FullscreenEffortCommandHandler` 负责无参数面板；带参数、非法级别、配置错误和保存失败继续委托共享 `EffortCommandHandler`。这样 `/effort high`、`/effort` 的配置错误文案与保存失败 surface 不会出现第二套实现。

无参数成功时构造 `EffortCommandSurface`，`appliedIndex` 与 `selectedIndex` 初始相同；方向键或鼠标只修改 `selectedIndex`，Enter 才调用 `selectEffort`。

### D3. 面板是 footer surface，不是 page

`renderFullscreenFooterSurface` 对 `kind === 'effort'` 分派到 `render-fullscreen/footer/effort-surface.ts`。surface 高度由内容决定，最多约 7 行，保留 `MIN_TRANSCRIPT_ROWS`；不渲染 composer，也不渲染全局 status line。应用或取消后 command session 关闭，普通 composer 与 status line 自动恢复。

### D4. 视觉投影

- 左右 gutter 与 context surface 同档：安全宽度 ≥42 取 2，否则 1。
- 标题：`/effort · <modelLabel>`；宽度不足时只显示 `/effort`。
- 右侧徽标：`当前 <APPLIED>`，只显示已应用值。
- 轨道：最长 60 列，使用 `◂` / `▸`，`●` 表示档位点，`◉` 表示当前预览 knob；已走过部分使用 `accentDeep → accentStrong` 渐变，未走过部分使用 `railOff`。
- 标签：宽度足够时显示全部大写档位，放不下时只显示当前预览档位。
- 说明：显示当前预览档位的 description，单行裁剪。
- 提示：与 inline scale surface 共用 `surfaceHint()` 文案 `Enter 应用 · ←/→ 调整 · Esc 取消`，窄屏按安全宽度裁剪同一条提示。
- 面板使用 `codeBackground` 铺满整行；不绘制圆角边框。

### D5. 键盘与鼠标语义

- `Left` / `Right`：在首尾停住，只改 `selectedIndex`。
- `Enter`：调用 `host.model.selectEffort(options[selectedIndex].value)`；成功关闭 session，失败保留 effort surface 或复用安全 error surface。
- `Esc`：关闭，不写配置。
- 轨道与档位标签在 `ui.mouseInteractionEnabled` 开启时发布 `command_effort_index` 命中区域。
- hover 和左键 activate 都只把 `selectedIndex` 移到目标档位，不提交、不关闭；提交仍只由 Enter 触发。
- stale / 越界 index 不修改 session。

### D6. 不保留 demo 的关闭态与假状态行

demo 的 `Tab 重开` 会让 command session 在应用后继续占用输入，和现有 `/effort` 一次性命令语义不符；假状态行又需要为 command surface 伪造 `StatusLineState`。两者都不接入。已应用值由标题右侧徽标表达，关闭后恢复真实 footer。

## Risks / Trade-offs

- [风险] 用户点击轨道后以为已经应用 → 面板标题仍显示「当前 <APPLIED>」，轨道只移动 knob；提示明确写 `Enter 应用`。
- [风险] 窄屏无法同时显示所有档位标签 → 只显示当前预览档位，轨道点和 `◉` 仍完整保留。
- [风险] 面板占据 footer 后 transcript 变少 → 内容最多约 7 行，且受 `MIN_TRANSCRIPT_ROWS` 保底。
- [权衡] 不显示真实 status line → 保持 command surface 的现有状态模型，不引入伪造状态行；已应用值在标题中可见。
- [权衡] 新增 surface kind 与 pointer target → 换来 inline scale 完全不变，fullscreen 获得独立布局与交互。

## Migration Plan

- 无数据迁移、无配置变更、无依赖变更。
- 顺序：先加类型与 handler，再加 renderer/分派，最后补 pointer、测试和文档。
- 回滚：移除 fullscreen handler 覆盖并删除 effort surface 分派即可恢复共享 scale 面板。
