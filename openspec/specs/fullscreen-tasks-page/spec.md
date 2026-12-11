# fullscreen-tasks-page Specification

## Purpose
TBD - created by archiving change add-fullscreen-tasks-page. Update Purpose after archive.
## Requirements
### Requirement: `tasks` surface 以整屏页面呈现
fullscreen 后端 SHALL 将 `tasks` command surface 以整屏页面呈现：页面行 SHALL 占满终端全部行数，SHALL NOT 在同屏保留会话窗口、composer、status line 或 footer 首行槽位。呈现方式 SHALL 由渲染后端按 surface kind 选择；surface 数据 SHALL NOT 为页面新增字段，command handler SHALL NOT 感知渲染后端或终端尺寸，SHALL NOT 因后端不同改变快照、选中项、刷新或停止语义。inline 后端 SHALL 继续渲染既有 `/tasks` 卡片，其可见输出 SHALL 与迁移前逐字节一致。

#### Scenario: fullscreen 打开任务面板
- **WHEN** fullscreen 后端渲染 `tasks` surface
- **THEN** 屏幕 SHALL 只显示任务页面
- **THEN** 页面 SHALL NOT 显示会话窗口、composer、status line 与「回到底部」控件
- **THEN** 帧长 SHALL 恰好等于终端行数

#### Scenario: 页面不改变领域状态
- **WHEN** 页面渲染任意 `tasks` surface
- **THEN** 渲染 SHALL NOT 修改 surface 快照，SHALL NOT 读取任务管理器或探测进程
- **THEN** 当前层级、选中任务与日志快照 SHALL 仍由 command session 持有

#### Scenario: inline 输出不变
- **WHEN** inline 后端渲染 `tasks` surface
- **THEN** 可见输出 SHALL 与迁移前的 `/tasks` 卡片一致
- **THEN** 卡片 SHALL 继续使用自身的 8 行列表窗口与 110 列宽度上限

### Requirement: 页面外壳、标题与副标题
页面 SHALL 在固定行号上依次给出标题、上分隔线、副标题、空行、栏头、主体、下分隔线、状态行与末行键位提示；页面首行 SHALL 是标题，SHALL NOT 渲染页眉。标题右端 SHALL 给出本帧任务总数，SHALL NOT 复用 `surface.title`（该字符串已含计数，页面重复给出会让同一数字出现两次）。副标题左侧 SHALL 说明快照与手动刷新语义，右侧 SHALL 在有运行中任务时给出运行中数量。任一渲染行 SHALL NOT 超出安全渲染宽度；主体高度 SHALL 由终端行数减去页面固定外壳行数得到，列表层比详情层多让出栏头与栏头下的空行两行。

#### Scenario: 列表层副标题
- **WHEN** 页面在列表层渲染
- **THEN** 副标题 SHALL 说明「快照 · r 手动刷新」
- **AND** 右侧 SHALL 在有运行中任务时给出 `运行中 N`
- **THEN** 标题右侧 SHALL 给出任务总数且不重复任务 ID

#### Scenario: 主体高度同源
- **WHEN** 页面在任意层级渲染
- **THEN** 主体首行至下分隔线之间的可用行数 SHALL 等于 `pageSurfaceBodyHeight()` 的返回值
- **THEN** 详情层 SHALL 归还列表层的栏头两行

### Requirement: 宽屏列表与焦点摘要分栏
正文宽度足够时，列表层 SHALL 左右分栏：左栏 SHALL 是可聚焦任务列表，右栏 SHALL 是焦点任务摘要。左栏每行 SHALL 依次给出状态、压成单行的命令摘要与快照耗时；状态 SHALL 本地化，`unreadable` 条目 SHALL NOT 显示为运行中。右栏 SHALL 依次给出焦点任务完整命令的折行投影、状态与耗时（终态追加退出码或停止原因）、日志预览；焦点任务缺少日志时 SHALL 给出说明而不是空白。当前焦点行 SHALL 用共享焦点语言（焦点竖条与选中底色）标识，且竖条 SHALL NOT 推动正文列。分栏断点 SHALL 与共享主从双栏推导一致，不新增页面自有的宽度常量。

#### Scenario: 宽屏列表分栏
- **WHEN** 正文宽度达到共享主从双栏断点
- **THEN** 左栏 SHALL 显示任务列表与可聚焦焦点
- **AND** 右栏 SHALL 显示焦点任务的命令、状态耗时与日志预览
- **THEN** 左栏与右栏并排 SHALL NOT 超出正文宽度

#### Scenario: 焦点随快照移动
- **WHEN** 用户按 ↑↓ 选中另一条任务
- **THEN** 右栏 SHALL 立即切换到该任务的摘要
- **AND** 选中项 SHALL 按任务领域身份解析，SHALL NOT 按列表位置复用

