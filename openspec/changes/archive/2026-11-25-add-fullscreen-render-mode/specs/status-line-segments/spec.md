## MODIFIED Requirements

### Requirement: 输出速率 segment
当 `ui.statusLine.rate` 为 `true` 且当前渲染 owner 存在活跃 assistant turn 时，status line SHALL 渲染一个输出速率 segment，位置固定在左侧 segment 序列的末尾，即 `dir` segment 之后。

该位置是硬性要求而非样式偏好：速率文本宽度会随数值变化（`2 t/s` 与 `128 t/s` 相差多个列），因此它 SHALL 作为左侧最后一个 segment，使宽度变化只改变左右两侧之间的填充，SHALL NOT 推动其他 segment 的位置。

该 segment 的文本 SHALL 为 `<整数> t/s` 形式，例如 `42 t/s`；数值 SHALL 来自 `output-rate-metering` 能力定义的本地估算，SHALL NOT 声称是 provider 精确计数。速率为零时 SHALL 渲染 `0 t/s`，而不是隐藏该 segment 或显示空文本。

该 segment SHALL NOT 出现于非 assistant turn 的本地活动，包括 shell 与 shell-local 命令执行、MCP 初始化、会话引用总结和手动压缩；这些活动继续只显示既有的 mode 与 elapsed。

当 `ui.statusLine.rate` 为 `false` 时，status line SHALL NOT 渲染该 segment，mode segment 的 spinner 与 elapsed 保持既有行为。

#### Scenario: 流式期间显示速率
- **WHEN** assistant turn 正在流式输出且最近窗口内观测到 token 增量
- **THEN** status line SHALL 在 `dir` segment 之后显示 `<整数> t/s`
- **THEN** 该数值 SHALL 随每次 footer 重绘按滑动窗口更新

#### Scenario: 速率宽度变化不推动其他 segment
- **WHEN** 速率从一位数变为三位数，且其他 segment 与终端宽度不变
- **THEN** `dir` 等左侧前置 segment 的起始列 SHALL 保持不变
- **THEN** 右对齐的 mode 与 key hint segment 的起始列 SHALL 保持不变
- **THEN** 仅左右之间的填充宽度 SHALL 减少

#### Scenario: 工具执行期间显示零速率
- **WHEN** assistant turn 已产出工具调用并正在本地执行该工具，窗口内没有新的 token 增量
- **THEN** status line SHALL 显示 `0 t/s`
- **THEN** mode segment SHALL 继续显示既有的 spinner 与 elapsed

#### Scenario: 本地活动不显示速率
- **WHEN** 用户执行 shell 或 shell-local 命令，或 MCP 正在初始化，且没有活跃 assistant turn
- **THEN** status line SHALL NOT 渲染输出速率 segment
- **THEN** 该行为 SHALL NOT 依赖 `ui.statusLine.rate` 的取值

#### Scenario: 关闭速率 segment
- **WHEN** `ui.statusLine.rate` 为 `false` 且 assistant turn 正在流式输出
- **THEN** status line SHALL NOT 渲染速率 segment
- **THEN** mode segment 的 spinner 与 elapsed SHALL 保持既有显示

#### Scenario: 窄终端按展示优先级逐段降级
- **WHEN** 终端宽度不足以同时容纳左右两侧的全部 segment
- **THEN** status line SHALL 按 `rate → title → approval → dir → ctx` 的顺序逐段放弃展示信息，并在每次放弃后重新尝试左右对齐
- **THEN** `model`、`effort`、`mode` 与 key hint segment SHALL NOT 被该降级丢弃
- **THEN** 每一行 SHALL 保留各 segment 的主题样式，SHALL NOT 把整行压成单一颜色或单一加粗区间
- **THEN** 已被 `ui.statusLine` 关闭的 segment SHALL NOT 因降级重新出现
- **THEN** 速率 segment SHALL NOT 改变既有的左右对齐判定条件
- **THEN** 即使全部左侧 segment 都被关闭，status line SHALL 仍左对齐输出 mode 与 key hint
