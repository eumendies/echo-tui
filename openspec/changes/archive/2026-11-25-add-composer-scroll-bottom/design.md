## Context

指针层已经在上一轮完成泛化：区域是纯数据（`owner` + `target` + 范围 + 可选 hover），`PointerRouter` 按 owner 派发，`composer` 这一 owner 与 `scroll_bottom` 这一 `ComposerControlId` 已经在协议里预留但没有生产者。本变更是它们的第一个消费者。

共享的 `renderFooterLayout()` 把 inline footer 组织为：

```text
[pending 预览…] + [固定空行 spacer] + [输入 surface…] + [状态行]
                     ↑ 位置 = pendingLines.length
```

其中「输入 surface」这一段（command / 只读 subagent 视图 / 普通 composer 的选取）两个后端都需要，而前面的 pending + spacer 只有 inline 需要。fullscreen 的首行要承载自己的控件，因此本次把输入区抽成 `renderFooterInputSurface()`，两种后端各自堆叠；footer 行数决定 `windowRows = rows - footer.lines.length` 与 `footerTopRow = rows - footerHeight + 1`。

约束：`src/render/` 是冻结的 inline 实现，后续能力（fullscreen composer、status line 交互、上拉浮层）会走独立的 `src/render-fullscreen/` 分层。本变更对共享层的改动限于「抽取输入区渲染」与「候选类型改名」，inline 的可见输出与区域语义保持不变。

## Goals / Non-Goals

**Goals**

- 回看态给出显式的「回到底部」入口，走已就绪的 `composer` handler 链路。
- footer 行数、`windowRows`、`footerTopRow` 与光标校准在切换态时保持不变。
- 退休「fullscreen footer 与 inline 逐行等价」，为后续 footer 分化清障。
- inline 可见输出保持不变；共享层只做抽取与改名，不改变 inline 的 footer 内容、行数与鼠标语义。

**Non-Goals**

- 不做 fullscreen 自有 composer、status line 交互或上拉浮层（下一批 change）。
- 不新增键盘快捷键（滚轮向下仍可回到底部，属既有行为）。
- 不改变 inline 的 footer 内容、行数与鼠标行为。
- 不做 transcript 折叠控件。

## Decisions

### D1. 占用既有 spacer 槽位，而不是新增一行

按钮替换 footer 首行文本，行数不变。新增一行会让 `windowRows` 变 1、`viewport.offset` 语义漂移（它是「距底部行数」），并且 `MIN_TRANSCRIPT_ROWS` 预算与 `view-command-port` 的面板可见高度都要重新推导——这正是历史上「面板滚动上界差一行」那类缺陷的来源。

### D2. footer 首行由 fullscreen 自己堆叠

新增 `src/render-fullscreen/scroll-bottom-slot.ts`：给定宽度、主题、回看态、hover 与鼠标开关，返回 `{line, region}` 或 `null`（跟随态）。

共享层抽出 `renderFooterInputSurface(state, maxFooterLines)`（command / 只读 subagent 视图 / composer 三分支 + status line 派生），fullscreen 在此基础上自己组装：

```ts
const surface = renderFooterInputSurface(state, footerBudget);
const layout = {
  lines: [slot?.line ?? '', ...surface.lines],
  cursorRow: 1 + surface.cursorRow,
  clickCandidates: offsetCandidates(surface.clickCandidates, 1),
  wheelCandidates: offsetCandidates(surface.wheelCandidates, 1)
};
```

这样全屏没有任何"共享布局首行必须是 spacer"的隐式依赖，后续在首行加控件、加浮层都不需要碰共享代码。

备选方案比较：

- 从 `renderFooterLayout()` 结果里切掉首行再替换（`lines.slice(1)`）——实现过一版，依赖共享函数的内部行顺序，且在极小终端裁剪时会错位，已废弃。
- 给 `renderFooterLayout` 增加 `composerSpacer` 参数——把 fullscreen 的控件语义塞进通用布局函数，且 inline 永远不用。
- 两个后端各自复制"画哪种输入区"的三分支——新增 surface 类型时会漏改一处，因此这一段必须共享。

### D3. 区域在统计口径上统一，在生成顺序上分两步

身份由知道归属的产出方补齐：布局层把候选盖章成 `PointerRegion`（`space: 'footer'`），fullscreen 追加自己的槽位区域。两者最终进入同一个 `regions` 列表，帧构造只做版本包装。

槽位的行号是 footer 相对 0；追加之前必须确认该行没有被头部裁剪丢掉——极小终端下 `constrainLayoutTail` 会裁掉首行，此时区域必须一起消失，否则会命中被顶上来的输入区。

### D4. hover 只改视觉，身份键与路由层共用一份实现

按钮声明 `highlight`：指针进入不调用 handler，只记录身份并请求一次重绘；渲染层读 `RenderState.hoveredRegionId` 决定高亮。为避免渲染层复制键格式，把区域身份派生提取为共享纯函数（`owner` + 语义目标），路由层与 fullscreen 共用。

### D5. 回到尾部经协调器发布帧

新增 `scrollViewportToBottom()`（renderer）+ `scrollTranscriptToBottom()`（coordinator），与上一轮的 `scrollViewport`/`scrollTranscript` 同构：renderer 负责 `resetViewport` + 重绘并返回新帧，coordinator 负责发布给路由层。这样才能保证点击后立即消失的按钮不会留下可命中区域。

### D6. 规格层退休 footer 等价

「会话投影与 inline 等价」拆成两部分：transcript 投影原语复用（保留，且有测试价值），footer 逐行等价（删除）。配套把 `test/render-fullscreen/inline-parity.test.js` 中「footer 逐行相等」的断言移除，文件改名为 `frame-layout.test.js`，保留帧组装与预算用例。

## Risks / Trade-offs

- [风险] 按钮行宽度超过终端宽度 → 全屏关闭 DECAWM 后会被截断而非折行，命中区间与实际可见文本不一致 → 渲染时按 `safeRenderWidth` 裁剪，命中区间由裁剪后的实际文本宽度推导。
- [风险] `lines[0]` 即 spacer 的假定在某次共享布局调整后失效 → 由 fullscreen 测试断言该不变量；失败信息直接指向原因。
- [风险] hover 每次移动都触发重绘 → 路由层已有的去重键 + fullscreen 的 `footerTopStable` 复用校准，不产生额外 CPR。
- [风险] 点击后重绘与视图切换竞争 → 只用 `finishFrame` 单一路径发布，且 `scrollViewportToBottom` 在已跟随时返回 `null`，边界不产生多余重绘。
- [权衡] 按钮只在回看态出现，用户必须先把视口向上滚动才会看到它；这是刻意设计（跟随态不占用注意力）。
- [权衡] subagent 视图与 command surface 打开时同样显示按钮（统一按视口状态判断），代价是这些场景下按钮信息量较低；若需要收紧，应在后续 change 中按 owner 收窄，而不是在本变更里引入条件分支。

## Migration Plan

- 无数据迁移、无配置变更、无持久化影响。
- 规格层为 **BREAKING**：删除 footer 逐行等价要求。回滚方式是撤掉本 change 的提交；inline 与 fullscreen 输出均无外部契约变化。
- 终端侧行为变更只在 fullscreen 回看态出现，inline 完全不受影响。

## Open Questions

- fullscreen 自有 composer 与 status line 段模型（可点击的 model / effort、可编辑 title）属于下一个 change，届时本变更的槽位模块会被并入 `render-fullscreen/footer/stack.ts`。
- 键盘入口（例如回看态下 `End` 或 `G` 直接回底部）留待 fullscreen composer 落地后统一设计焦点与键位。
