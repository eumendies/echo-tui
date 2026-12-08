## MODIFIED Requirements

### Requirement: 全屏垂直预算
fullscreen 后端 SHALL 在 `rows` 之内自行分配标签栏、会话窗口与 footer 的高度。标签栏存在时 SHALL 恰好占用 1 行；会话窗口 SHALL 保留实现定义的最小可见行数（不少于 3 行，终端过小时按可用高度收紧），footer 的可用高度 SHALL 为其余行数。footer 高度 SHALL 只由输入 surface 与其自身内容决定，SHALL NOT 包含未提交的流式尾部。footer 内部既有高度裁剪与窗口化逻辑 SHALL 继续生效。终端高度不足以同时容纳标签栏、最小会话窗口与至少 1 行 footer 时，系统 SHALL 先压缩会话窗口，再压缩 footer；存在多个标签时 SHALL NOT 省略标签栏，只有仅有一个标签时才 MAY 省略。系统 SHALL NOT 输出越界内容。fullscreen 后端 SHALL NOT 使用 inline 的顶部两行预留规则作为自身预算依据。

#### Scenario: 标签栏占用固定一行
- **WHEN** fullscreen 后端在 `rows = 24` 的终端上绘制且标签栏可见
- **THEN** 标签栏 SHALL 恰好占 1 行
- **THEN** 会话窗口高度 SHALL 等于 `rows - 1 - footer 行数`
- **THEN** 帧总行数 SHALL 仍恰好为 24

#### Scenario: 高面板保留会话窗口
- **WHEN** command surface（例如 `/config`、`/resume`）在 `rows = 24` 的终端上请求高于 20 行的内容
- **THEN** 会话窗口 SHALL 仍保留至少 3 行
- **THEN** footer SHALL 在收紧后的预算内裁剪或窗口化自身内容

#### Scenario: 极小终端
- **WHEN** `rows` 小于容纳标签栏、3 行会话窗口与 1 行 footer 所需的最小高度
- **THEN** 存在多个标签时系统 SHALL 保留标签栏，并先把会话窗口压缩到 0 行、再把 footer 压缩到 1 行
- **THEN** 只有仅有一个标签时系统 MAY 省略标签栏
- **THEN** 系统 SHALL 至少渲染 1 行可用内容且 SHALL NOT 产生越界光标位置

#### Scenario: 未提交尾部不改变 footer 高度
- **WHEN** assistant 正在 streaming 且未提交尾部行数增加
- **THEN** footer 高度 SHALL 保持不变
- **THEN** 会话窗口高度 SHALL 保持不变，新增尾部 SHALL 在窗口内部推挤较早内容
- **THEN** 系统 SHALL NOT 让帧总行数超过 `rows`

### Requirement: 有效渲染模式决定整套 UI 装配
TUI SHALL 在启动时按同一个有效渲染模式选择 renderer、surface 呈现与高度策略、命令表、模式专属交互和退出显示策略。两种模式 SHALL 使用各自的 UI 装配入口和同一个共享进程外壳；fullscreen 装配 SHALL 创建标签注册表、标签栏鼠标交互与每标签会话运行时，inline 装配 SHALL 只创建一个会话运行时且 SHALL NOT 创建标签注册表、标签栏或标签指针处理。共享进程外壳 SHALL NOT 创建 fullscreen 专属的状态栏浮层、会话切换浮层、瞬时通知浮层和选区自动滚动器。用于命令识别、执行和建议的命令表 SHALL 来自同一次模式选择；可滚动 surface 的呈现形态与可用高度 SHALL 与实际绘制一致。

#### Scenario: inline 只装配单标签
- **WHEN** 有效模式为 `inline`
- **THEN** 系统 SHALL 使用 inline renderer、既有 panel 预算和默认命令表
- **THEN** 系统 SHALL 只创建一个会话运行时且 SHALL NOT 创建标签注册表、标签栏或标签指针处理
- **THEN** 系统 SHALL NOT 创建 fullscreen 专属交互对象或注册其输入与指针处理

#### Scenario: fullscreen 装配标签与运行时
- **WHEN** 有效模式为 `fullscreen`
- **THEN** 系统 SHALL 创建标签注册表、标签栏鼠标交互和初始标签的会话运行时
- **THEN** 后续新建标签 SHALL 通过同一工厂创建独立运行时
- **THEN** 所有标签 SHALL 共享同一个终端、输入解析与整屏绘制出口

#### Scenario: 非 TTY 时整套退回 inline
- **WHEN** `ui.renderMode` 为 `fullscreen` 但 stdin 或 stdout 任一不是 TTY
- **THEN** 系统 SHALL 按 inline 装配整套 UI，而不是只更换 renderer
- **THEN** 系统 SHALL NOT 使用 fullscreen 命令覆盖、page 预算、浮层、视口交互、标签注册表或标签栏，也 SHALL NOT 进入 alternate screen

#### Scenario: fullscreen 命令与 surface 预算跟随有效模式
- **WHEN** 有效模式为 `fullscreen` 且用户执行有专用实现的命令（例如 `/usage`）
- **THEN** 系统 SHALL 选择既有 fullscreen 命令实现，并保留命令目录、建议与执行之间的一致性

#### Scenario: surface 交互预算与绘制同源
- **WHEN** fullscreen 中的可滚动 page 或 footer panel 打开或随终端 resize 重绘
- **THEN** page 主体或 footer panel 的交互预算 SHALL 与该 surface 的实际呈现形态和可用高度一致，包括标签栏行与 resize 后的滚动上界
