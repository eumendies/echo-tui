## Context

现有 TUI 只有一个输出后端：`src/render/app-renderer.ts` 把稳定内容 append 到终端 scrollback，`src/render/footer.ts` 在屏幕底部维护可变 footer 区，两者共同假设「已提交行一旦写出就永不再管」。这个假设支撑了流式增量确定、history render budget、destructive recovery 和 footer 帧级 diff，但也把应用的能力上限钉死在终端 scrollback 的原生行为上。

上一轮 change 已经把 command surface 收敛为布局无关的语义模型，`CommandSurface` 只携带领域事实、实体 id 和有序 entries；`SurfaceViewStore` 持有滚动偏移。render 层因此可以整体替换输出方式而不触碰 command 层。

本次引入第二种输出后端时有两个既有资产必须先看清：

1. `renderDestructive` 证明整屏可以由 `banner lines + transcript lines + streaming lines + shell lines + footer lines` 一次组合出来，且 cursorRow 是纯算术。全屏绘制需要的正是这个能力。
2. 流式/shell 的「增量确定」逻辑（`StreamingLiveRenderer.commitDeltas`、`ShellLiveRenderer.commitDeltas`/`takeCompletion`）并不关心目标是谁：它返回一段待追加的字符串。把目标从 `output.write` 换成一个行数组即可，不需要重写边界扫描。

同时要接受一个现实约束：`incremental-streaming-commit`、`terminal-tui-prototype` 等 13 个既有 capability 里写着「SHALL NOT 切换 alternate screen」。这些条款在默认 `inline` 配置下仍然成立，因此本次不做 13 处批量改写（改动面与回归成本都远大于收益），而是显式声明作用域，等默认值翻转时再单独收口。

## Goals / Non-Goals

**Goals**

- 引入 `ui.renderMode` 配置，默认 `inline`，可切换到 `fullscreen`（alt screen）。
- fullscreen 模式下 v1 的用户可见 UI 与 inline 逐行等价：同一批 transcript/theme/footer/surface 纯函数，同一份 `RenderState`。
- 退出、信号、`Ctrl+C`/`Ctrl+D`、前台更新等所有路径都能可靠恢复终端（离开 alt screen、关闭鼠标与 bracketed paste、恢复光标）。
- 会话窗口支持鼠标滚轮回看已提交内容，且新内容不打断回看。
- inline 渲染路径与既有测试基线零改动（除新增配置行导致的指纹更新）。
- 为后续 fullscreen 专属 UI 预留物理隔离的替换点，不让未来的 surface 重做反向污染 inline。

**Non-Goals**

- 不重做任何 surface 视觉或布局，不引入滚动条、丢行提示、块折叠、标签页、键盘滚动键。
- 不做运行中模式切换。
- 不改变 transcript records、provider 请求、持久化与 headless 输出。
- 不把 inline 实现搬进新目录，不重写 `footer.ts` 的帧级增量逻辑。
- 不做终端能力探测与自动降级（由配置显式决定，失败时用户可改回 `inline`）。

## Decisions

### D1. 物理分叉，只共用纯计算底座

`src/render-fullscreen/` 是顶层独立树，与 `src/render/` 平级（不是 `render/` 的子目录）：只有这样才能在目录层面表达「这是第二个渲染层，不是 inline 的一个模块」。共用仅限于与布局形态无关的纯计算：`render/layout.ts`（宽度/换行/grapheme）、`width-data.ts`、`colors.ts`、`markdown/`、`syntax-highlight.ts`、`blocks/`、`tool-message-renderers/`、`subagent-renderer.ts`、`transcript-renderer.ts`、`live/` 的边界扫描。

目标形态：

```text
src/render/                 inline 后端 + inline UI（冻结，不再投资）
src/render-fullscreen/      第二个渲染层，后续 surface 大改的战场
  line-buffer.ts            行缓冲
  screen-painter.ts         整帧绘制 + 行级 diff
  viewport.ts               视口偏移与滚动
  footer-layout.ts          全屏 footer 组装（v1 复用 inline surface 渲染）
  surfaces/                 逐个 surface 重做时的落点（v1 不建空文件）
  app-renderer.ts           AppRenderer 实现
```

