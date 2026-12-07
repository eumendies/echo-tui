## Why

TUI 的共享提示面板与 fullscreen 浮层分别通过 `ModalPromptPort`、输入消费者适配和浮层登记等不同形式接入，控制器本身没有共同契约，新增登记层也没有消除这些分散接线。需要让共享和模式专属 UI 控制器直接遵循同一协议，并保留两种后端既有的装配、生命周期和交互语义。

本变更沿用原有 `unify-fullscreen-overlay-registration` 标识以保留已开始的工作；范围已从 fullscreen 浮层登记扩大为统一 UI 控制器协议，不再采用登记项方案。

共同协议的第一轮实现后，子 Agent 会话窗口仍通过单独的输入转发对象接入，控制器也直接调用渲染函数并组装整份渲染状态。将它纳入同一范围：控制器提供真实的结构化窗口视图，输入、会话投影与两种后端各自保留明确职责。

## What Changes

- 定义模式无关的共同 UI 控制器协议，由控制器直接提供身份和视图快照，并按需提供键盘、点击、滚轮能力；不新增全局 UI 管理器、浮层栈或逐控制器登记包装。
- 覆盖共享的工具审批、用户提问、文件选择、启动更新和子 Agent 会话窗口，以及 fullscreen 的模型/effort 菜单、context 用量卡、会话选择器、瞬时通知和标签浮层。共享会话控制器、应用级控制器和 fullscreen 专属控制器保持各自原有生命周期。
- 将共享协议和共享控制器组织到 `src/app/ui-controller/`；将 fullscreen 会话浮层及通知控制器组织到 `src/app/fullscreen/ui-controller/`；负责标签栏和标签浮层的控制器留在 `src/app/fullscreen/tabs/`。
- 两种模式共享同一套提示控制器和会话运行时，各自装配渲染器与模式专属控制器。复用现有输入仲裁、指针路由、surface 和 fullscreen 帧合成；通知不进入键盘仲裁，标签浮层保留外壳级 Esc 优先与其他按键透传。
- 子 Agent 窗口控制器直接提供语义化视图并接入输入链；会话投影独立选择正文 owner，renderer 负责窗口索引、状态文本和主题布局。窗口视图不是 footer surface 或 fullscreen popover，也不由输入赢家决定是否仍为正文主体。
- 保留已实现的 fullscreen 通知改进：按鼠标交互设置点击关闭，只在当前通知实际出现在成功绘制的活动标签帧时消耗驻留时长；真实逻辑会话切换后失效旧通知。
- 命令处理器和命令运行时不迁入共同 UI 控制器协议；inline 通知回退与 headless `--once` 行为不变，不要求缺失模式提供空实现。

## Capabilities

### New Capabilities

- `ui-controller-contract`: 跨共享提示、子 Agent 窗口和模式专属浮层的控制器共同协议、可选能力、直接接入、生命周期和后端边界。

### Modified Capabilities

- `app-module-organization`: 按共享与 fullscreen 专属消费范围组织 UI 控制器和共同协议，更新子 Agent 窗口、通知和标签控制器的目录约定。
- `app-context-state-container`: 同步调整 AppContext 相关控制器的源码路径要求，保留实例隔离和窄领域端口。
- `modal-prompt-contracts`: 将四类共享提示控制器纳入共同协议，保留各自请求、取消和键鼠语义，取消逐控制器转发式适配。
- `active-input-surface-routing`: 让共享提示、子 Agent 窗口和 fullscreen 键盘浮层作为控制器直接接入现有仲裁，保持优先级、surface 投影与 winner 校验。
- `subagent-session-view`: 以共享控制器输出纯数据窗口视图，分离窗口状态、会话投影和呈现；保持原有输入、缓存、可见 owner、`/btw` 互斥及两种后端行为。
- `fullscreen-overlay-layer`: 将浮层几何与指针语义分开描述，允许通知在卡片区域提供非独占点击，并保持遮罩和区域层级。
- `fullscreen-notice-popover`: 为通知增加受配置门控的点击关闭，并明确实际显示时计时及遮挡优先级。
- `notice-delivery`: 以实际显示结果推进瞬时通知驻留时长，保留单槽替换、既有时长与计时驱动。
- `fullscreen-text-selection`: 明确通知卡片点击区域与选区拖拽的互斥、穿越和配置关闭时的行为。
- `session-tabs`: 明确标签浮层 Esc 优先、其他按键继续交给当前会话的既有规则。
- `fullscreen-render-mode`: 保持统一指针帧发布，同时允许不参与键盘仲裁的通知提供受配置门控的点击能力。
- `config-surface-settings`: 澄清鼠标开关在 fullscreen 只关闭可选交互，保留标签栏、选区与滚轮等基础能力。

## Impact

- 影响共享提示、子 Agent 窗口、fullscreen 控制器、共享输入仲裁与会话投影、两种后端的窗口绘制和 fullscreen 帧反馈；更新 `AGENTS.md` 的目录及协议约定、相关导入、测试和 TUI 架构文档。
- 工作区此前已实现共同协议、通知和审查修复；子 Agent 窗口是随后追加的范围。此前的自动化结果只证明追加范围之前的工作，新增范围的实现与验证另见任务记录。
- 不引入第三方依赖，不改变配置格式、命令协议、会话持久化格式或 headless 执行策略。
