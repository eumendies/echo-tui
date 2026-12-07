## MODIFIED Requirements

### Requirement: 与其它浮层和模态的优先级
一帧内系统 SHALL 至多投影一个浮层。context 用量浮层 SHALL 在输入仲裁把它选为当前消费者时才投影；工具审批、用户问题、文件选择或自动更新等更高优先级的消费者接管输入时 SHALL NOT 投影该浮层。较低优先级的消费者仍活跃时 SHALL NOT 阻止已经获胜的浮层投影。帧刷新前命中旧浮层区域的点击 SHALL NOT 交给已失效的浮层，也 SHALL NOT 穿透到下层控件。

浮层打开期间助手回合 SHALL 照常运行与重绘；打开或关闭该浮层 SHALL NOT 中断回合、清空 context usage 或追加 transcript 记录。

#### Scenario: 模态接管时省略浮层
- **WHEN** context 用量浮层打开后工具审批或用户问题接管输入
- **THEN** 下一帧 SHALL NOT 绘制 context 用量浮层
- **THEN** 命中旧浮层区域的点击 SHALL NOT 关闭模态或穿透到 footer 控件

#### Scenario: 运行中打开不中断回合
- **WHEN** 助手回合正在进行且用户点击 `ctx` 段
- **THEN** 系统 SHALL 打开 context 用量浮层
- **THEN** 该回合 SHALL 继续运行，status line SHALL 继续刷新

#### Scenario: 浮层不落盘
- **WHEN** context 用量浮层打开后关闭
- **THEN** 系统 SHALL NOT 追加 transcript record 或写入会话 journal
