## MODIFIED Requirements

### Requirement: 当前 footer 布局提供版本化鼠标命中区域
系统 SHALL 仅在 `ui.mouseInteractionEnabled` 为 true 时产出可选鼠标区域；fullscreen 后端的标签栏、标签溢出列表、会话窗口滚轮与文本选区属于核心交互，SHALL 不因该开关关闭而消失。每个区域 SHALL 绑定当前 render version、归属处理器身份、该处理器内的稳定元素身份、可见范围与结构化语义目标，并 MAY 声明 hover 语义。footer 内元素 SHALL 使用 footer 相对行坐标，fullscreen 标签栏、标签列表与会话窗口内控件 SHALL 使用屏幕绝对坐标。高度裁剪、窗口化、`more` 提示、不可选行、用户关闭 UI 鼠标交互或被替换的 footer SHALL NOT 暴露可执行区域；核心交互区域不受该限制。区域、hover 状态与定位信息 SHALL NOT 写入 transcript、会话持久化或 provider request。

#### Scenario: 仅可见 option 可命中
- **WHEN** 已开启 UI 鼠标交互的支持鼠标列表因 footer 高度预算而窗口化
- **THEN** 区域集合 SHALL 只包含当前实际渲染的可选项
- **THEN** 被裁剪的 option 与 `more` 提示行 SHALL NOT 可通过鼠标直接选择或确认

#### Scenario: 关闭设置不生成可选区域
- **WHEN** `ui.mouseInteractionEnabled` 为 false
- **AND** 当前 footer 的布局 surface 本身提供候选区域
- **THEN** 最终 footer layout SHALL 不包含该 surface 的可执行区域
- **THEN** 系统 SHALL NOT 因该 layout 启用可选交互的 hover 或点击动作
- **THEN** fullscreen 标签栏、标签溢出列表、会话窗口滚轮与文本选区区域 SHALL 照常产出

#### Scenario: 新 render 使旧区域失效
- **WHEN** footer 因输入、UI 鼠标交互设置变化、surface owner 切换、resize recovery 或清理而完成新 render
- **THEN** 系统 SHALL 使上一 render version 的区域集合失效
- **THEN** 迟到的鼠标事件 SHALL NOT 作用于旧 layout 的目标

#### Scenario: 通用 choice 布局保留消费者身份
- **WHEN** 已开启 UI 鼠标交互且不同业务消费者使用同一个 choice footer 布局
- **THEN** renderer SHALL 为当前可见 option 生成带当前消费者身份的 region
- **THEN** 系统 SHALL NOT 通过猜测 `choice` 的业务来源来决定处理者
