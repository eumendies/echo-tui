# multi-session-runtime Specification

## Purpose
TBD - created by archiving change add-session-tabs. Update Purpose after archive.
## Requirements
### Requirement: 标签级运行时状态隔离
每个标签 SHALL 拥有独立的会话运行时，包括独立 composer、transcript 与 session 指针、compaction、todo、change history、响应锁、pending、spinner、输出速率、交互模式、context usage、会话级模型选择、待发送消息、会话引用、subagent 运行状态、BTW 会话、command session、文件选择器、工具审批队列、用户提问队列与通知队列。一个标签的活动状态 SHALL NOT 改变另一个标签的上述状态。进程级服务 SHALL 保持共享，包括终端、stdin、键盘鼠标解析、整屏绘制器、配置与监听、主题、MCP、hooks、usage、observation、transcript 文件存储、后台任务管理器与标签注册表。

#### Scenario: 草稿与响应锁隔离
- **WHEN** 标签 A 正在运行 assistant turn，用户在标签 B 中输入草稿
- **THEN** 标签 B 的 composer SHALL 正常接收输入
- **THEN** 标签 A 的响应锁 SHALL NOT 阻止标签 B 提交自己的请求

#### Scenario: 审批与提问隔离
- **WHEN** 标签 A 在等待工具审批，用户切换到标签 B
- **THEN** 标签 B 的 footer SHALL NOT 显示标签 A 的审批面板
- **THEN** 标签 B 的输入 SHALL 按自己的消费者链处理

#### Scenario: 命令面板隔离
- **WHEN** 标签 A 打开了 `/config` 页面，用户切换到标签 B
- **THEN** 标签 B SHALL 显示自己的会话与 footer
- **THEN** 用户返回标签 A 时 `/config` 页面 SHALL 保持原状

### Requirement: 并发请求与工具执行
多个标签 SHALL 能同时运行各自的 assistant turn、工具调用与 shell 命令。系统 SHALL NOT 以全局单响应锁、全局单 pending 或全局单 active turn 串行化不同标签的请求。并发能力 SHALL 来自各标签独立运行时的自然隔离，SHALL NOT 需要额外的请求调度器或批处理层。共享服务的并发调用 SHALL 继续按各自既有协议执行，SHALL NOT 因多标签改变单个运行内的工具顺序与取消语义。

#### Scenario: 两个标签同时响应
- **WHEN** 用户分别在标签 A 与标签 B 提交普通消息
- **THEN** 两个标签 SHALL 各自启动自己的 assistant turn
- **THEN** 一个标签的流式输出 SHALL NOT 出现在另一个标签的 transcript 或 footer 中

#### Scenario: 一个标签忙碌不阻塞另一个
- **WHEN** 标签 A 正在执行长时间工具调用
- **THEN** 用户 SHALL 能在标签 B 中提交消息、切换模式与执行本地命令
- **THEN** 系统 SHALL NOT 要求等待标签 A 结束

#### Scenario: 工具对与中断语义保持
- **WHEN** 一个标签内的 assistant turn 被中断
- **THEN** 该标签 SHALL 按既有中断语义补齐工具对并写入中断提示
- **THEN** 其他标签的运行与记录 SHALL 不受影响

### Requirement: 标签级工作目录
每个标签 SHALL 持有独立的工作目录。`/cd` SHALL 只解析、迁移并切换当前标签的工作目录与会话分区；其他标签的工作目录、会话与后台任务 SHALL 保持不变。新建标签 SHALL 继承触发时活动标签的工作目录。单次 agent run SHALL 使用启动时该标签的工作目录快照；工具相对路径、bash 工作目录与沙箱可写根、AGENTS.md 指令链、system prompt、项目 skills、transcript 分区、sidecar、`/diff`、shell mode 与 `@` 文件选择器 SHALL 按该快照解析。系统 SHALL NOT 依赖进程级 `process.chdir` 表达标签工作目录；进程级诊断上下文与更新流程 MAY 继续使用启动目录。

