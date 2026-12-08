## MODIFIED Requirements

### Requirement: UI 鼠标交互设置在当前 TUI 即时生效
TUI SHALL 在 app 创建、配置中心成功保存或 `config.json` watcher 安装新 App settings snapshot 后使用归一化的 `ui.mouseInteractionEnabled`。设置变化 SHALL 通过普通重绘即时更新可选鼠标交互投影；系统 SHALL NOT 为此 destructive replay transcript、追加 transcript record、改变 active assistant turn 或改变键盘输入语义。关闭设置 SHALL 移除通知卡片等可选交互区域，但 fullscreen 的标签栏、标签浮层、会话窗口滚轮与文本选区 SHALL 继续按既有基础交互规则工作；inline SHALL 保持关闭设置时原有的终端鼠标行为。

#### Scenario: 开启设置后激活当前可操作 UI
- **WHEN** 当前 TUI 实例安装 `ui.mouseInteractionEnabled: true` 的新 App settings snapshot
- **AND** 当前可见 footer 存在既有可操作的 pointer consumer
- **THEN** 下一次重绘 SHALL 按终端鼠标交互规范启用该 consumer 的鼠标能力
- **THEN** 既有键盘焦点和业务 surface 状态 SHALL 保持不变

#### Scenario: inline 关闭设置时恢复普通终端鼠标行为
- **WHEN** inline 当前可见 footer 正在启用 UI 鼠标交互
- **AND** 配置中心保存或 watcher 将 `ui.mouseInteractionEnabled` 更新为 `false`
- **THEN** 下一次 footer 重绘 SHALL 移除可执行 hit region 并停用终端鼠标报告
- **THEN** 系统 SHALL 清理当前鼠标 frame 与未完成的坐标校准，且不得执行迟到鼠标事件的业务动作

#### Scenario: fullscreen 关闭设置只移除可选区域
- **WHEN** fullscreen 将 `ui.mouseInteractionEnabled` 更新为 `false`
- **THEN** 下一帧 SHALL NOT 发布通知卡片或状态栏等可选点击区域
- **THEN** 标签栏和标签浮层 SHALL 继续可用；没有独占浮层时会话窗口滚轮和文本选区 SHALL 继续可用，并按现有区域规则维持终端鼠标报告
- **THEN** 设置关闭后的旧可选区域 SHALL NOT 继续执行业务动作

#### Scenario: 关闭设置时会话菜单已打开
- **WHEN** 状态栏菜单、会话切换菜单或 context 用量卡打开期间关闭鼠标设置
- **THEN** 会话浮层 SHALL 保持可见并继续接管键盘，但 SHALL NOT 发布可选点击或滚轮区域
- **THEN** 旧浮层区域与旧状态栏区域 SHALL NOT 再执行点击或滚轮动作

#### Scenario: 后台标签重建不吞掉活动标签刷新
- **WHEN** fullscreen 同一次配置变更关闭鼠标交互并更改历史渲染预算
- **AND** 活动标签只需刷新 footer，而后台标签需要重建
- **THEN** 系统 SHALL 在重建后台标签后刷新活动标签，并发布移除可选交互区域的新帧
- **THEN** 配置关闭后命中旧审批、问题或文件选择区域的点击与滚轮 SHALL NOT 执行对应动作，也 SHALL NOT 穿透到其他控件
