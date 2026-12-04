## MODIFIED Requirements

### Requirement: 鼠标报告模式由区域推导
系统 SHALL 依据当前帧区域推导终端鼠标报告模式：存在可执行点击区域时 SHALL 使用含移动追踪的模式；仅存在滚轮区域时 SHALL 使用不含移动追踪的基础模式；不存在任何区域时 SHALL 关闭鼠标报告。系统 SHALL 仅在 stdin 与 stdout 均为 TTY 且满足以下任一条件时启用鼠标报告：`ui.mouseInteractionEnabled` 为 true，或当前为 fullscreen 模式（标签栏、标签溢出列表、会话窗口滚轮与文本选区属于核心交互）。

#### Scenario: 仅有滚轮区域
- **WHEN** 当前帧只包含滚轮区域
- **THEN** 系统 SHALL 启用基础鼠标报告以接收滚轮
- **THEN** 系统 SHALL NOT 启用移动追踪

#### Scenario: 出现可点击区域时升级
- **WHEN** 当前帧出现可执行点击区域
- **THEN** 系统 SHALL 升级为含移动追踪的报告模式
- **THEN** 区域消失后 SHALL 降级回基础模式或关闭

#### Scenario: 关闭鼠标交互只收走可选交互
- **WHEN** `ui.mouseInteractionEnabled` 为 false 且当前为 fullscreen 模式
- **THEN** 渲染层 SHALL NOT 为状态栏等可选交互产出区域
- **THEN** 标签栏、标签溢出列表、会话窗口滚轮与文本选区区域 SHALL 照常产出，终端鼠标报告 SHALL 保持启用

#### Scenario: 非交互终端
- **WHEN** stdin 或 stdout 不是 TTY，或运行 headless `--once`
- **THEN** 系统 SHALL NOT 启用鼠标报告
- **THEN** 系统 SHALL 保持既有非交互输入、输出与退出语义
