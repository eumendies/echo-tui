## MODIFIED Requirements

### Requirement: 双通道通知投递
系统 SHALL 通过唯一通知投递模块提供两个显式入口：可追溯记录与瞬时通知。可追溯记录 SHALL 在响应占用期间（assistant turn、shell 执行、手动压缩）只入队，响应占用结束后按入队顺序一次批量提交；瞬时通知 SHALL 立即投影，SHALL NOT 因响应占用而延迟或排队。可追溯记录 SHALL 在入队时捕获当前会话身份，排空时丢弃不属于当前会话的条目；瞬时通知 SHALL NOT 持有待发状态，其跨会话风险由调用点的会话校验与回退记录路径的入队校验承担。瞬时通知 SHALL 单槽：新的瞬时通知替换当前通知并重置其驻留时长。fullscreen 多标签下，每个标签 SHALL 拥有独立的可追溯记录队列与响应占用判定；队列条目 SHALL 同时捕获标签身份与会话身份，排空时只提交仍由该标签持有且会话未变化的条目。来自非活动标签的瞬时通知 SHALL 携带标签标题并在活动标签的通知位显示，SHALL NOT 写入任何 transcript、切换活动标签或抢占输入。

#### Scenario: 响应占用期间的可追溯记录
- **WHEN** assistant turn、shell 执行或手动压缩占用响应锁，且产生一条可追溯本地记录
- **THEN** 系统 SHALL 只把它入队，SHALL NOT 在 turn 中途写入 transcript
- **THEN** 响应占用结束后系统 SHALL 按入队顺序一次批量提交它们

#### Scenario: 响应占用期间的瞬时通知
- **WHEN** 响应锁被占用期间产生一条瞬时通知
- **THEN** 系统 SHALL 立即投影该通知
- **THEN** 系统 SHALL NOT 把它写入 transcript、会话 journal 或 provider 请求

#### Scenario: 会话切换后丢弃旧通知
- **WHEN** 一条通知在标签 A 的会话产生，而该标签已切换到另一个会话
- **THEN** 系统 SHALL NOT 在切换后的会话呈现该通知
- **THEN** 系统 SHALL NOT 在切换后的会话 transcript 写入对应记录

#### Scenario: 新通知替换旧通知
- **WHEN** 当前已有一条瞬时通知且又产生一条新的瞬时通知
- **THEN** 系统 SHALL 只显示新的瞬时通知
- **THEN** 新通知的驻留时长 SHALL 从头开始计算

#### Scenario: 非活动标签的瞬时通知
- **WHEN** 标签 A 在后台产生一条瞬时通知，标签 B 是活动标签
- **THEN** 系统 SHALL 在标签 B 的通知位显示该通知，并标明来源标签标题
- **THEN** 系统 SHALL NOT 切换活动标签、改变标签 B 的草稿或把通知写入标签 B 的 transcript

#### Scenario: 非活动标签的可追溯通知
- **WHEN** 标签 A 在后台产生一条可追溯通知
- **THEN** 该通知 SHALL 写入标签 A 的 transcript
- **THEN** 标签 B 的 transcript SHALL NOT 出现该记录

### Requirement: 通知分类
系统 SHALL 按「信息是否需要被后续查阅」选择通道，而不是按错误等级选择。对刚发生的一次界面动作的即时确认或即时失败 SHALL 使用瞬时通知，包括 `/copy` 复制成功、会话窗口选区复制成功与失败、后台任务完成、模型与推理强度切换失败、provider 自动重试。会话过程事实 SHALL 使用可追溯记录，包括 assistant 中断提示、上下文压缩提示、后台任务运行期错误、会话工具授权持久化失败、skill 覆盖模型说明、工作流边界说明，以及 shell 与工具失败。瞬时通知 SHALL NOT 进入 transcript、journal、usage 账本或 provider 请求。

fullscreen 多标签下，后台任务完成通知 SHALL 投递给持有该任务 session 的标签；若该标签不是活动标签，通知 SHALL 标明标签标题，且不得写入活动标签的 transcript。若该 session 已不由任何标签持有，系统 SHALL NOT 投递完成通知；任务终态仍由任务文件与 `/tasks` 历史引用提供。

#### Scenario: 复制成功不落盘
- **WHEN** `/copy` 或会话窗口选区复制成功
- **THEN** 系统 SHALL 以瞬时通知给出成功反馈
- **THEN** 系统 SHALL NOT 追加任何 transcript 记录

#### Scenario: 后台任务完成不落盘
- **WHEN** 后台任务进入终态且其所属会话仍由某个标签持有
- **THEN** 系统 SHALL 向该标签以瞬时通知呈现完成、结束、停止或失败结果
- **THEN** 系统 SHALL NOT 追加完成通知的 transcript 记录或 journal 条目
- **THEN** 任务终态 SHALL 继续由 `/tasks` 与任务状态文件提供

#### Scenario: 会话不再由任何标签持有
- **WHEN** 后台任务进入终态，但其 session 已不再由任何标签持有
- **THEN** 系统 SHALL NOT 投递或显示完成通知
- **THEN** 系统 SHALL NOT 把通知写入任何标签的 transcript

#### Scenario: 会话过程事实仍可追溯
- **WHEN** 后台任务运行期错误、会话工具授权持久化失败或 assistant turn 被中断
- **THEN** 系统 SHALL 在所属标签以可追溯记录呈现该事实
- **THEN** 该事实 SHALL 在会话恢复后仍可见

#### Scenario: 命令切换模式不产生通知
- **WHEN** 用户通过 `/mode`、Tab 循环或状态栏菜单改变交互模式或会话模型
- **THEN** 系统 SHALL NOT 产生瞬时通知
- **THEN** 只有该动作失败时 SHALL 以瞬时通知报告原因