### Requirement: 窄屏单栏与列表可见区间
正文宽度不足分栏断点时，列表层 SHALL 让列表铺满正文宽度，SHALL NOT 在列表下方堆叠摘要预览。列表窗口溢出时，栏头 SHALL 用 `起始–结束 / 总数` 给出可见区间，窗口起点 SHALL 让当前焦点行尽量居中；未溢出时 SHALL 给出 `当前位置 / 总数`。列表为空时 SHALL NOT 显示栏头，主体首行 SHALL 显示中文空态。

#### Scenario: 窄屏单栏
- **WHEN** 正文宽度低于分栏断点
- **THEN** 列表 SHALL 占满正文宽度
- **THEN** 页面 SHALL NOT 渲染摘要栏或堆叠预览

#### Scenario: 窗口溢出
- **WHEN** 任务数量超过列表一屏可见行数
- **THEN** 栏头 SHALL 显示 `起始–结束 / 总数`
- **AND** 光标移动 SHALL 让焦点行保持在窗口内

#### Scenario: 空任务列表
- **WHEN** 当前会话没有后台任务
- **THEN** 页面 SHALL 显示中文空态
- **THEN** 页面 SHALL NOT 显示栏头、位置标签或伪造条目

### Requirement: 详情层的摘要与日志窗口
详情层 SHALL 单栏呈现：先给出状态与耗时（终态追加退出码或停止原因），随后是 `命令` 标签与按正文宽度折行的命令正文，再是日志路径，剩余全部高度 SHALL 给日志窗口。命令正文可见行数 SHALL 有上限并随主体高度收缩，超出时 SHALL 追加剩余行数说明；日志窗口 SHALL 占据扣除固定行后的全部余量。日志窗口小于日志行数时，页面 SHALL 保留尾部而不是头部，并在日志标题行右端标注可见区间；日志窗口为零行时 SHALL 在标题行右端说明总行数放不下，SHALL NOT 渲染日志正文。日志不可读取时 SHALL 在日志窗口区首行给出中文原因，日志为空时 SHALL 给出空态说明。终态任务 SHALL NOT 展示可重复停止的活动状态。

#### Scenario: 详情渲染摘要与日志
- **WHEN** 用户从列表进入一条任务的详情
- **THEN** 页面 SHALL 给出状态、耗时、命令、日志路径与日志尾部
- **THEN** 日志窗口 SHALL 吃掉摘要之后的全部可用行

#### Scenario: 窗口不足保留尾部
- **WHEN** 日志行数超过日志窗口行数
- **THEN** 页面 SHALL 显示日志的最后 N 行
- **AND** 日志标题行右端 SHALL 标注可见区间
- **THEN** 页面 SHALL NOT 静默截断

#### Scenario: 长命令让位日志
- **WHEN** 命令折行后超过可见上限
- **THEN** 命令正文 SHALL 只占上限行数并说明剩余行数
- **AND** 省下的行 SHALL 交给日志窗口
- **THEN** 主体高度不足时 SHALL 先压缩命令再压缩日志

### Requirement: 停止确认层
停止确认层 SHALL 复用详情主体，并在主体末尾追加空行与停止请求警示行；警示行 SHALL 压成单行的任务命令摘要。页面 SHALL NOT 渲染可选动作按钮，SHALL NOT 为该层引入左右选择语义；确认与取消 SHALL 仍由既有按键完成。

#### Scenario: 进入停止确认
- **WHEN** 用户在运行中任务的详情层触发停止
- **THEN** 页面 SHALL 在详情主体下方显示停止确认警示行
- **AND** 日志窗口 SHALL 让出警示所占的行数
- **THEN** 页面 SHALL NOT 出现需要左右选择的按钮条

#### Scenario: 取消停止
- **WHEN** 用户在停止确认层取消
- **THEN** 页面 SHALL 回到详情层并保留原有快照内容

### Requirement: 状态行、键位提示与极小终端降级
状态行 SHALL 只承载操作失败说明（停止未生效、任务已不在当前快照等），日志不可读的原因 SHALL 留在日志窗口区，同一份原因 SHALL NOT 同时出现在两处。末行 SHALL 显示键位提示，提示 SHALL 按可用列数逐级收起说明与次要动作，最窄一档仍 SHALL 保留退出键。终端窄于页面下限或矮于页面下限时，页面 SHALL 退化为一行尺寸提示，帧长仍 SHALL 等于终端行数。页面 SHALL NOT 发布点击与滚轮区域。

#### Scenario: 停止失败
- **WHEN** 停止操作未生效
- **THEN** 状态行 SHALL 显示失败说明
- **THEN** 页面 SHALL 保持当前层级与快照内容

#### Scenario: 提示按宽度降级
- **WHEN** 页面正文宽度收窄
- **THEN** 键位提示 SHALL 逐级收起说明与次要动作
- **AND** 最窄一档 SHALL 仍给出退出键

#### Scenario: 极小终端
- **WHEN** 终端列数或行数低于页面下限
- **THEN** 页面 SHALL 只显示一行尺寸提示
- **THEN** 帧长 SHALL 仍等于终端行数

