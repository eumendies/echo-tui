## MODIFIED Requirements

### Requirement: 与既有浮层和命令面板的互斥
同一帧 SHALL 至多投影一个浮层。会话切换浮层获胜时 SHALL 优先于较低优先级的命令面板；更高优先级的提示（工具审批、用户提问、文件选择器等）接管输入时 SHALL 在下一帧省略该浮层及其命中区域，且帧刷新前的旧区域点击 SHALL NOT 交给旧浮层，也 SHALL NOT 穿透到下层控件。

#### Scenario: 浮层优先于已打开的命令面板
- **WHEN** 存在活跃的 command session surface 且会话切换浮层状态仍为打开
- **THEN** 系统 SHALL 投影获胜的会话切换浮层，并将输入与浮层指针区域交给它
- **THEN** 命令会话 SHALL 保留原有状态，并在浮层关闭后按既有顺序恢复

#### Scenario: 高优先级提示接管
- **WHEN** 工具审批或用户提问在浮层打开时接管输入
- **THEN** 系统 SHALL 在下一帧省略该浮层
- **THEN** 命中旧浮层区域的点击 SHALL NOT 切换会话
