## MODIFIED Requirements

### Requirement: 会话离开与应用退出清理任务

系统 SHALL 在清空当前会话、成功切换到其他会话、成功 fork、成功迁移会话工作目录或关闭标签后离开源会话时，清理离开会话的运行任务。正常应用退出 SHALL 清理全部标签的运行任务并关闭文件。清理 SHALL 尽力终止命令进程组，先优雅终止再强制终止，等待 SHALL 有界。系统 SHALL NOT 宣称保证 SIGKILL、断电或逃离进程组后的全部后代进程清理。关闭一个标签 SHALL NOT 停止其他标签会话的后台任务。

#### Scenario: 清空或切换会话
- **WHEN** `/clear`、`/resume`、`/fork`、`/cd` 或关闭标签成功改变当前会话身份
- **THEN** 离开会话的任务 SHALL 被停止收尾，新会话 SHALL 不继承进程控制
- **AND** 旧任务迟到回调 SHALL NOT 修改新会话 transcript、footer 或通知
- **AND** 已完成任务文件 SHALL 保留为历史引用

#### Scenario: 会话切换取消或失败
- **WHEN** 用户取消切换，或新会话加载/创建失败，或 `/cd` 的会话迁移未能提交而仍留在原会话
- **THEN** 原会话后台任务 SHALL 继续运行
- **AND** 系统 SHALL NOT 仅因尝试切换而停止任务

#### Scenario: 空会话迁移目录
- **WHEN** `/cd` 在尚无持久化 journal 的会话中成功改变工作目录
- **THEN** 系统 SHALL 仍按离开源会话处理受管任务
- **AND** 已启动任务的既有文件引用 SHALL 保持可读

#### Scenario: 关闭标签只停止该会话
- **WHEN** 用户确认关闭标签 A，标签 B 仍在运行自己的后台任务
- **THEN** 系统 SHALL 停止标签 A 会话的后台任务
- **THEN** 标签 B 的会话与后台任务 SHALL 继续运行

#### Scenario: 正常退出
- **WHEN** 用户正常退出应用，包括 Ctrl+C 或 Ctrl+D 的既有退出路径
- **THEN** 系统 SHALL 等待共享的异步清理流程，有界地停止全部标签的后台任务、关闭日志并执行终端清理，再结束应用进程
- **AND** 未完成任务 SHALL NOT 被报告为自然成功退出

#### Scenario: 重复退出与自动更新交还终端
- **WHEN** 多个退出入口重复触发，或自动更新即将交还终端并启动更新子进程
- **THEN** 系统 SHALL 复用同一在途 shutdown Promise，不重复关闭资源
- **AND** /exit、输入退出和更新路径 SHALL 等待同一清理完成，不提前 process.exit 或启动更新子进程
- **AND** 后台任务集合的异步清理总期限 SHALL 不超过 2 秒，超期 SHALL 按未知结果处理并在 finally 恢复终端

#### Scenario: 恢复历史引用
- **WHEN** 恢复会话中含其他应用实例创建的任务路径，且当前实例没有对应运行句柄
- **THEN** 系统 SHALL 将其作为历史文件引用，UI SHALL 明确显示未托管、执行结果未知或已知历史终态
- **AND** 系统 SHALL NOT 根据旧 running 快照显示当前活动任务、重新启动命令或按历史 PID 接管/杀死进程
- **AND** 系统 SHALL NOT 因缺少本地句柄而改写可能仍属于另一运行实例的状态文件

### Requirement: 本地任务界面与完成通知

