## Context

四块现状决定了这次改动的形状：

1. **通知只有一条通道**。`src/app/local-notice-emitter.ts` 把异步本地提示放进队列，`responding` 期间只排队，结束后一次批量 `appendRecords` + `renderRecords`。这条通道的约束来自 transcript 本身：turn 中途插入记录会打乱正文与工具对，还可能破坏 runtime 记录区与 app 记录区的下标对应。
2. **浮层只有一个形态**。`render-fullscreen/frame-layout.ts` 的 `FullscreenOverlay = {topRow, lines}` 约定「每行占满安全渲染宽度」；`applyOverlay()` 整行替换；有浮层时同时设置 `transcriptDim`、`Summaries.showCursor = false`，并且 `app-renderer` 不再发布选区与视口滚轮区域。上一轮 change 的 D2 明确记下过：「将来若真出现部分宽度卡片，应重新引入列切片」。
3. **浮层快照只有一个来源**。`main.ts` 只向 fullscreen renderer 注入 `getActivePopover()`，由 `ActiveInputResolver` 从接管输入的消费者取快照。通知不消费输入，无法走这条来源，但它同样必须「一帧至多一个浮层」。
4. **已有 100ms activity tick**。`tickActivity()` 每 100ms 推进自动更新与计时重绘，`renderTimedActivity()` 只在存在计时活动时重绘；`screen-painter` 逐行差分，相同内容不产生任何写入。

## Goals / Non-Goals

**Goals**

- 一类通知可以「说完就消失」：不落盘、不进 provider 请求、不出现在 `/resume`。
- 浮层抽象能同时表达「接管交互的菜单」和「只是漂在会话上的卡片」，同一帧仍然至多一个浮层。
- 通知的分类是一次显式决策，不是偶然结果：调用点自己选 `record` 还是 `notify`。
- 到期由既有 activity tick 驱动，不新增定时器和第二套重绘路径。
- inline 后端不引入新的可见结构，行为退回到今天的 transcript 记录。

**Non-Goals**

- 不做通知栈 / 通知中心 / 历史列表。瞬时通知单槽，后来的替换先来的。
- 不做同屏多条、排队轮播、优先级抢占。
- 不做点击关闭、hover 高亮、拖拽等任何通知自身交互（指针完全透明）。
- 不改后台任务完成通知（继续 `record`），也不给 `/mode`、Tab 循环加通知。
- 不改子 Agent runtime 的重试记录（子 Agent transcript 不落盘也不渲染，该记录只参与它自己的压缩账，见 D6）。

## Decisions

### D1. 两条通道，两个显式入口

`local-notice-emitter` 升级为 `notice-emitter`，模块同时持有两个出口，但不试图替调用点做分类：

```ts
type NoticeLevel = 'success' | 'info' | 'warning' | 'error';

type TransientNotice = {
  level: NoticeLevel; // 决定图标、强调色与驻留时长。
  text: string;       // 主行文本；超宽按卡片宽度折行并有界截断。
  detail?: string;    // 可选补充说明，只在卡片还有行数时绘制。
};

type NoticeEmitter = {
  record(text: string, role?: 'error' | 'local_notice'): void; // 可追溯：响应占用期排队，结束后批量落盘。
  notify(notice: TransientNotice): void;                       // 瞬时：立即投影，单槽替换。
  drain(): void;                                                // 既有调用点语义不变。
};
```

- `record` 与今天的 `emit` 完全同义（含排队、会话归属、批量提交），只是改名让两个入口对称。
- `notify` **不排队**：它不碰 transcript，因此不存在「插在工具对中间」的问题。这正是不该复用旧队列的原因。
- 会话归属由各自的通道负责：`record` 在入队时捕获 `getCurrentSessionId()`，排空时比对，因此迟到的积压记录不会进入新会话；`notify` 是同步投影，不存在待发状态与跨会话残留，跨会话风险由调用点（后台任务自带 sessionId、生命周期门控）与回退路径经过的队列共同兜住，不再额外做一次同义校验。
- 分类由调用点决定，因为它是语义判断而不是等级判断：`error` 既可能是「刚才那次点击失败」（瞬时），也可能是「授权 sidecar 写不进去」（必须可追溯）。

### D2. 没有浮层出口时回退为记录

`createNoticeEmitter({notifySink})` 的 `notifySink` 可为空：inline 后端没有浮层，`notify` 直接退化为 `record`。这不是「另一种实现」，而是保持今天已有的可见反馈——瞬时通知本来就是为了替换过重的记录，而不是为了让信息消失。