**为什么不是共享 `ui/` 层**：fullscreen 的 UI 后续会逐个 surface 大改，共享层会把 inline 的视觉决策变成 fullscreen 的隐性约束，最终演变成「改一处要保证两种布局都不破」的僵局。

**为什么不是现在就搬文件**：v1 的验收标准是「行为等价 + diff 面最小」，搬动 `footer/` 会制造上千行纯位移 diff，掩盖真实改动。

替换点的落法是集中而非铺开：`render-fullscreen/footer-layout.ts` 只有一个 `switch (surface.kind)` 分派，v1 每个分支调用 inline 的既有 renderer，并在注释里标明该分支是后续重做入口。不建一排一行转发的空壳文件。

**Alternatives considered**：`render_fullscreen/` 顶层目录（脱离 `render/` 的层级关系，和 `render/inline` 概念失联）；在 `footer/` 内部加 `mode` 参数（会让 inline 文件被迫理解全屏语义）。

### D2. 用行缓冲替代 scrollback，而不是把内容追加进 alt screen

fullscreen 维护 `string[]` 行缓冲，`renderRecords`/`render` 只把新的已提交行追加到缓冲尾部，`screen-painter` 每帧取窗口切片绘制。缓冲不写入终端，因此「已提交行永不重绘」的假设被替换为「已提交行可以被窗口重新切片」。

**为什么不用 alt screen + 滚动区域（DECSTBM）**：alt screen 没有 scrollback，用滚动区域让终端自己滚上去的内容会永久消失，比行缓冲更差；而且滚动区域会把 footer 从光标的自然流中剥离，需要额外维护两个绘制坐标系统。

**为什么不每帧重排历史**：session 大时 Markdown 排版是主要成本，10Hz tick 下不可接受。缓冲 + 只渲染新增 records 保持了与 inline 相同的增量语义。

### D3. 提交语义的等价映射，而不是重写 streaming 逻辑

现有条款里的「写入 terminal scrollback」在 fullscreen 模式下解释为「追加到行缓冲的已提交前缀」。`StreamingLiveRenderer`/`ShellLiveRenderer` 的 `commitDeltas` 返回值直接作为缓冲追加内容，`snapshotLines` 用于破坏性重建，`injectHistory` 让 pending preview 继续只显示未提交尾部。

这条映射写进新 capability，作为对既有 `incremental-streaming-commit` 等文档的作用域说明，避免为 14 处措辞改写拼出巨型 delta。

**代价**：文档读者需要跨 capability 理解；**收益**：v1 不改任何流式时序，等价性可被测试直接验证。

### D4. 垂直预算由 fullscreen 自己分配

fullscreen 不调用 `calculateFooterMaxLines`（那是 inline 的 `rows - 2`），而是由 `fullscreen/footer-layout.ts` 计算：

```text
footerBudget = max(1, rows - MIN_TRANSCRIPT_ROWS)
footerLines  = renderFooterLayout({...state, rows: footerBudget + INLINE_TOP_PADDING}, {suppressPendingPreview: true})
windowRows   = rows - footerLines.length
```

先保 transcript 保底行（默认 3 行），再把剩余高度交给 footer；footer 内部既有 `constrainLayoutTail` 与逐屏滚动逻辑继续生效，因此 `/config`、`/resume` 这类高面板会自己压缩，而不是把会话窗口挤成 0 行。

**未提交尾部不占 footer**：streaming / reasoning / tool 预览 / shell 运行期输出属于会话流的尾部，在跟随态接在已提交投影之后进入会话窗口，回看态完全不进入窗口。这样 footer 高度只由输入 surface 决定，窗口高度不会随流式内容抖动；pending 仍传给布局函数，以便 status line 的 thinking/working 计时与 inline 保持一致（通过 `suppressPendingPreview` 只抑制预览行）。

**Alternatives considered**：给 `RenderState` 新增 `maxFooterRows` 字段（需要同时改 inline 路径与类型，收益不足）；渲染后硬裁 footer（会切掉面板底部的键位提示与边框）。

### D5. 帧形状固定为 `rows` 行，只做行级 diff