#### Scenario: `/cd` 只影响当前标签
- **WHEN** 标签 A 从 `/src` 执行 `/cd /dst`，标签 B 仍在 `/src`
- **THEN** 标签 A 的后续工具、shell 与 transcript 写入 SHALL 落在 `/dst`
- **THEN** 标签 B 的工作目录与会话 SHALL 继续留在 `/src`

#### Scenario: 跨目录标签各自解析
- **WHEN** 标签 A 在 `/repo-a`、标签 B 在 `/repo-b` 同时运行
- **THEN** 两个运行的 system prompt 目录、AGENTS.md 指令链、skills 与相对路径解析 SHALL 各自使用自己的目录
- **THEN** 两个运行的 usage 事件 SHALL 分别记入对应项目分区

#### Scenario: 单次运行目录固定
- **WHEN** 一个标签的 assistant run 已经启动
- **THEN** 该 run 的全部工具调用 SHALL 使用启动时的工作目录快照
- **THEN** 其他标签的 `/cd` SHALL NOT 改变该 run 的目录

#### Scenario: 新标签继承活动标签目录
- **WHEN** 活动标签位于 `/dst`，用户新建标签
- **THEN** 新标签的工作目录 SHALL 为 `/dst`
- **THEN** 新标签的首次提交 SHALL 在 `/dst` 分区创建 journal

### Requirement: 非活动标签会话视图
每个标签 SHALL 持有独立的会话视图，包括已提交行缓冲、视口偏移、流式与工具运行期进度、shell 运行期进度与选区。非活动标签的 agent 回调 SHALL 更新该标签的会话视图与状态，SHALL NOT 写 stdout、发布指针帧或触发整屏绘制。系统 SHALL 在一个进程中只保留一个终端绘制出口；非活动标签的更新 SHALL NOT 改变当前屏幕。激活标签时系统 SHALL 使用目标标签的会话视图执行一次全量帧绘制，SHALL NOT 回放完整历史，SHALL NOT 丢失草稿、滚动位置或流式稳定前缀。标签失活时系统 SHALL 清除该标签的选区与 hover 状态；切回后 SHALL NOT 恢复旧选区高亮。终端尺寸变化时活动标签 SHALL 立即按新宽度重建；非活动标签 MAY 延迟到下次激活时重建，但激活后的首帧 SHALL 使用新宽度。每个标签的行缓冲 SHALL 继续受既有历史渲染行数上限约束。

#### Scenario: 后台标签继续流式
- **WHEN** 标签 A 在后台继续接收流式输出，用户正在标签 B 中输入
- **THEN** 标签 A 的会话视图 SHALL 继续更新
- **THEN** 标签 B 的屏幕 SHALL NOT 被标签 A 的输出改写

#### Scenario: 切换标签恢复视图
- **WHEN** 用户从标签 B 切回正在运行或已完成的标签 A
- **THEN** 系统 SHALL 用标签 A 的会话视图整帧重绘
- **THEN** 标签 A 的草稿、滚动位置与已显示内容 SHALL 与离开时一致

#### Scenario: 非活动标签不发布指针帧
- **WHEN** 非活动标签产生新记录或流式增量
- **THEN** 系统 SHALL NOT 更新指针命中区域或发布指针帧
- **THEN** 当前帧的鼠标与滚轮语义 SHALL 继续归属活动标签

#### Scenario: 失活清除选区与 hover
- **WHEN** 用户在标签 A 中选中文本并切换到标签 B，随后再切回标签 A
- **THEN** 标签 A 失活时 SHALL 清除选区与 hover 状态
- **THEN** 切回后 SHALL NOT 恢复旧选区高亮或旧 hover 区域

#### Scenario: resize 后的首帧
- **WHEN** 终端宽度变化后用户激活一个尚未重建的非活动标签
- **THEN** 该标签的激活首帧 SHALL 使用新宽度
- **THEN** 系统 SHALL NOT 显示旧宽度的折行内容