系统 SHALL 提供 `/tasks`，通过 CommandHost 领域端口列出当前标签会话的后台任务、查看有界日志尾部并停止任务。列表 SHALL 合并当前标签会话的管理器条目与该 session transcript 中 tool_result.details 的合法后台任务引用；按 session_id 过滤，按 (session_id, owner_instance_id, task_id) 去重，持有句柄的管理器条目优先。只有文件引用的条目 SHALL 作为只读历史展示，不允许停止。列表和详情 SHALL 在进入时取快照，并支持 r 手动刷新；SHALL NOT 接入 activity tick 或启动自动轮询。在 fullscreen 后端，`/tasks` SHALL 以整屏页面呈现同一份 surface：标签栏可见时 SHALL 占满标签栏以下的全部行数；列表层 SHALL 在宽终端分栏给出任务列表与焦点任务摘要、窄终端让列表铺满宽度，详情层 SHALL 以「摘要 + 日志窗口」呈现并在窗口不足时保留日志尾部，停止确认层 SHALL 复用详情主体；呈现方式 SHALL NOT 改变 surface 字段、选中项解析、快照语义或按键语义，SHALL NOT 新增滚动、鼠标或左右选择语义，inline 后端的可见输出 SHALL 保持不变。该命令 SHALL 沿用普通 slash command 的响应期排队规则，不新增模型工具或独立输入循环。任务完成 SHALL 最多产生一次完成通知，SHALL NOT 自动启动模型推理或向原调用追加第二个 tool result。通知 SHALL 在任务终态发布时立即提交给通知投递通道；提供瞬时通知投影的后端 SHALL 使用瞬时通知且 SHALL NOT 因响应占用而排队，SHALL NOT 为完成通知追加 transcript 记录；无浮层后端 SHALL 按 `notice-delivery` 的回退规则追加一条记录，并沿用该记录的排队语义。通知主行 SHALL 包含有界单行命令摘要与终态语义，说明 SHALL 在可用空间内包含退出码或停止原因及 `/tasks` 指引；通知 SHALL NOT 展示内部 task ID。fullscreen 多标签下，任务完成或运行期错误 SHALL 投递给持有该任务 session 的标签：活动标签 SHALL 按既有通知语义显示；非活动标签 SHALL 被标记未读并收到带标签标题的瞬时通知；session 已不由任何标签持有时系统 SHALL NOT 投递或显示完成通知。后台任务运行期错误 SHALL 继续使用可追溯记录，不属于完成通知。第一版 SHALL NOT 在底栏展示后台任务数量。

#### Scenario: 查看和停止任务
- **WHEN** 用户打开 `/tasks` 并选择运行任务
- **THEN** 界面 SHALL 展示命令摘要、运行状态、耗时和日志入口，不单独展示内部任务 ID
- **AND** 用户 SHALL 能查看有界日志尾部、按 r 手动刷新、确认停止或用 Esc 取消
- **AND** 停止操作 SHALL 按任务身份查找当前实例句柄，而不是执行模型提供的任意 PID

#### Scenario: fullscreen 整屏页面呈现
- **WHEN** fullscreen 后端打开 `/tasks` 且标签栏可见
- **THEN** 页面 SHALL 占满标签栏以下的全部行数，并给出标题、副标题、栏头与键位提示
- **THEN** 列表层 SHALL 在宽终端分栏给出任务列表与焦点任务摘要，窄终端让列表铺满宽度
- **THEN** 详情层 SHALL 以「摘要 + 日志窗口」呈现，日志窗口不足时保留尾部并标注可见区间
- **THEN** 停止确认层 SHALL 复用详情主体并追加警示行，SHALL NOT 引入按钮条或左右选择
- **THEN** 页面 SHALL NOT 新增按键语义、SHALL NOT 改写 surface 数据

#### Scenario: 列表与详情结构
- **WHEN** 用户打开 `/tasks`
- **THEN** 列表 SHALL 每行展示一条任务，包含状态标记、压成单行并按宽度截断的命令摘要和快照耗时，不展示内部任务 ID
- **AND** 运行中与历史未托管条目 SHALL 使用不同标记，未托管条目 SHALL NOT 显示为运行中
- **AND** 无任务时 SHALL 显示中文空态，不展示伪造条目或空表格
- **WHEN** 用户从列表选中一条任务进入详情
- **THEN** 详情 SHALL 展示命令、状态、耗时、日志路径和有界日志尾部，不另列内部任务 ID
- **AND** 终态任务 SHALL 展示退出码或停止原因，SHALL NOT 提供可重复停止的活动操作
- **AND** Esc SHALL 从详情返回列表，列表内 Esc SHALL 关闭 surface

#### Scenario: 无任务或任务已结束
- **WHEN** 当前标签会话无任务，或用户选择已经结束的任务
- **THEN** 界面 SHALL 显示空态或真实历史终态
- **AND** 已结束任务 SHALL 能查看保留日志，不显示可重复停止的活动状态