每帧恰好 `rows` 行，因此不存在「帧高变化」分支——这是与 `footer.ts` 增量绘制的关键差异，也省掉了「底部行用 LF 还是 cursorDown」那类终端钳制陷阱。绘制序列：`hideCursor + cursorHome`，然后逐行比较上一帧：相同行只下移光标，变化行 `reset + 内容 + clearEndOfLine`，最后定位光标并按需 `showCursor`。

**Alternatives considered**：复用 `footer.ts` 的 `appendIncrementally`（它是 footer 专属且带帧高增减语义，抽出来会把 inline 的成熟逻辑置于风险中）；每帧全量重写（10Hz 下会在慢终端上可见闪烁）。

### D6. 视口用「距底部偏移 + 跟随」模型

视口状态只有 `offset`（0 = 跟随尾部）与缓冲、窗口高度。滚轮一个步长 3 行，`clamp(0, bufferLines - windowRows)`；`offset === 0` 时新提交行自动推进窗口；`offset > 0` 时不移动视口。破坏性重建（resize、主题/配置变化、owner 切换）后 `offset` 归零，避免把旧视口位置套到新投影上。

**Alternatives considered**：记录绝对首行号（重建后语义不稳定）；在 rebuild 后保留偏移（用户会看到一段和之前无关的内容）。

### D7. 鼠标：fullscreen 常开滚轮报告，定位不再依赖 CPR

- `FooterPointerSnapshot` 新增可选 `originRow`（1-based 屏幕绝对行，footer 顶行）与可选 `viewportWheelRegions`（屏幕绝对行号 + 列范围）。fullscreen 每帧都提供 `originRow = rows - footerLines.length + 1`，`FooterPointerController` 优先采用它，跳过 CPR 查询；没有该字段时保持既有 CPR 校准路径（inline 完全不变）。
- 滚轮命中优先级：footer 区域（`/resume`、`/diff` 右栏等既有语义）→ 视口区域 → 都未命中时消费但不动。fullscreen 的视口区域覆盖会话窗口整块；inline 永不提供该区域，因此既有「面板外滚轮不触发动作」的行为不变。
- tracking 模式：fullscreen 且 `ui.mouseInteractionEnabled` 时始终启用 `1000 + 1006`（滚轮/按键报告）；存在可点击命中区域时升级为 `1003 + 1006`（含移动 hover）。inline 保持现状（仅在有区域时启用 `1003 + 1006`）。

**Alternatives considered**：给滚轮区域复用 footer 相对坐标并允许负行号（负坐标会把「越界即忽略」的既有校验变成特例）；新增独立的 controller（与既有 frame version / hover 去重逻辑重复）。

### D8. alternate screen 归终端层，一次性进入、单点退出

`setupTerminal(input, output, {fullscreen})` 在初始化时写 `?1049h`，`cleanup()` 按 `disableMouseTracking → disableBracketedPaste → ?1049l → showCursor + reset` 顺序恢复。`cleanup` 已经挂在 `process.once('SIGINT'|'SIGTERM'|'exit')` 与前台更新前的 `shutdown()` 上，因此不需要第二套退出协议。非 TTY 不进入；headless `--once` 不创建 terminal，天然不受影响。

前置更新流程的顺序天然正确：`AutoUpdateController` 先 `shutdown()`（离开 alt screen、交还输入）再执行 npm，npm 输出落在正常屏幕。

`performShutdown` 里 `terminal.cleanup()` 之后的 `output.write('\n')` 在 fullscreen 模式下跳过，避免离开 alt screen 后多出一个空行。

### D9. 模式在下次启动生效

`ui.renderMode` 由启动时的配置 snapshot 读取一次，决定 `setupTerminal` 的 alt screen 与 `createAppRenderer` 的实现。运行中保存配置只提示需要重启，不做热切换。

**理由**：热切换需要重建 renderer 状态（inline 的 `previousLines` 与 scrollback 假设、fullscreen 的缓冲）、切换终端屏幕模式并重新校准鼠标定位；这条路径的失败模式（退出时未恢复、半屏残留）比它带来的便利更贵。

**Alternatives considered**：运行时切换 + 强制 destructive recovery（可行，但需要 `terminal.setScreenMode()` 以及 coordinator 层的 renderer 替换，属于后续独立 change）。

