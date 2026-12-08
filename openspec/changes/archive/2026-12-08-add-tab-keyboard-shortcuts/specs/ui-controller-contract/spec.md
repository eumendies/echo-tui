## MODIFIED Requirements

### Requirement: 控制器直接接入既有路由并保持优先级
两种模式 SHALL 复用现有输入解析、`ActiveInputResolver`、指针注册和当前帧命中；共享提示、子 Agent 窗口与 fullscreen 会话键盘浮层 SHALL 直接作为消费者接入既有顺序，通知 SHALL NOT 接入键盘仲裁。系统 SHALL NOT 以 `withModal`、fullscreen 登记项或逐控制器转发对象重复映射共同协议；已有指针路由、winner 校验和需要的语义目标分发 SHALL 继续承担有效性边界。应用级标签输入边界 SHALL 在会话输入链之前处理 `Esc` 与标签快捷键，未消费的键 SHALL 进入当前会话。

#### Scenario: 子 Agent 窗口直接接入输入链
- **WHEN** 会话运行时构建输入仲裁链
- **THEN** 子 Agent 窗口控制器 SHALL 本身作为消费者接入既有优先级位置，SHALL NOT 另建身份、活跃判定和按键处理的转发对象
- **THEN** resolver SHALL 区分会话窗口快照、面板与浮层，而不将窗口快照当成获胜消费者的 footer surface

#### Scenario: 窗口正文与输入赢家独立
- **WHEN** 子 Agent 窗口活跃期间工具审批或用户问题获得输入优先级
- **THEN** 窗口 SHALL 保持正文 owner，高优先级面板 SHALL 显示并消费输入
- **THEN** 面板关闭后窗口 SHALL 继续可见并恢复既有输入语义，SHALL NOT 重新创建或重新打开窗口

#### Scenario: 高优先级提示接管已打开菜单
- **WHEN** fullscreen 会话菜单打开后工具审批或用户问题接管输入
- **THEN** 键盘和面板 SHALL 交给共享 resolver 的高优先级控制器
- **THEN** 下一帧 SHALL 省略该菜单，旧菜单区域 SHALL NOT 执行其动作或穿透底层

#### Scenario: 输入消费者明确放行
- **WHEN** 当前唯一有效的会话消费者处理一个按键并返回 `false`
- **THEN** 系统 SHALL 按既有规则交给 composer fallback
- **THEN** 系统 SHALL NOT 继续遍历并调用下一个较低优先级消费者

#### Scenario: 标签快捷键由外壳消费
- **WHEN** fullscreen 中应用级标签输入边界收到标签快捷键
- **THEN** 该按键 SHALL 由应用外壳消费，SHALL NOT 进入 `ActiveInputResolver` 选出的会话消费者
- **THEN** 应用外壳 SHALL 复用既有标签动作，SHALL NOT 为该快捷键引入第二套标签状态或独立控制器身份

#### Scenario: 标签浮层遮住会话菜单
- **WHEN** 标签浮层遮住一个仍打开的会话菜单
- **THEN** 标签浮层 SHALL 按原有规则优先显示并消费自己的 Esc
- **THEN** 其它按键 SHALL 继续进入当前会话输入链，即使菜单被视觉遮住
