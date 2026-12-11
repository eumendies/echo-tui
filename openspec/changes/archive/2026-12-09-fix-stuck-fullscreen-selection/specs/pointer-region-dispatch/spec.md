## ADDED Requirements

### Requirement: 未完成拖选的捕获具有明确生命周期
拖选捕获 SHALL 绑定发起手势的会话和 owner，直到正常释放、明确无按键恢复结束或明确取消。新的鼠标按下取代当前拖选时，系统 SHALL 先通知原 owner 取消未完成手势并停止其附属自动滚动，再按当前帧处理新的按下；取消 SHALL NOT 冒充正常释放或触发复制。活动会话切换或原 owner 失效时，系统 SHALL 取消旧手势，SHALL NOT 把旧捕获交给当前帧中的同名新 owner。普通重绘和不接管会话选区的瞬时通知 SHALL NOT 单独取消在途拖选。

#### Scenario: 拖选中另一个按键按下
- **WHEN** fullscreen 会话拖选正在边界自动滚动，终端报告另一个鼠标按键按下
- **THEN** 系统 SHALL 取消旧拖选捕获并停止旧自动滚动
- **THEN** 系统 SHALL NOT 因取消旧手势复制文本或触发其他区域的点击

#### Scenario: 新的合法左键按下开始新手势
- **WHEN** 旧会话拖选尚未结束，而新的左键按下命中当前帧的会话选区
- **THEN** 系统 SHALL 先取消旧拖选及其自动滚动，SHALL NOT 为旧手势复制
- **THEN** 系统 SHALL 按当前帧建立新的拖选，新的合法释放 SHALL 沿用既有复制语义

#### Scenario: 活动标签切换不转交旧捕获
- **WHEN** 一个标签仍有未完成的会话拖选，用户切换到另一标签
- **THEN** 系统 SHALL 取消原标签的未完成拖选与自动滚动，SHALL NOT 为其复制
- **THEN** 后续鼠标报告 SHALL NOT 被派发为新标签上旧手势的继续或释放
- **THEN** 不存在未完成拖选的其他标签选区 SHALL NOT 被改变

#### Scenario: 帧更新保留有效拖选
- **WHEN** 正常会话拖选期间由于流式输出、视口滚动或瞬时通知而发布新帧
- **AND** 发起手势的活动会话与 owner 仍然有效
- **THEN** 系统 SHALL 保留该拖选捕获并继续按既有语义处理按住左键的移动和释放

#### Scenario: 选区 owner 失效
- **WHEN** 在途拖选的原 owner 已被替换或不再有效
- **THEN** 系统 SHALL 取消该 owner 的未完成拖选及自动滚动
- **THEN** 系统 SHALL NOT 将其释放或移动交给替代 owner，也 SHALL NOT 因取消复制
