## ADDED Requirements

### Requirement: 鼠标移动保留终端报告的无按键语义
系统 SHALL 从合法 SGR 移动报告中区分终端明确报告的无按键移动与按住左键的移动，并把该区别保留到指针路由。系统 SHALL NOT 仅凭 `button: other` 或编码低两位认定无按键；未知、未支持或扩展按键 SHALL NOT 被误判为明确无按键。该语义表示终端报告的状态，SHALL NOT 被描述为应用直接读取的物理鼠标状态。

#### Scenario: 无修饰键的无按键移动
- **WHEN** 系统收到完整的 SGR `35M` 鼠标移动报告及合法坐标
- **THEN** 系统 SHALL 将其识别为终端报告的无按键移动，并保留原来的屏幕坐标

#### Scenario: 带修饰键的无按键移动
- **WHEN** 系统收到无按键移动且编码包含 Shift、Alt 或 Ctrl 修饰键
- **THEN** 系统 SHALL 仍能识别无按键语义
- **THEN** 系统 SHALL 同时保留各修饰键状态

#### Scenario: 按住左键的移动
- **WHEN** 系统收到无修饰键的 SGR `32M` 报告
- **THEN** 系统 SHALL 将其识别为按住左键的移动
- **THEN** 系统 SHALL NOT 将其认定为无按键移动

#### Scenario: 扩展按键不能冒充无按键
- **WHEN** 系统收到低位与无按键移动相同、但含扩展按键标志的移动报告，例如 `163M`
- **THEN** 系统 SHALL NOT 将该报告识别为明确无按键移动
- **THEN** 未支持的扩展按键 SHALL NOT 被当作左键或可执行业务滚轮

#### Scenario: 无按键报告跨输入块
- **WHEN** 一个合法的无按键移动报告跨多个 stdin chunk 到达
- **THEN** 系统 SHALL 在报告完整后产生与整块输入相同的无按键语义与坐标
- **THEN** 系统 SHALL NOT 把报告残片写入 composer

### Requirement: 悬空拖选后的鼠标追踪恢复尝试
系统 SHALL 在识别出 fullscreen 会话拖选捕获与终端无按键报告矛盾后，先结束本地悬空手势；若 stdin、stdout 与鼠标追踪仍处于有效交互状态，系统 SHALL 针对此次异常尝试一次关闭并重新启用当前需要的鼠标报告模式。该尝试 SHALL NOT 合成鼠标事件，也 SHALL NOT 假定终端一定恢复释放和拖动报告。退出、鼠标追踪已关闭或非 TTY 时，系统 SHALL NOT 重新启用鼠标报告。

#### Scenario: 单次异常触发一次重初始化
- **WHEN** fullscreen 正在捕获会话选区拖选，终端报告明确的无按键移动，且鼠标追踪仍应启用
- **THEN** 系统 SHALL 停止本地旧拖选，并为该手势尝试一次追踪关闭和重新启用
- **THEN** 重新启用 SHALL 采用仍有效的当前帧所需模式，SHALL NOT 因同模式去重而吞掉恢复尝试

#### Scenario: 后续 hover 与普通重绘不反复重置
- **WHEN** 一次悬空拖选已经完成恢复处理，随后连续收到无按键移动或普通重绘
- **THEN** 系统 SHALL NOT 因这些事件重复执行同一次恢复的追踪重初始化
- **THEN** 后续移动 SHALL 遵循正常 hover 与当前帧命中语义

#### Scenario: 已关闭或退出时不恢复旧模式
- **WHEN** 异常发生后但重初始化生效前，应用开始退出或当前状态不再需要鼠标追踪
- **THEN** 系统 SHALL NOT 为旧手势重新启用鼠标追踪
- **THEN** 终端清理 SHALL 仍沿用既有清理路径

#### Scenario: 正常交互与非交互路径不触发恢复
- **WHEN** 没有悬空选区捕获，或正常拖选收到左键释放，或运行于非 TTY 与 headless 模式
- **THEN** 系统 SHALL NOT 因普通 hover、正常释放或重绘尝试异常重初始化
- **THEN** 既有终端模式、键盘输入和非交互行为 SHALL 保持不变