### D3. 浮层 = 矩形 + 类型

`frame-layout.ts` 的类型扩展为：

```ts
type FullscreenOverlay = {
  kind: 'blocking' | 'floating'; // 遮挡型：菜单，接管交互；瞬态型：通知，仅覆盖显示。
  topRow: number;                // 屏幕内 0-based 起始行。
  columnStart?: number;          // 仅瞬态型：1-based 起始列；缺省即从第 1 列起（遮挡型语义）。
  lines: string[];               // 逐行内容；遮挡型恰好覆盖安全渲染宽度，瞬态型为卡片宽度。
};
```

帧布局按 `kind` 分派，**只有遮挡型**产出 `transcriptDim`、`overlayRegions` 与 `showCursor: false`。`app-renderer.finishFrame()` 里两处「有浮层就退化」的判断改看 `kind`：瞬态型继续绘制选区高亮、继续发布会话选区与视口滚轮区域。

合成侧分两条路径：遮挡型保持整行替换；瞬态型按列拼接——先把底层行截断到 `columnStart - 1` 列并补齐到精确列宽，再在复位样式后写入卡片行。宽字符跨界整字丢弃（用空格补齐），左侧片段的 SGR 由截断函数自行收尾，卡片行不继承任何遗留属性。

截断函数独立成 `render-fullscreen/overlay/line-slice.ts` 的 `truncateStyledLine(line, columns)`：`render-fullscreen/transcript/selection.ts` 里已有的 `sliceByColumns` 输入是 `stripAnsi` 之后的纯文本，不能复用来截样式行。它只服务浮层合成，因此放在 fullscreen 层内，不进 `src/render/` 那份「两个后端共用」的纯计算底座。

顺带把 `status-line-popover.ts` 从 `footer/` 移到 `overlay/`：两族浮层都不占 footer 行，`footer/` 只保留 footer 逐行内容的产出（composer、状态栏、回到底部槽位），`overlay/` 收拢浮层矩形与合成原语（遮挡型菜单、瞬态型卡片、按列截断）。

### D4. 通知快照复用同一个浮层通道

`types/fullscreen-popover.ts` 的 `FullscreenPopoverSnapshot` 增加变体：

```ts
type NoticePopoverSnapshot = {
  kind: 'notice';                          // 帧布局据此外分流。
  level: NoticeLevel;                      // 决定竖条、图标与强调色。
  text: string;                            // 已净化的主行文本。
  detail?: string;                         // 可选说明行。
};
```

`main.ts` 在组合根合并来源，而不是在 renderer 里建浮层栈：

```ts
const noticePopover = new NoticePopoverController({onChange: () => renderCoordinator.render()});
const renderer = createFullscreenAppRenderer(output, {
  getActivePopover: () => activeInputResolver.getActivePopover() ?? noticePopover.getSnapshot()
});
```

优先级天然成立：接管输入的消费者快照排在前（菜单 > 通知）。renderer 仍然每帧只读一次快照，布局与区域共用同一份数据。

### D5. 计时由 activity tick 驱动，被压住时冻结

控制器只存「当前通知 + 剩余毫秒」，不持有 timer：

```ts
show(notice: TransientNotice): void;            // 替换并重置剩余时长，请求一次重绘。
tick(elapsedMs: number, visible: boolean): boolean; // 可见时递减；返回是否到期（需要一次重绘）。
getSnapshot(): ActiveFullscreenPopover | null;  // owner: 'notice-popover'。
```

`main.ts` 的 `tickActivity()` 在 `autoUpdate.tick()` 之前调用它，`visible` 取「当前没有任何接管输入的消费者」。到期返回 true 时请求一次 `renderCoordinator.render()`；`paintFrame` 的差分会让这次重绘只擦掉卡片所在的行。

冻结而不是继续倒数，是因为被压住的典型场景是用户正在看菜单或审批：通知应该在用户回到普通输入态之后再完整显示一遍，而不是在他看不见的时候过期。

驻留时长按等级取值（success 2.8s / info 3.2s / warning 6.2s / error 8s），与设计稿一致；边界值写在控制器常量里，不进用户配置。

### D6. provider 重试迁移需要同时删掉 runtime 记录

