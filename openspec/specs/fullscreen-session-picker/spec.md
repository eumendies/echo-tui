# fullscreen-session-picker Specification

## Purpose
定义 fullscreen 状态行会话切换浮层：打开入口与鼠标门控、列表内容与「当前」标记、键盘与鼠标语义、切换事务与失败处理、与既有浮层的互斥、空列表与极小终端降级，以及 inline 后端不受影响。
## Requirements
### Requirement: 会话切换浮层的打开入口
fullscreen 后端 SHALL 把 status line 的会话标题段作为会话切换浮层的唯一打开入口：该段 SHALL 产出 footer 坐标空间的可点区域并声明 hover 高亮语义，可命中范围 SHALL 只覆盖该段的可见文本区间。区域产出 SHALL 与模型段、推理强度段使用同一条门控——`ui.mouseInteractionEnabled` 关闭、该段被配置关闭、status line 处于模型调节态或显示只读子 Agent 视图时 SHALL NOT 产出区域。助手回合进行中点击该段时，系统 SHALL NOT 打开浮层，SHALL 通过既有本地提示通道给出一条中文提示；回合空闲时 SHALL 打开浮层。当前目录没有持久化会话时 SHALL 照常打开浮层，SHALL NOT 因此给出拒绝提示。

#### Scenario: 点击标题段打开浮层
- **WHEN** 助手回合空闲且鼠标左键落在会话标题段的可见文本区间内
- **THEN** 系统 SHALL 在 composer 上方打开会话切换浮层
- **THEN** 焦点 SHALL 落在当前会话所在项；当前会话不在候选中时 SHALL 落在首个会话项
- **THEN** 系统 SHALL NOT 因点击改变当前会话

#### Scenario: 运行中点击只提示
- **WHEN** 助手回合正在生成且用户点击会话标题段
- **THEN** 系统 SHALL NOT 打开浮层
- **THEN** 系统 SHALL 通过既有本地提示通道给出中文提示，说明稍后再切换
- **THEN** 当前助手回合、候选列表与已选会话 SHALL 保持不变

#### Scenario: 门控与只读视图
- **WHEN** `ui.mouseInteractionEnabled` 为关闭、会话标题段被配置关闭、status line 处于模型调节态，或当前显示只读子 Agent 视图
- **THEN** 系统 SHALL NOT 为标题段产出可点区域
- **THEN** 该段 SHALL 保持纯展示，点击 SHALL NOT 命中任何区域

#### Scenario: 没有持久化会话时仍可打开
- **WHEN** 当前工作目录下没有任何持久化会话，用户点击标题段
- **THEN** 系统 SHALL 打开浮层，列表 SHALL 只包含「新建会话」动作行
- **THEN** 系统 SHALL NOT 因候选为空给出拒绝提示

### Requirement: 会话切换浮层的内容与呈现
浮层 SHALL 以无边框通栏卡片显示，占满终端安全渲染宽度，底边紧贴 composer 上沿，不覆盖也不移动 composer。列表首行 SHALL 固定为「新建会话」动作行，位于所有会话行之前；该行 SHALL NOT 显示更新时间与「当前」徽标。其余行 SHALL 按 command 层给出的顺序展示当前工作目录的持久化会话，每行 SHALL 显示会话标题，并在宽度允许时右对齐显示该会话的更新时间。当前会话所在项 SHALL 以「当前」徽标标记；键盘焦点项 SHALL 以焦点竖条与主题底色表达。列表多于可容纳行数时，底部 SHALL 显示当前可见区间与总数（形如 `6–12 / 12`），区间计数 SHALL 把动作行计入总数。浮层打开时系统 SHALL 隐藏输入光标、保留 composer 边框与正文样式、降低 status line 可选段的强调样式并降低会话文字对比度；关闭后 SHALL 恢复。

#### Scenario: 展示会话列表
- **WHEN** 浮层打开且候选非空
- **THEN** 首行 SHALL 显示「新建会话」动作行
- **THEN** 其后每一行 SHALL 显示会话标题
- **THEN** 宽度足够时 SHALL 在右侧显示该会话的更新时间
- **THEN** 系统 SHALL NOT 在浮层内展示会话预览正文、文件路径或大小

#### Scenario: 动作行不携带会话信息
- **WHEN** 浮层渲染「新建会话」动作行
- **THEN** 该行 SHALL NOT 显示更新时间
- **THEN** 该行 SHALL NOT 显示「当前」徽标，即使当前会话尚未首次落盘

#### Scenario: 标出当前会话
- **WHEN** 候选集合包含当前会话
- **THEN** 该行 SHALL 显示「当前」徽标
- **THEN** 其余行（含动作行）SHALL NOT 显示该徽标