### Requirement: 后台事件路由与完成通知
异步回调 SHALL 携带发起时的标签身份与会话身份。回调到达时系统 SHALL 校验标签仍存在且仍对应该运行时；标签已关闭或身份不匹配时 SHALL 丢弃该回调。非活动标签的 assistant turn 完成、失败或被中断时，系统 SHALL 标记该标签未读，并 SHALL 发出一条带标签标题的瞬时通知；通知 SHALL NOT 抢占输入焦点、切换活动标签或写入其他标签的 transcript。等待工具审批或用户提问 SHALL 被视为等待状态而不是完成状态，系统 SHALL 显示标签标记并在该状态首次出现时通知一次。瞬时通知 SHALL 保持单槽，后到者替换当前通知；未读标记 SHALL 保留到用户激活对应标签。

#### Scenario: 非活动标签完成
- **WHEN** 标签 A 在后台完成 assistant turn，用户当前在标签 B
- **THEN** 系统 SHALL 把标签 A 标记为未读
- **THEN** 系统 SHALL 显示一条带标签 A 标题的瞬时完成通知
- **THEN** 系统 SHALL NOT 切换活动标签或改变标签 B 的输入

#### Scenario: 非活动标签失败或中断
- **WHEN** 标签 A 的 assistant turn 失败或被中断，用户当前在标签 B
- **THEN** 系统 SHALL 标记标签 A 未读并发出一条对应等级的通知
- **THEN** 标签 A 的 transcript SHALL 继续保留失败或中断记录

#### Scenario: 等待审批只通知一次
- **WHEN** 标签 A 首次进入等待工具审批状态且用户当前在标签 B
- **THEN** 系统 SHALL 显示标签 A 的等待标记
- **THEN** 系统 SHALL 发出一条等待确认通知
- **THEN** 同一等待状态持续期间 SHALL NOT 重复弹出通知

#### Scenario: 迟到回调被丢弃
- **WHEN** 标签已经关闭后，其旧 assistant 回调到达
- **THEN** 系统 SHALL 丢弃该回调
- **THEN** 系统 SHALL NOT 更新任何标签的状态、视图或通知

### Requirement: 审批与提问的标签归属
工具审批与用户提问 SHALL 归属发起它们的标签。用户 SHALL 能通过标签栏随时切换到其他标签；切换 SHALL NOT 取消、拒绝或迁移挂起的审批或提问。返回原标签时，挂起的面板 SHALL 继续显示并接受输入。关闭标签时，该标签挂起的审批与提问 SHALL 被取消并返回取消结果，SHALL NOT 泄漏到其他标签。

#### Scenario: 切走后返回
- **WHEN** 标签 A 有挂起的工具审批，用户切换到标签 B 后再切回标签 A
- **THEN** 标签 A 的审批面板 SHALL 重新显示
- **THEN** 审批请求与候选项 SHALL 保持挂起时的状态

#### Scenario: 关闭标签取消挂起提示
- **WHEN** 用户确认关闭一个有待处理提问的标签
- **THEN** 该提问 SHALL 返回取消结果
- **THEN** 其他标签 SHALL NOT 显示该提问

#### Scenario: 后台提示不进入活动标签 footer
- **WHEN** 标签 A 有挂起审批，标签 B 是活动标签
- **THEN** 标签 B 的 footer SHALL 只显示标签 B 自己的 surface
- **THEN** 标签 A 的审批 SHALL NOT 抢占标签 B 的输入

### Requirement: 后台任务与用量的归属
后台任务管理器 SHALL 继续在进程级共享，并继续按 session 身份分区。任务完成、停止或失败时，系统 SHALL 按任务 session 找到持有它的标签：若该标签是活动标签，SHALL 按既有完成通知语义显示；若该标签是非活动标签，SHALL 标记该标签未读并发一条带标签标题的通知；若该 session 未被任何标签持有，系统 SHALL NOT 投递或显示完成通知。任务运行期错误 SHALL 作为可追溯记录写入持有该 session 的标签；session 未被持有时不写入任何标签。usage 账本 SHALL 继续按运行目录与 session 记录，SHALL NOT 因多标签改变单次运行的用量归因。

