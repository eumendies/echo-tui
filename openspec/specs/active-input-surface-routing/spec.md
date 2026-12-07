# active-input-surface-routing Specification

## Purpose
定义有效输入消费者的统一解析、键盘与鼠标语义路由、footer surface 投影一致性，以及既有输入优先级和生命周期的保持规则。
## Requirements
### Requirement: 有效输入消费者由共享 resolver 解析
系统 SHALL 以结构化 `InputConsumer` 契约表示可接收语义输入事件的 footer 交互能力。契约 SHALL 支持活跃判定和键盘事件处理，并 MAY 提供 footer surface 投影或结构化鼠标 target 处理能力；系统 SHALL 允许既有 context 通过 adapter 接入，且 SHALL NOT 要求它们继承共同基类。`ActiveInputResolver` SHALL 按唯一的有序注册表、在每次解析时返回第一个活跃消费者，而 SHALL NOT 以可变的全局 active UI 字段作为事实来源。

#### Scenario: 高优先级 modal 覆盖低优先级消费者
- **WHEN** 用户问题与工具审批同时处于活跃状态
- **THEN** resolver SHALL 返回用户问题消费者
- **THEN** 工具审批、低优先级 footer 交互和 composer SHALL NOT 消费该事件

#### Scenario: 高优先级消费者关闭后恢复下层状态
- **WHEN** 一个高优先级消费者关闭，且较低优先级消费者仍处于活跃状态
- **THEN** resolver 的下一次解析 SHALL 返回该较低优先级消费者
- **THEN** 系统 SHALL NOT 要求调用方手动恢复或重新打开该较低优先级状态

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

### Requirement: 可见 footer surface 与有效输入焦点一致
系统 SHALL 从同一 resolver 结果派生高优先级 footer `CommandSurface`，避免 render 路径与键盘路径分别维护 modal 顺序。消费者提供的全局 overlay surface SHALL 在主会话、BTW 或 subagent view owner 可见时覆盖 footer；主会话专属 command/local surface SHALL 继续仅在 main owner 可见。没有 `CommandSurface` 投影的消费者 SHALL 保持既有 composer、model tuning、reference preparation 或 owner 专属 footer 渲染方式。

#### Scenario: 用户问题覆盖 subagent view
- **WHEN** subagent view 是当前可见 owner，且用户问题成为最高优先级消费者
- **THEN** footer SHALL 显示用户问题 surface 并由该消费者接收输入
- **THEN** 用户问题关闭后 SHALL 恢复仍活跃的 subagent view 投影和既有输入语义

#### Scenario: BTW 不错误显示主 command surface
- **WHEN** BTW owner 活跃且其既有 command session 保持活跃
- **THEN** 系统 SHALL 继续渲染 BTW 专属 footer 而不是主会话 command surface
- **THEN** 高优先级 global overlay 出现和关闭后 SHALL 保持 BTW owner 的既有恢复语义

### Requirement: 输入调度保留协议与生命周期边界
`InputEventController` SHALL 继续拥有跨 stdin chunk 的 key parser、最近输入时间戳、终端协议事件优先消费，以及同一 chunk 内异步 command/submit 工作的既有等待边界。controller SHALL 将普通语义事件交由 resolver 的当前消费者处理，而 SHALL NOT 因新增 footer surface 再次直接枚举具体 modal context。消费者与 composer fallback SHALL 保持既有 Exit 放行、command session 关闭后的 pending dispatch，以及 Esc 对 pending message、会话引用、shell 命令和 assistant turn 的处理顺序。

#### Scenario: command 异步关闭后继续处理 queued message
- **WHEN** 活跃 command session 异步处理一个事件并关闭 session
- **THEN** 系统 SHALL 在该异步处理完成后保持既有 pending message dispatch 时机
- **THEN** 同一 stdin chunk 的异步工作 SHALL 继续使用既有聚合等待语义

#### Scenario: 普通 composer 的 Esc 顺序不变
- **WHEN** 没有更高优先级消费者消费 Esc
- **THEN** 系统 SHALL 继续按 pending message、会话引用、活跃 shell 命令、活跃 assistant turn 的顺序尝试处理
- **THEN** 首个成功处理者 SHALL 阻止之后的低优先级动作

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

### Requirement: 未声明滚轮能力的 modal 不阻断视口滚轮
用户问题消费者 SHALL 继续保持最高输入优先级并消费其键盘语义，但当它没有声明 footer 滚轮能力时，fullscreen 的 transcript 视口滚轮 SHALL 仍可被 input resolver/pointer 路由命中。系统 SHALL NOT 把 `getPointerConsumer()` 返回的 choice 消费者当作必须接管所有 wheel 的消费者；只有实际声明了 wheel target 的 footer 区域才拥有优先级。modal 关闭或被取消后，路由 SHALL 恢复原有视口与 composer 行为，不保留临时 wheel 权限。

#### Scenario: 用户问题 modal 无 footer wheel
- **WHEN** fullscreen question panel 活跃且用户问题消费者未声明 footer 滚轮能力
- **THEN** 滚轮落在 transcript 区域 SHALL 命中 fullscreen 视口
- **THEN** resolver SHALL NOT 因 modal 优先级丢弃该视口滚轮

#### Scenario: modal 关闭后恢复
- **WHEN** 用户问题 panel 关闭
- **THEN** 视口滚轮与原有 pointer 消费者路由 SHALL 恢复正常
- **THEN** 系统 SHALL NOT 保留仅供 modal 使用的临时滚轮状态