#### Scenario: 列表溢出显示区间
- **WHEN** 候选数量多于可容纳行数
- **THEN** 浮层底部 SHALL 显示当前可见区间与总数
- **THEN** 区间 SHALL 随焦点移动更新，且 SHALL NOT 超出卡片宽度

#### Scenario: 极小终端
- **WHEN** 会话窗口只保留最少行数
- **THEN** 浮层 SHALL 至少保留一个可操作项
- **THEN** 帧长 SHALL 仍恰好等于终端总行数且 SHALL NOT 越界

### Requirement: 会话切换浮层的键盘与鼠标语义
浮层打开时，上移与下移键 SHALL 在动作行与会话行之间移动焦点并在边界处停止；`Home` / `End` SHALL 跳到列表首行（动作行）与最后一行会话；回车键 SHALL 提交焦点项——焦点为会话行时切换到该会话，焦点为动作行时开启新会话；`Esc` SHALL 关闭浮层且不提交任何动作；鼠标左键点击某一项 SHALL 等同于选中并提交该项；点击浮层矩形之外 SHALL 只关闭浮层；滚轮 SHALL 按一项的步长移动焦点且 SHALL NOT 提交。任何非导航按键 SHALL 先关闭浮层，再把按键交回下层处理。移动焦点 SHALL NOT 改变当前会话。系统 SHALL NOT 提供按屏翻页键：列表可见行数由渲染器按终端高度决定，控制器不持有同一份推导。

#### Scenario: 键盘移动与提交
- **WHEN** 用户在浮层中用方向键改变焦点后按下回车
- **THEN** 焦点为会话行时系统 SHALL 切换到该行对应的会话并关闭浮层
- **THEN** 切换发生前按下方向键 SHALL NOT 改变当前会话

#### Scenario: 提交动作行开启新会话
- **WHEN** 用户把焦点移到「新建会话」动作行并按下回车
- **THEN** 系统 SHALL 关闭浮层并按新建会话事务处理
- **THEN** 系统 SHALL NOT 向任何历史会话发起加载

#### Scenario: 首尾跳转
- **WHEN** 用户在浮层中按下 `Home` 或 `End`
- **THEN** 焦点 SHALL 分别跳到首行（动作行）与最后一行
- **THEN** 焦点 SHALL 始终落在候选范围内

#### Scenario: 点击项与点击遮罩
- **WHEN** 用户左键点击「新建会话」动作行
- **THEN** 系统 SHALL 按新建会话事务处理
- **WHEN** 用户左键点击某一会话行
- **THEN** 系统 SHALL 切换到该项对应的会话
- **WHEN** 用户左键点击浮层矩形之外
- **THEN** 系统 SHALL 关闭浮层并保持当前会话与记录不变

#### Scenario: 滚轮只移动焦点
- **WHEN** 指针在浮层矩形内滚动滚轮
- **THEN** 系统 SHALL 按滚轮方向移动焦点并在边界处停止
- **THEN** 系统 SHALL NOT 提交切换、新建、关闭浮层或滚动底层会话

#### Scenario: Esc 与非导航按键
- **WHEN** 浮层打开且用户按下 `Esc`
- **THEN** 系统 SHALL 关闭浮层且保持当前会话与记录不变
- **WHEN** 浮层打开且用户输入普通文本或其它快捷键
- **THEN** 系统 SHALL 先关闭浮层，再让该输入继续由下层消费者处理

### Requirement: 会话切换事务
提交切换时系统 SHALL 先加载目标会话，只有在加载成功后才停止离开会话的后台任务；加载失败时 SHALL 保持原会话与会话任务不变，并通过既有本地提示通道报告失败。切换成功时系统 SHALL 一并清空排队消息与历史会话引用、刷新 context usage 并按新的会话重建整屏投影。切换 SHALL NOT 修改会话 journal、索引、settings sidecar 或 provider 请求内容。fullscreen 多标签下，提交切换前系统 SHALL 先查询已打开 session 的标签映射：若目标 session 已由其他标签持有，系统 SHALL 关闭浮层、激活该标签并停止处理，SHALL NOT 重复加载、复制会话或停止当前标签的任务；若目标 session 已由当前标签持有，系统 SHALL 只关闭浮层，SHALL NOT 改变会话、草稿或任务。

#### Scenario: 切换成功
- **WHEN** 用户确认切换到一个可加载的历史会话
- **THEN** 系统 SHALL 用该会话的 records、change history、模型与授权状态替换当前会话
- **THEN** 系统 SHALL 停止离开会话的后台任务
- **THEN** 整屏 SHALL 按新会话重建，状态行标题 SHALL 显示新会话标题

