## MODIFIED Requirements

### Requirement: status line 段的可交互性
fullscreen 模式 SHALL 为主会话和 `/btw` 的 status line 上的模型段、推理强度段与会话标题段产出 footer 坐标空间的可点区域，并声明 hover 高亮语义。当主会话 status line 渲染了 `ctx` 段（即存在最近一次真实 provider context usage）时，该段 SHALL 同样产出 footer 坐标空间的可点区域。hover SHALL 只改变该段的视觉表现并请求一次重绘，SHALL NOT 改变选中项、模型、effort、当前会话、浮层开关或任何持久化状态。点击 SHALL 打开与该段对应的浮层：模型段与推理强度段分别打开模型列表与推理强度列表，会话标题段打开会话切换浮层，`ctx` 段打开 context 用量浮层。可命中范围 SHALL 只覆盖该段的可见文本区间。该段被配置关闭、status line 处于模型调节态或显示只读子 Agent 视图时，系统 SHALL NOT 产出对应区域；`ctx` 段还 SHALL 在没有 provider context usage 时不产出区域。助手回合进行中点击会话标题段时 SHALL NOT 打开浮层，SHALL 通过既有本地提示通道给出中文提示；助手回合进行中点击 `ctx` 段 SHALL 照常打开 context 用量浮层，且 SHALL NOT 中断该回合。

#### Scenario: hover 只改视觉
- **WHEN** 指针移入或移出模型段、推理强度段、会话标题段或 `ctx` 段的可见文本区间
- **THEN** 系统 SHALL 使悬停段的可见文字使用主题 `white` 字色（推理强度包含 `effort` 标签和值），移出时恢复原样，并重绘一次；不改变底色或列区间，不添加下划线
- **THEN** 系统 SHALL NOT 打开浮层、修改模型、改变当前会话或改变 composer 内容

#### Scenario: 点击打开对应浮层
- **WHEN** 鼠标左键落在模型段、推理强度段、会话标题段或 `ctx` 段的可见文本区间内
- **THEN** 系统 SHALL 打开与点击段对应的浮层
- **THEN** 系统 SHALL NOT 因打开浮层改变当前模型、effort 或会话

#### Scenario: 点击 ctx 段打开用量卡
- **WHEN** 主会话 status line 显示 `ctx` 段且用户点击该段
- **THEN** 系统 SHALL 在 composer 上方打开 context 用量浮层
- **THEN** 该浮层 SHALL 展示最近一次真实 provider context usage 的构成

#### Scenario: 无 provider usage 时 ctx 段纯展示
- **WHEN** 尚未收到真实 provider context usage，或 `ui.statusLine.contextUsage` 为 `false`
- **THEN** 系统 SHALL NOT 为 `ctx` 段产出可点区域
- **THEN** 点击该位置 SHALL NOT 打开任何浮层

#### Scenario: 段文本之外不可命中
- **WHEN** 指针落在 status line 上但不在任何可交互段的文本区间内
- **THEN** 系统 SHALL 视为未命中任何区域
- **THEN** 系统 SHALL NOT 打开浮层或产生高亮

#### Scenario: 段被关闭或处于调节态
- **WHEN** 用户配置关闭了模型段、推理强度段、会话标题段或 `ctx` 段，或 status line 处于 `Ctrl+T` 模型调节态
- **THEN** 系统 SHALL NOT 为该段产出可点区域
- **THEN** 该段 SHALL 保持纯展示

#### Scenario: 子 Agent 状态栏只读
- **WHEN** fullscreen 显示只读子 Agent 视图
- **THEN** 模型段、推理强度段、会话标题段与 `ctx` 段 SHALL 保持纯展示，不响应 hover 或打开浮层
- **THEN** 切窗前遗留的状态栏命中区域 SHALL NOT 在子 Agent 视图内打开任何浮层

#### Scenario: 运行中点击会话标题段
- **WHEN** 助手回合正在生成且用户点击会话标题段
- **THEN** 系统 SHALL NOT 打开会话切换浮层
- **THEN** 系统 SHALL 通过既有本地提示通道给出中文提示，且不改变当前会话

#### Scenario: 运行中点击 ctx 段
- **WHEN** 助手回合正在生成且用户点击 `ctx` 段
- **THEN** 系统 SHALL 打开 context 用量浮层
- **THEN** 该回合 SHALL NOT 被中断或排队