### D10. 缓冲上限

`lineBufferCap = clamp(historyRenderLineLimit > 0 ? historyRenderLineLimit * 2 : 20000, 2000, 20000)`，超出时从头部丢弃。上限只影响可回看范围，不影响 transcript、provider 输入或 destructive 重建预算；因此 `historyRenderLineLimit = 0`（不限）在 fullscreen 下仍受 20000 行上限约束，文档与 hint 需要说明这一差异。

### D11. 共用 projection bookkeeping（待确认）

`syncMainTranscript` 的前缀逐出、`getSubagentAppendState` 的 main/BTW 切换、parallel run 跟踪与过滤，在两个后端必须完全一致。方案是把这几个私有方法抽成 `src/render/transcript-projection.ts` 的小状态机，两个后端各持一个实例。

若评审认为 v1 不宜改动 inline renderer 的私有结构，则退化为在 fullscreen 侧复制这段逻辑（约 40 行）并加注释，后续随 inline 下线一起删除。

## Risks / Trade-offs

- [风险] 退出路径遗漏导致终端停在 alt screen、raw mode 或鼠标模式下 → 所有恢复集中在 `terminal.cleanup`，新路径只允许调用它；补 `tty.test.js` 断言序列顺序，并手工验证 `Ctrl+C`、`Ctrl+D`、`kill`、更新流程四条路径。
- [风险] 末行写满最后一列触发自动换行，整帧错位 → 全屏绘制继续使用 `safeRenderWidth`，与 inline 同一口径；新增断言「每行 display width ≤ rows 安全宽度」。
- [风险] 高 footer（`/config`、`/resume`）把会话窗口挤成 0 行 → D4 的保底行数与 footer 预算收紧；补「rows=12 时窗口仍有 3 行」的用例。
- [风险] 10Hz tick 下的整帧写入在慢终端上可见闪烁 → 行级 diff 跳过未变行；缓冲只追加，不重排历史。
- [风险] 视口回看与新内容、resize、owner 切换的交互产生「内容跳变」 → 统一规则：重建即回到 follow；新内容在回看中不移动视口。
- [风险] 鼠标 tracking 常开带来高频事件，污染输入路径 → 常开只有 `1000`（按键/滚轮），`1003` 仍只在有可点击区域时启用；退出与设置关闭时立即降级。
- [风险] 13 个既有 capability 里「SHALL NOT alternate screen」条款与新能力并存，容易被读成矛盾 → 在 proposal、design 与新 capability 中明确「默认 inline 下这些条款继续成立」，并把批量收口列为默认值翻转时的前置任务。
- [风险] 缓冲上限让「不限预算」不再等于「全部可回看」 → `history-render-budget` 相关 hint 与 `docs/configuration.md` 说明 fullscreen 下的真实上限。
- [权衡] 每帧 `rows` 行的字符串比较在极端大屏（>200 行）下有可测成本，但远低于重排历史；可接受。

## Migration Plan

1. 默认值保持 `inline`，既有用户不受影响；配置缺失、非法值一律回退 `inline`。
2. fullscreen 用户可通过 `/config → 常规 → 渲染模式` 或直接编辑 `~/.echo/config.json` 切回 `inline`，重启即恢复原行为。
3. 回滚策略：把配置值改回 `inline`（无需回滚代码）。
4. 后续若把 fullscreen 设为默认，需要单独 change：批量修正 13 处 alternate screen 条款、补默认路径的手工走查矩阵，并评估终端兼容性。

## Resolved Questions

- `MIN_TRANSCRIPT_ROWS` 固定 3 行，不做比例推导。
- 行缓冲上限固定 20000 行，不暴露为配置项；`historyRenderLineLimit` 仍按 D10 参与推导下界。
- D11 采用第二方案：v1 在 fullscreen 侧复制 projection bookkeeping 并加注释，不抽取共用模块，避免改动 inline 私有结构。
- fullscreen 模式下 debug 的 `[debug] logging to ...` 改写到 stderr，避免首帧前落入 alt screen。
- 模式在下次启动生效（D9），不做运行中热切换。
