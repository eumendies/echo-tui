## MODIFIED Requirements

### Requirement: 阻塞式提示面板通过统一端口接入
输入仲裁链 SHALL 直接接入实现共同 UI 控制器契约的工具审批、用户问题、文件选择、启动更新与子 Agent 窗口控制器，SHALL NOT 通过 `withModal` 或每个控制器对应的转发对象生成重复的消费者身份、活跃判定、视图和键盘能力。fullscreen 的键盘浮层 SHALL 按自身能力直接接入同一仲裁链。现有 resolver SHALL 仍按固定顺序选择唯一活跃消费者，并从该消费者派生输入与适用的可见 surface；语义指针目标 SHALL 在现有路由完成身份、winner 和能力校验后交给控制器。会话窗口的正文 owner SHALL 由会话投影独立选择，SHALL NOT 由输入赢家替代。

#### Scenario: 四类面板不再经包装接入
- **WHEN** 会话运行时构建输入仲裁链
- **THEN** 工具审批、用户问题、文件选择与启动更新 SHALL 分别以控制器本身接入
- **THEN** 系统 SHALL NOT 再创建重复转发这四类控制器共同能力的中间消费者

#### Scenario: 子 Agent 窗口不再经包装接入
- **WHEN** 会话运行时构建输入仲裁链
- **THEN** 子 Agent 窗口控制器 SHALL 直接作为同一输入消费者接入，SHALL NOT 生成转发身份、活跃判定与事件处理的额外对象
- **THEN** 其优先级 SHALL 仍低于共享提示与 fullscreen 会话浮层，并高于活跃 command session 及其后消费者
- **THEN** 其真实窗口视图 SHALL 以独立会话窗口视图分类区分于 `CommandSurface` 和 fullscreen popover；resolver SHALL NOT 将其投影为二者，其他无视图键盘消费者 SHALL 仍能接入

#### Scenario: 子 Agent 窗口被高优先级面板接管输入
- **WHEN** 子 Agent 窗口打开且工具审批或用户问题成为当前输入赢家
- **THEN** 窗口 SHALL 继续作为正文 owner，高优先级面板 SHALL 提供 footer surface 并消费输入
- **THEN** 面板关闭后 resolver SHALL 按原顺序重新选择仍打开的窗口，SHALL NOT 要求重新打开或丢弃窗口状态

#### Scenario: 新增提示面板不改变仲裁结构
- **WHEN** 未来新增一个需要键盘输入的提示控制器
- **THEN** 控制器 SHALL 能通过共同契约和其在装配中的明确优先级位置直接接入
- **THEN** 系统 SHALL NOT 需要修改 resolver 的仲裁算法或添加面向该控制器的专属分支
- **THEN** 系统 SHALL NOT 需要为它再创建一套浮层登记、平行状态或专属输入转发机制

#### Scenario: 既有优先级与生命周期保持
- **WHEN** 用户问题与工具审批同时活跃
- **THEN** resolver SHALL 仍选择用户问题控制器
- **THEN** 高优先级面板关闭后 SHALL 仍按既有规则回落到仍活跃的次高优先级消费者

#### Scenario: 输入焦点与面板投影同源
- **WHEN** 当前获胜的控制器具有 surface 视图
- **THEN** 两种模式的可见面板 SHALL 从该控制器的同一份视图投影产生
- **THEN** 系统 SHALL NOT 在渲染路径另行维护提示控制器优先级

#### Scenario: 指针处理验证当前赢家
- **WHEN** 当前帧的提示区域命中一个点击或滚轮目标，而输入优先级已改变
- **THEN** 旧控制器 SHALL NOT 执行已失效的动作
- **THEN** 系统 SHALL NOT 因去除转发包装而跳过身份、能力或当前 winner 校验

### Requirement: 输入优先级与既有行为保持一致
resolver 的注册顺序 SHALL 保持既有输入优先级：用户问题、工具审批、文件选择、自动更新、fullscreen 会话键盘浮层、subagent view、活跃 command session、会话引用准备、本地 info surface、model tuning，最后才是普通 composer fallback。普通 composer 中可见的 slash suggestion SHALL 作为低优先级输入 interceptor 接入；其处理结果 SHALL 能表达继续本次事件路由。打开尚未活跃的 subagent view、打开 model tuning 以及其他普通 composer 快捷键 SHALL 保持既有 fallback/生命周期语义。

补全语义 SHALL 按 slash 建议的阶段区分：命令名阶段的 Enter SHALL 补全选中命令名后继续进入提交流程，Tab SHALL 补全并消费事件；参数阶段的 Tab SHALL 补全并消费事件，Enter SHALL 先由该命令判定当前参数是否已是完整可提交的值——已完整时 SHALL 原样提交用户输入，未完整时才补全后提交。两个阶段的 Enter 都 SHALL 继续进入普通提交路径，SHALL NOT 被 interceptor 无条件吞掉。

#### Scenario: 文件选择优先于自动更新与 composer
- **WHEN** file picker 与自动更新提示同时可消费输入
- **THEN** resolver SHALL 将键盘事件交给 file picker
- **THEN** 自动更新提示和 composer SHALL NOT 响应该事件

#### Scenario: 命令名阶段的 Enter 保持提交语义
- **WHEN** 普通 composer 显示命令名建议且用户按 Enter
- **THEN** suggestion interceptor SHALL 补全选中的命令名
- **THEN** 事件 SHALL 继续进入普通 composer 提交路径而不是被 interceptor 无条件吞掉

#### Scenario: 参数阶段的 Enter 保持提交语义
- **WHEN** 普通 composer 显示参数建议且用户按 Enter
- **THEN** 事件 SHALL 继续进入普通 composer 提交路径
- **THEN** 提交的文本 SHALL 由该命令的参数完整性判定决定是补全后文本还是用户原始输入

#### Scenario: Tab 始终消费事件
- **WHEN** 普通 composer 显示 slash 建议且用户按 Tab
- **THEN** suggestion interceptor SHALL 补全选中候选并消费该事件
- **THEN** 系统 SHALL NOT 因补全而提交