`agent-loop-runtime.commitProviderRetry()` 现在做两件事：往 runtime 的 `recordRegion` push 一条 `local_notice`，再回调 `callbacks.onProviderRetry`（app 侧再往 transcript 追加一条等价记录）。两边的记录数必须一致，否则 `compaction.activeStartIndex`、`baseRecordIndex` 在两个数组上的下标会错位，压缩裁剪会切到别的记录上。

因此迁移必须成对：runtime 不再 push，app 侧也不再 append，只 `notify`。重试发生在「本轮尚未产生正文与工具调用」的前提下（既有 gate 保证），所以不存在「正文已经流出去、通知必须排在它后面」的记录顺序问题；原先「插入 retry notice 前同步 drain」的时序要求也随之失效，只对 compaction notice 保留。

子 Agent runtime 的同名函数**保持现状**：它的记录只在本运行内参与上下文与压缩账，既不落盘也不渲染，改动它只会扩大风险面。这一点写进 tasks 的验证项，避免后续误改。

### D7. 卡片几何与样式

- 右下角：`topRow = windowRows - lines.length`，右边界贴安全渲染宽度；卡片宽度 `min(44, safeWidth)`，窄屏时充满可用宽度。
- 高度不超过 `windowRows`；空间不足时先丢上下内边距，再丢说明行，最后按行截断正文，不删标题。
- 层级用主题 token：底色 `codeBackground`，左侧 `▌` 竖条与图标用等级色（success / accent / warning / danger），标题 `text`，说明 `muted`。与模型菜单共用同一套 footer 主题，不新增主题字段。
- 文本进入渲染前 `sanitizeTerminalText`，折行用 `wrapTextToWidth`，截断用 `clampPlainText`，宽度用 `displayWidth`——不再保留 demo 里自带的 grapheme/宽度实现。

### D8. 哪些通知迁移，哪些不动

| 事实 | 通道 |
|---|---|
| `/copy` 成功、拖选复制成功、拖选复制失败 | `notify` |
| 模型 / effort 切换失败 | `notify` |
| provider 自动重试 | `notify`（并删除 runtime 记录） |
| 后台任务完成 / 运行期错误 | `record`（不变） |
| session 授权 sidecar 写入失败 | `record`（不变） |
| assistant 中断、compaction、skill 覆盖模型、工作流边界 | `record`（不变） |
| `/mode`、Tab 循环、命令面板内部 feedback | 不新增通知 |

判据是「三秒后消失会不会丢事实」：丢失即用户无法在 `/resume` 里解释这段会话的，走 `record`。

## Risks / Trade-offs

- [风险] 按列拼接是历史上最容易出错的一类代码（CJK 宽字符、背景色、SGR 断点、行尾不足）→ 纯函数先行，表格驱动测试覆盖宽字符跨界、样式切换处、空行与越界；接线放在最后。
- [风险] 卡片压住会话窗口右下角，正落在流式尾部与最新消息上 → 卡片短驻留（2.8–8s）且指针透明，拖选与滚轮照常工作；文档明确这是「显示层叠加，不进入行缓冲」。
- [风险] provider 重试从记录变瞬时后，长回答里的重试不再留在会话里 → 最终失败时 error record 仍写明「已重试 N 次」，可追溯性由失败记录承担；成功则无需追溯。
- [风险] 单槽替换会丢掉更早的瞬时通知 → 通知本就是「最近一次动作」的反馈，且更早的同类事实要么已过期，要么本该走 `record`。
- [权衡] 冻结计时让「剩余时长」与墙钟不一致 → 用可解释性换取「不被看不见地吞掉」，且不需要记录隐藏区间。
- [权衡] 通知不发布任何指针区域，卡片覆盖区的拖选会选到被遮住的文本 → 接受；卡片是短生命周期的显示层，为它造区域反而会挡住拖选起点。

## Migration Plan

- 无数据迁移、无配置变更、无依赖变更。
- 顺序：先落类型与浮层合成（含纯函数测试），再接控制器与 tick，最后迁移调用点（`/copy`、选区、重试），每一步都能独立通过 `npm test`。
- 回滚：撤销本变更的提交即可；瞬时通知不写入任何持久化状态，回滚后不存在残留数据。

## Open Questions

- 是否需要「通知点击可关闭」或「暂停在 hover 上」（本变更明确不做）。
- 后台任务完成是否在某天也改成 `record + 一次 notify`（本变更不改）。
- inline 后端是否需要一条 footer 级别的瞬时提示行（本变更不做，保持回退记录）。
