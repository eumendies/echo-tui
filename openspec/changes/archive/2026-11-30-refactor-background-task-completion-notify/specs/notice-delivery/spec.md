## MODIFIED Requirements

### Requirement: 通知分类
系统 SHALL 按「信息是否需要被后续查阅」选择通道，而不是按错误等级选择。对刚发生的一次界面动作的即时确认或即时失败 SHALL 使用瞬时通知，包括 `/copy` 复制成功、会话窗口选区复制成功与失败、后台任务完成、模型与推理强度切换失败、provider 自动重试。会话过程事实 SHALL 使用可追溯记录，包括 assistant 中断提示、上下文压缩提示、后台任务运行期错误、会话工具授权持久化失败、skill 覆盖模型说明、工作流边界说明，以及 shell 与工具失败。瞬时通知 SHALL NOT 进入 transcript、journal、usage 账本或 provider 请求。

#### Scenario: 复制成功不落盘
- **WHEN** `/copy` 或会话窗口选区复制成功
- **THEN** 系统 SHALL 以瞬时通知给出成功反馈
- **THEN** 系统 SHALL NOT 追加任何 transcript 记录

#### Scenario: 后台任务完成不落盘
- **WHEN** 后台任务进入终态且其所属会话仍是当前会话
- **THEN** 系统 SHALL 以瞬时通知呈现完成、结束、停止或失败结果
- **THEN** 系统 SHALL NOT 追加完成通知的 transcript 记录或 journal 条目
- **THEN** 任务终态 SHALL 继续由 `/tasks` 与任务状态文件提供

#### Scenario: 会话过程事实仍可追溯
- **WHEN** 后台任务运行期错误、会话工具授权持久化失败或 assistant turn 被中断
- **THEN** 系统 SHALL 以可追溯记录呈现该事实
- **THEN** 该事实 SHALL 在会话恢复后仍可见

#### Scenario: 命令切换模式不产生通知
- **WHEN** 用户通过 `/mode`、Tab 循环或状态栏菜单改变交互模式或会话模型
- **THEN** 系统 SHALL NOT 产生瞬时通知
- **THEN** 只有该动作失败时 SHALL 以瞬时通知报告原因
