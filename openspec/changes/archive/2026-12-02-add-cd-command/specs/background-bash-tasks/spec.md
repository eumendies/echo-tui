## MODIFIED Requirements

### Requirement: 会话离开与应用退出清理任务

系统 SHALL 在清空当前会话、成功切换到其他会话、成功 fork 或成功迁移会话工作目录后离开源会话时，清理离开会话的运行任务。正常应用退出 SHALL 清理全部运行任务并关闭文件。清理 SHALL 尽力终止命令进程组，先优雅终止再强制终止，等待 SHALL 有界。系统 SHALL NOT 宣称保证 SIGKILL、断电或逃离进程组后的全部后代进程清理。

#### Scenario: 清空或切换会话
- **WHEN** `/clear`、`/resume`、`/fork` 或 `/cd` 成功改变当前会话身份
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

#### Scenario: 正常退出
- **WHEN** 用户正常退出应用，包括 Ctrl+C 或 Ctrl+D 的既有退出路径
- **THEN** 系统 SHALL 等待共享的异步清理流程，有界地停止后台任务、关闭日志并执行终端清理，再结束应用进程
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
