# notice-delivery Specification

## Purpose
TBD - created by archiving change add-fullscreen-notice-popover. Update Purpose after archive.
## Requirements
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

### Requirement: 无浮层后端的降级
当输出后端不提供瞬时通知投影能力时，系统 SHALL 把瞬时通知回退为同等语义的可追溯记录以保留可见反馈，SHALL NOT 静默丢弃。回退 SHALL 保留说明文本（拼接为单条记录），成功与信息类 SHALL 记为 `local_notice`、警告与错误类 SHALL 记为 `error`，SHALL NOT 把故障降级成普通提示。

#### Scenario: inline 后端收到瞬时通知
- **WHEN** 输出后端为 inline 且产生一条瞬时通知
- **THEN** 系统 SHALL 按可追溯记录追加该通知
- **THEN** 系统 SHALL NOT 向终端写入浮层控制序列

#### Scenario: 回退保留原因与错误语义
- **WHEN** 一条带说明文本的警告类瞬时通知在没有浮层出口的后端产生
- **THEN** 系统 SHALL 把主行与说明拼接为一条记录
- **THEN** 该记录 SHALL 使用 `error` role

### Requirement: 瞬时通知的驻留与到期
瞬时通知 SHALL 按等级使用固定驻留时长，成功与信息类 SHALL 短于警告与错误类；现有等级时长 SHALL 保持不变。到期 SHALL 由既有 activity tick 驱动，系统 SHALL NOT 为此新建独立定时器或独立重绘路径。

fullscreen 下，系统 SHALL 仅在当前通知实际呈现在当前活动标签的成功绘制帧上时推进该通知的驻留计时。存在接管输入的消费者（模态提示、命令会话、文件选择器、只读子 Agent 视图、会话浮层、模型调节面板、本地提示 surface、斜杠补全等）时，系统 SHALL 暂停投影该通知并暂停计时；标签列表或关闭确认优先显示、标签不活动、可用空间不足以绘制卡片或尚未绘出当前通知时，系统 SHALL 同样暂停计时。屏幕恢复呈现后 SHALL 继续计入剩余时长，SHALL NOT 因暂停重新设置完整时长。新通知仍 SHALL 替换当前通知并重置自身驻留时长，旧通知的已绘制结果 SHALL NOT 使尚未显示的新通知提前消耗时间。到期后系统 SHALL 触发一次重绘以清除通知。

#### Scenario: 到期自动消失
- **WHEN** 瞬时通知的驻留时长耗尽
- **THEN** 系统 SHALL 清除该通知并触发一次重绘
- **THEN** 系统 SHALL NOT 留下任何 transcript 记录或待发队列条目

#### Scenario: 被接管时冻结
- **WHEN** 瞬时通知存在期间打开工具审批、用户问题、文件选择器、命令会话、只读子 Agent 视图或会话浮层
- **THEN** 系统 SHALL 隐藏该通知且暂停其驻留计时
- **THEN** 消费者结束后系统 SHALL 按剩余时长继续显示该通知

#### Scenario: 等级决定驻留时长
- **WHEN** 同一时刻分别产生成功类与错误类瞬时通知
- **THEN** 错误类通知的驻留时长 SHALL 长于成功类通知

#### Scenario: 标签浮层遮挡后恢复剩余时长
- **WHEN** 一条仍有剩余时长的通知被标签列表或关闭确认遮住一段时间后重新显示
- **THEN** 被遮住期间 SHALL NOT 扣减通知的剩余时长
- **THEN** 系统 SHALL 从遮挡前的剩余时长继续计时，而不是重新计满或直接过期

#### Scenario: 非活动标签与无绘制空间时冻结
- **WHEN** 存在通知的标签变成非活动标签，或活动标签的终端空间不足以实际画出通知
- **THEN** 该通知的驻留时间 SHALL 保持不变
- **THEN** 回到该标签且空间恢复后，未被替换的通知 SHALL 按剩余时长继续显示

#### Scenario: 新通知未画出前不消耗计时
- **WHEN** 旧通知曾经显示，随后新通知替换它，而新通知尚未实际绘制
- **THEN** 系统 SHALL 为新通知重置完整驻留时长
- **THEN** 旧通知的呈现结果 SHALL NOT 被当作新通知已经可见

#### Scenario: 同一标签切换会话后旧通知不复现
- **WHEN** 通知属于标签 A 的旧会话，且标签 A 通过命令或会话选择器成功切换到另一个会话或新建空白会话
- **THEN** 旧通知与旧通知的呈现结果 SHALL NOT 出现在新会话或推进新会话的通知计时
- **THEN** 其他标签的通知状态 SHALL NOT 因此被清除

#### Scenario: 空白会话首次落盘不是切换
- **WHEN** 尚未落盘的当前会话产生通知，之后该会话首次落盘并取得 session id
- **THEN** 系统 SHALL NOT 仅因该 id 从空变为有值而把当前会话视为另一个会话
- **THEN** 通知 SHALL 按当前显示与剩余时间规则继续处理

#### Scenario: 无差分的成功帧仍算呈现
- **WHEN** 活动标签的当前通知已纳入正常完成的绘制帧，且画面无变化而无需输出差分字节
- **THEN** 该帧 SHALL 仍可作为当前通知已呈现的依据
- **THEN** 系统 SHALL NOT 要求终端额外确认显示才推进既有 tick

#### Scenario: 普通 composer 输入不等于输入接管
- **WHEN** 当前通知实际显示且用户在 composer 中输入普通文本，但没有 slash suggestion 或其它输入消费者接管
- **THEN** 系统 SHALL 继续按有效呈现帧推进通知剩余时间
- **THEN** 系统 SHALL NOT 把自动更新所用的 1 秒输入空闲门控套用于通知

#### Scenario: 加载失败或切换到已有标签不误清通知
- **WHEN** 目标会话加载失败，或目标会话已由其他标签持有而操作只切换活动标签
- **THEN** 系统 SHALL NOT 把失败加载或标签激活误判为当前标签逻辑会话切换
- **THEN** 各标签原有通知 SHALL 分别保留，并遵守实际可见计时规则

