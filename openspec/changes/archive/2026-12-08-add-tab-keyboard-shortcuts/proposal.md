## Why

标签是 fullscreen 的核心交互，但新建与切换今天只有鼠标一条路径：条带上的 `+`、溢出列表 `⋯` 与标签槽位本身。终端不支持鼠标上报、通过 SSH 或复用会话、以及把鼠标留给别处的场景下，多标签等于不可用。与此同时 `Ctrl+T` 在移除状态栏模型调节面板后空出，正好承载最常用的「新建标签」。

## What Changes

- 新增标签键盘快捷键：`Ctrl+T` 新建标签；`Ctrl+P` / `Ctrl+N` 激活上一个 / 下一个标签（首尾环绕）；`Alt+1`…`Alt+9` 激活第 N 个标签（目标不存在时无操作）。
- 键盘动作与鼠标标签动作共享同一套标签生命周期事务与动作语义：不新增标签状态、不引入前缀态或多键序列、不做终端能力探测。
- 标签快捷键与应用级标签浮层同属外壳级输入边界：在会话输入链之前处理，被消费的按键不进入 composer、不改变 interaction mode、不触发中断。因此活动标签正在等待审批或提问、或打开了整屏页面时仍可切换（与鼠标一致）；标签关闭确认打开时不响应（同样与鼠标一致）。
- 标签溢出列表与关闭确认自身的操作仍只由鼠标完成；列表打开时标签快捷键按对应鼠标动作的既有语义执行并关闭列表。
- 只在 `fullscreen` 后端生效：`inline` 与 headless `--once` 保持既有行为。
- 除复用空出的 `Ctrl+T` 外，本次不改动任何既有键位语义（含 `Tab` 交互模式循环、`Shift+Tab` 工具授权、`Ctrl+J` 换行与 Ctrl/Alt 方向键移动）。

## Capabilities

### New Capabilities

无新增 capability。标签键盘入口是既有标签能力的补全，没有独立的安全边界、持久化格式或子系统。

### Modified Capabilities

- `session-tabs`：新增「标签键盘快捷键与动作语义」与「标签快捷键的输入边界」两项要求；修订「标签栏鼠标交互」中「v1 不提供任何标签专用键盘输入」、溢出列表「列表的全部操作 SHALL 通过鼠标完成」、以及「标签浮层保留既有键盘透传」中「非 Esc 键原样透传」三处表述。
- `fullscreen-render-mode`：把应用级标签输入边界从「仅处理 Esc」扩展为「处理 Esc 与标签快捷键」，输入仲裁顺序与帧发布路径不变。
- `ui-controller-contract`：同步该边界的表述；控制器契约、视图快照与指针路由不变。

## Impact

- `src/input/event-types.ts`、`src/types/input.ts`：新增标签语义事件；`Alt+数字` 需要携带目标序号的带参事件形态。
- `src/input/key-parser.ts`：按键表新增 `\x14`、`\x10`、`\x0e` 与 `\x1b1`…`\x1b9`；`Alt+数字` 只匹配带 ESC 前缀的整串，裸数字仍是普通文本。
- `src/app/fullscreen/tabs/tab-bar-controller.ts`：把语义事件翻译为既有的 activate / create 动作，并由它判定单标签无操作、环回与浮层交互。
- `src/app/fullscreen/app.ts`：外壳级 `overlay` 端口从「只转 Esc」扩展为「转标签快捷键与 Esc」。
- `test/input/key-parser.test.js`、`test/app/fullscreen/tab-bar-controller.test.js`、`test/app/input-event-controller.test.js`：键位解析、控制器动作与输入边界用例。
- `docs/tui-architecture.md`：改写「多标签只走鼠标」段落及其输入优先级描述。
- 依赖：`Ctrl+T` 的字节来自已落地的「移除状态栏模型调节面板」批次（`867e60b`）；若回滚该批次，需同时撤掉 `\x14` 映射。
- 用户可感知变化：无鼠标能力时也能新建与切换标签；`Ctrl+T` 从「模型调节」变为「新建标签」；`Ctrl+P` / `Ctrl+N` 从被丢弃的未知控制字符变为有语义的标签动作。