#### Scenario: 加载失败
- **WHEN** 目标会话无法加载
- **THEN** 系统 SHALL 保持原会话、原任务与原 status line
- **THEN** 系统 SHALL 通过既有本地提示通道报告失败原因

#### Scenario: 切换清空排队消息
- **WHEN** 切换发生且存在尚未派发的排队消息
- **THEN** 该排队消息 SHALL 被清空，SHALL NOT 被发送到切换后的会话
- **THEN** 系统 SHALL NOT 因切换自动开始新的助手回合

#### Scenario: 会话已由其他标签打开
- **WHEN** 标签 B 通过切换浮层选择一个已由标签 A 打开的 session
- **THEN** 系统 SHALL 关闭浮层并激活标签 A
- **THEN** 标签 B 的会话、草稿、任务与标签集合 SHALL 保持不变
- **THEN** 系统 SHALL NOT 为标签 B 加载第二份 session

#### Scenario: 当前标签重复选择
- **WHEN** 当前标签通过切换浮层选择它已经打开的 session
- **THEN** 系统 SHALL 只关闭浮层
- **THEN** 当前会话、草稿、后台任务与 status line SHALL 保持不变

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

### Requirement: inline 后端不受影响
本变更 SHALL 只作用于 fullscreen 后端。inline 后端的 status line SHALL 保持既有文本、不产出会话标题段区域，SHALL NOT 投影会话切换浮层；会话切换在 inline 后端仍只通过 `/resume` 完成。

#### Scenario: inline 状态行保持纯展示
- **WHEN** inline 后端渲染 status line
- **THEN** 会话标题段 SHALL 保持纯文本，不产出可点区域
- **THEN** 系统 SHALL NOT 因点击或 hover 改变 status line 的任何内容

#### Scenario: 数据模型不携带呈现方式
- **WHEN** 检查会话切换浮层的快照、控制器与渲染器
- **THEN** 它们 SHALL NOT 出现在 inline 后端的渲染路径上
- **THEN** 命令层与持久化层 SHALL NOT 因本变更新增字段

### Requirement: 新建会话事务
提交「新建会话」动作行时，系统 SHALL 先关闭浮层，再以离开会话的身份复用 `/clear` 的会话切换事务：先读取离开会话的 session 身份，再清空驻留 records、压缩状态、排队消息与历史会话引用，把模型与推理强度回退到当前全局默认，清空内存工具授权，并按空白会话重建整屏投影；离开会话的后台任务 SHALL 在被解绑前按该身份定位并停止。新建会话 SHALL NOT 修改任何已持久化会话的 journal、索引或 settings sidecar，SHALL NOT 自动开始助手回合，也 SHALL NOT 要求二次确认。fullscreen 多标签下，该动作 SHALL 只作用于当前活动标签，SHALL NOT 新建标签，也 SHALL NOT 改变其他标签的会话、草稿、任务或视图。

#### Scenario: 新建成功
- **WHEN** 用户在浮层中提交「新建会话」动作行
- **THEN** 系统 SHALL 关闭浮层并清空当前标签的视图与排队消息
- **THEN** status line 的会话标题 SHALL 显示未命名对话，`ctx` 段 SHALL 因 usage 被清空而消失
- **THEN** 离开会话的后台任务 SHALL 被停止，且其终态通知 SHALL NOT 写入新会话

#### Scenario: 空会话重复新建
- **WHEN** 当前标签的会话尚未落盘且用户再次提交「新建会话」
- **THEN** 系统 SHALL 正常关闭浮层并保持空白会话状态
- **THEN** 系统 SHALL NOT 报错或给出拒绝提示

#### Scenario: 新会话继续写入
- **WHEN** 新建会话后用户发送第一条消息
- **THEN** 系统 SHALL 为该消息创建新的 session journal
- **THEN** 先前的会话 SHALL 仍可通过同一浮层恢复

#### Scenario: 不中断进行中的回合
- **WHEN** 助手回合正在生成
- **THEN** 会话标题段 SHALL NOT 打开浮层，因此提交「新建会话」的入口不可达
- **THEN** 系统 SHALL NOT 因新建动作中断或取消该回合

#### Scenario: 其他标签不受影响
- **WHEN** 标签 A 提交「新建会话」且标签 B 正在运行
- **THEN** 标签 B 的会话、草稿、后台任务与视图 SHALL 保持不变
- **THEN** 标签集合 SHALL 保持不变，系统 SHALL NOT 自动激活新标签