#### Scenario: 非活动标签的后台任务完成
- **WHEN** 标签 A 的后台任务完成，用户当前在标签 B
- **THEN** 系统 SHALL 把完成通知投递给标签 A 并标记未读
- **THEN** 系统 SHALL NOT 把通知写入标签 B 的 transcript

#### Scenario: 会话已不在任何标签中
- **WHEN** 一个后台任务所属的 session 已不再由任何标签持有
- **THEN** 系统 SHALL NOT 显示完成通知
- **THEN** 任务状态文件与 `/tasks` 历史引用 SHALL 保持可读

#### Scenario: 运行期错误归属
- **WHEN** 后台任务在标签 A 中发生状态写入失败
- **THEN** 系统 SHALL 把该错误作为可追溯记录写入标签 A
- **THEN** 标签 B SHALL NOT 收到该记录或通知

### Requirement: 标签关闭与进程退出收尾
关闭标签 SHALL 是一个事务：中断该标签的 assistant turn 与 shell，取消挂起的审批与提问，停止该 session 的后台任务，清理该标签的 pending 与临时状态，移除运行时与会话视图，保留已落盘记录。关闭后到达的该标签回调 SHALL 被丢弃。进程退出 SHALL 中断所有标签、停止所有后台任务、关闭 BTW 与 subagent 视图、清空所有 pending、取消配置监听、关闭 MCP 并恢复终端；终端清理、MCP 关闭与配置取消 SHALL 各执行一次。重复退出或更新前收尾 SHALL 复用同一在途清理 Promise。

#### Scenario: 关闭标签的收尾
- **WHEN** 用户确认关闭一个正在运行的标签
- **THEN** 系统 SHALL 在移除标签前中断其 turn、shell、审批、提问与后台任务
- **THEN** 已落盘记录 SHALL 保留，后续迟到回调 SHALL 不得重新创建该标签状态

#### Scenario: 退出中断所有标签
- **WHEN** 用户按 `Ctrl+C` 或 `Ctrl+D` 退出应用
- **THEN** 系统 SHALL 中断所有标签的 assistant turn 与 shell
- **THEN** 系统 SHALL 停止所有 session 的后台任务并恢复终端一次

#### Scenario: 重复退出幂等
- **WHEN** 多个退出入口或更新流程同时触发收尾
- **THEN** 系统 SHALL 复用同一在途清理 Promise
- **THEN** 系统 SHALL NOT 重复关闭 MCP、配置监听或终端

### Requirement: 全局配置与自动更新
用户配置、主题与全局模型默认值 SHALL 为进程级共享。配置变化时系统 SHALL 把新的配置快照广播到所有标签的运行时，并刷新各自的模型缓存、渲染偏好与失效的 context usage；SHALL NOT 只刷新活动标签。自动更新提示 SHALL 仅在所有标签都空闲时呈现，包括没有任何标签正在运行 assistant turn、shell、pending 消息、引用准备、审批、提问、文件选择、命令面板、subagent 视图、BTW 会话或模型调节。任一标签忙碌时，更新提示 SHALL 保持待命并在后续重试。

#### Scenario: 配置变化刷新所有标签
- **WHEN** 用户通过 `/config` 修改模型或状态栏设置并保存
- **THEN** 所有标签 SHALL 读取到新的配置快照
- **THEN** 受影响的标签 SHALL 刷新自己的模型与渲染状态

#### Scenario: 其他标签忙碌时延迟更新提示
- **WHEN** 标签 A 空闲、标签 B 正在运行 assistant turn，且发现新版本
- **THEN** 系统 SHALL NOT 呈现更新提示
- **THEN** 标签 B 结束且所有标签空闲后，系统 SHALL 再尝试呈现

#### Scenario: 所有标签空闲时呈现
- **WHEN** 所有标签均无进行中的请求、shell、提示、命令面板或草稿
- **THEN** 系统 SHALL 允许呈现更新提示
- **THEN** 更新提示 SHALL 继续按最低输入优先级参与路由

