## Why

fullscreen 模式为了 hover、点击和滚轮开启了终端鼠标上报（`?1003h` + SGR），终端因此不再执行原生拖选。当前应用只消费「点击」与「滚轮」：`PointerRouter` 在按下时派发 `activate`，移动只更新 hover，释放事件（`phase: 'up'`）收到后直接丢弃。结果是**在会话窗口里拖动鼠标既不会选中终端文本，也不会选中应用内文本**，用户失去唯一的复制路径（alternate screen 下也没有终端 scrollback 可回退）。

同类工具的实证：

- Claude Code fullscreen 同样捕获鼠标，但自己实现拖选：拖动选中、松手自动复制、双击选词、三击选行，`/config` 可关 Copy on select；同时提供 `CLAUDE_CODE_DISABLE_MOUSE=1` 完全退出鼠标捕获。
- Codex CLI v0.157 起 fullscreen 默认捕获鼠标，提供应用内 mouse selection 与右键复制；社区正在要求一个可独立关闭的 `mouse_reporting` 开关（issue #50370 / #48664）。
- OpenCode 的 TUI 默认 `mouse: true`，同样用应用内选择 + copy-on-select（OSC52/剪贴板），并在 `tui.json` 提供 `{"mouse": false}`。

可见"能拖选"并不是因为它们放开了原生选择，而是因为**它们自己实现了选区**。echo-tui 目前缺的正是这一层。

## What Changes

- **新增 fullscreen 拖选**：在会话窗口内按下左键开始选区、拖动更新、松手结束并把纯文本写入系统剪贴板；单击（空选区）不复制。
- **选区绑定行缓冲**：选区用「缓冲绝对行号 + 显示列」表达，因此 **viewport 滚动、回看、流式追加、缓冲头部裁剪后选区仍停在同一段文本上**；滚出窗口的部分不绘制，但仍参与复制。
- **选区高亮**：按显示列给可见单元格叠加主题选中背景；行内已有背景（diff、代码块）在离开选区后恢复，不被选区背景污染。
- **指针协议扩展**：`PointerHandler` 新增可选的拖拽阶段入口，`PointerRouter` 维护拖拽状态；窗口增加一个 `transcript/select` 区域，向下派发 `start/move/end`。既有 hover、点击、滚轮与输入优先级保持不变。
- **复制出口**：renderer 只负责返回选中文本，由组合根调用既有 `writeClipboardText` 并通过本地提示反馈成功/失败，避免 render 层依赖剪贴板实现。
- **生命周期**：Esc 清除选区；破坏性重建（启动、resize 恢复、投影重建）清空；缓冲裁剪时平移选区行号，整段被裁掉则丢弃。
- **边界自动滚动**：拖拽到会话窗口上下边界之外时按固定节奏继续滚动一行，滚到缓冲边界、指针回到窗口内、释放或退出即停；滚动后选区头重贴窗口边界，因此一路拖到底可以选中整段历史，不需要反复抖动鼠标。
- **滚轮与拖选不受 `ui.mouseInteractionEnabled` 限制**：fullscreen 下这两项是基础能力，该开关只收走状态栏这类可选交互；「回到底部」控件随之始终可点击（能滚上去就必须能点回来）。想用宿主终端的原生选择走 Shift+拖拽。

**BREAKING**：无用户可见的破坏性变更；`PointerHandler` 的类型扩展是可选字段，既有 handler 无需改动。

## Capabilities

### New Capabilities

- `fullscreen-text-selection`: 定义全屏会话窗口的文本选区——坐标模型与滚动跟随、拖拽手势与点击的区分、选区渲染与样式隔离、复制出口、生命周期清理。

### Modified Capabilities

（无：输入优先级、surface 投影、transcript 与持久化契约均不变；指针新增的是可选拖拽入口。）

## Impact

**新增**

- `src/render-fullscreen/transcript/selection.ts`：选区类型、归一化、按显示列切片、选中文本提取、单行高亮。
- `src/app/pointer/selection-autoscroll.ts`：拖拽边界自动滚动的 tick 起停，只做节奏控制，滚动本身仍走 renderer。

**修改**

- `src/render-fullscreen/transcript/line-buffer.ts`：窗口切片额外返回首行下标与已提交行数，供屏幕行 ↔ 缓冲行映射。
- `src/render-fullscreen/app-renderer.ts`：选区状态、窗口映射、高亮合成、裁剪补偿、复制文本读取、破坏性重建清理、拖拽期间滚动后重钳制选区头。
- `src/render-coordinator.ts`：`scrollTranscript` 支持单行步长并返回是否真的滚动，供自动滚动判定停止。
- `src/types/render.ts`：`AppRenderer` 增加可选的选区端口（inline 不实现）；`scrollViewport` 增加可选步长。
- `src/types/pointer.ts`：`TranscriptAction` 增加 `select`；`PointerHandler` 增加可选 `handleSelection`。
- `src/app/pointer/pointer-router.ts`：拖拽状态与 `start/move/end` 派发；拖拽期间不更新 hover。
- `src/app/main.ts`：注册窗口选区 handler、复制到剪贴板、失败提示、Esc 清除与自动滚动接停接线。
- `src/app/input-event-controller.ts`：Esc 时先清选区（不影响既有 Esc 顺序）。

**测试**

- 新增选区纯函数测试（归一化、行区间、宽字符切片、多行拼接、高亮样式恢复、裁剪平移）。
- renderer：选区高亮只在窗口可见行、滚动后重投影、浮层打开时不绘制、裁剪后选区保留、拖到边界时返回滚动意图、滚动后选区头重贴边界。
- 指针路由：拖拽 start/move/end 派发、单击不复制、拖拽期间不触发 hover、浮层打开时窗口不开始选区。
- 自动滚动：越界起 tick、回到窗口内停止、滚到缓冲边界停止、释放与 Esc 停止。

**不受影响**

- inline 渲染与 `--once` 路径、transcript 记录与持久化、command surface、输入优先级、既有 hover/点击/滚轮语义。
- 不提供双击选词、三击选行；自动滚动不做"越界越远越快"的加速；不做 tmux/终端原生选区透传。