#### Scenario: 恢复会话时管理器为空
- **WHEN** 当前标签 session 的工具结果包含合法任务引用，但当前实例没有对应进程句柄
- **THEN** /tasks SHALL 从 transcript 引用展示历史条目，允许读取文件但不允许停止
- **AND** 旧 running 文件 SHALL 仅展示为未托管快照，不计入当前活动数量
- **AND** 文件缺失、格式损坏或身份不匹配 SHALL 显示不可读取，不接管进程

#### Scenario: 引用去重及完整历史来源
- **WHEN** 当前实例条目和 transcript 引用具有同一任务身份，或 session 已发生 compaction
- **THEN** /tasks SHALL 只显示一条对应任务，以当前实例句柄状态为准
- **AND** 引用来源 SHALL 覆盖 session journal 的有效记录，不仅是模型活跃上下文
- **AND** 其他拥有者 session_id 的引用，包括 fork 继承的源引用，SHALL NOT 进入当前 session 的列表

#### Scenario: 手动刷新快照
- **WHEN** 用户进入任务日志后又产生新输出，但尚未按 r
- **THEN** 日志视图 SHALL 保持已读取快照，不启动每秒刷新
- **WHEN** 用户按 r 或完成停止操作
- **THEN** 当前视图 SHALL 重新读取有界日志与状态快照

#### Scenario: 响应期间提交命令
- **WHEN** assistant 正在响应时用户提交 `/tasks`
- **THEN** 命令 SHALL 遵循现有普通命令排队行为
- **AND** 系统 SHALL NOT 抢占审批、用户问题或其他活跃 surface

#### Scenario: 空闲时后台任务完成
- **WHEN** 后台任务结束且所属标签已经空闲
- **THEN** UI SHALL 显示一次瞬时完成通知
- **AND** 系统 SHALL NOT 自动调用 provider、伪造 user message 或自动读取全部日志

#### Scenario: 输入或 surface 期间完成
- **WHEN** 用户正在编辑输入、审批或查看其他 surface 时任务结束
- **THEN** 完成通知 SHALL 不抢占输入焦点或替换 surface
- **AND** 瞬时通知 SHALL 在输入被接管时隐藏并冻结驻留计时，接管结束后继续显示剩余时长
- **AND** 原启动调用 SHALL 仍只有一条匹配的 tool result，日志与终态继续由文件查询

#### Scenario: assistant 回复期间任务完成
- **WHEN** 后台任务在 assistant 回复或工具执行期间结束
- **THEN** 完成通知 SHALL 立即提交给瞬时通知通道，SHALL NOT 追加 transcript 记录或在流式正文中途插入
- **AND** 通知 SHALL NOT 落在 tool_call 与其配对 tool_result 之间，也不得因此改动已提交记录
- **AND** 如存在接管输入的消费者，通知 SHALL 隐藏并冻结驻留计时，而不是排队等待安全边界
- **AND** 通知 SHALL 按标签与会话身份归属，标签切换会话后旧通知 SHALL NOT 在新会话显示

#### Scenario: 非活动标签的任务完成
- **WHEN** 标签 A 的后台任务完成，用户当前在标签 B
- **THEN** 系统 SHALL 把完成通知投递给标签 A，并标记标签 A 未读
- **THEN** 系统 SHALL NOT 把完成通知写入标签 B 的 transcript

#### Scenario: 会话已不在任何标签中
- **WHEN** 一个后台任务所属的 session 已不再由任何标签持有
- **THEN** 系统 SHALL NOT 显示完成通知
- **AND** 任务状态文件与 `/tasks` 历史引用 SHALL 保持可读

#### Scenario: 运行期错误归属
- **WHEN** 后台任务在标签 A 中发生状态写入失败或运行期错误
- **THEN** 系统 SHALL 把该错误作为可追溯记录写入标签 A
- **THEN** 标签 B SHALL NOT 收到该记录或通知

#### Scenario: 完成通知等级
- **WHEN** 后台任务分别以 exit 0、非零退出、用户停止、`stopped` 且原因非用户停止、或 `failed` 进入终态
- **THEN** 通知等级 SHALL 分别为 success、warning、info、warning、error
- **AND** 说明 SHALL 保留对应退出码或停止原因

#### Scenario: inline 后端回退
- **WHEN** 输出后端没有瞬时通知投影能力且后台任务完成
- **THEN** 系统 SHALL 按既有回退规则追加一条本地记录，SHALL NOT 静默丢弃通知
- **AND** 系统 SHALL NOT 向 inline 终端写入浮层控制序列
