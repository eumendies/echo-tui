# fullscreen-dir-picker Specification

## Purpose
TBD - created by archiving change add-dir-picker-popover. Update Purpose after archive.
## Requirements
### Requirement: 目录浮层的打开入口与门控
fullscreen 后端 SHALL 把主会话 status line 的 `dir` 段作为目录浏览浮层的唯一打开入口：该段 SHALL 产出 footer 坐标空间的可点区域并声明 hover 高亮语义，可命中范围 SHALL 只覆盖该段可见文本区间。区域产出 SHALL 与模型段、推理强度段、会话标题段共用同一条门控：`ui.mouseInteractionEnabled` 关闭、该段被 `ui.statusLine.dir` 关闭、命令面板接管 footer、或显示只读子 Agent 视图时 SHALL NOT 产生区域。目录浮层入口 SHALL 只在主会话视图生效：`/btw` 视图与只读子 Agent 视图下点击该段 SHALL NOT 打开浮层，`dir` 段保持纯展示。助手回合进行中点击该段时，系统 SHALL NOT 打开浮层，SHALL 通过既有本地提示通道给出一条中文提示。回合空闲时 SHALL 打开浮层，初始浏览目录 SHALL 等于当前工作目录，键盘焦点 SHALL 落在首个可直接进入的子目录；该目录没有子目录时落在上级入口，两者都不存在时落在动作行。

#### Scenario: 点击目录段打开浮层
- **WHEN** 助手回合空闲且鼠标左键落在 `dir` 段的可见文本区间内
- **THEN** 系统 SHALL 在 composer 上方打开目录浏览浮层，标题 SHALL 显示当前工作目录的绝对路径
- **THEN** 列表 SHALL 列出当前工作目录的直接子目录，焦点 SHALL 落在首个可直接进入的子目录
- **THEN** 系统 SHALL NOT 因打开浮层改变当前工作目录或会话

#### Scenario: 运行中点击只提示
- **WHEN** 助手回合正在生成且用户点击 `dir` 段
- **THEN** 系统 SHALL NOT 打开浮层
- **THEN** 系统 SHALL 通过既有本地提示通道给出中文提示，说明稍后再切换目录
- **THEN** 当前助手回合、工作目录与已选会话 SHALL 保持不变

#### Scenario: 门控与只读视图
- **WHEN** `ui.mouseInteractionEnabled` 为关闭、`ui.statusLine.dir` 为关闭、命令面板接管 footer，或当前显示只读子 Agent 视图
- **THEN** 系统 SHALL NOT 为 `dir` 段产出可点区域
- **THEN** 该段 SHALL 保持纯展示，点击 SHALL NOT 命中任何区域，也 SHALL NOT 打开浮层

#### Scenario: btw 视图不响应目录入口
- **WHEN** 当前渲染 owner 是 `/btw` 旁路视图且用户点击该视图 status line 的 `dir` 段
- **THEN** 系统 SHALL NOT 打开目录浏览浮层
- **THEN** 主会话与 `/btw` 会话的工作目录、记录与草稿 SHALL 保持不变

#### Scenario: 段被宽度降级时不可命中
- **WHEN** 终端宽度不足使 `dir` 段按既有降级顺序被丢弃
- **THEN** 系统 SHALL NOT 为该段产出可点区域
- **THEN** 点击该段原本占据的列区间 SHALL NOT 打开浮层

### Requirement: 目录浮层的内容与呈现
浮层 SHALL 以无边框通栏卡片显示，占满终端安全渲染宽度，底边紧贴 composer 上沿，不覆盖也不移动 composer。卡片标题 SHALL 为「选择目录」并附带当前浏览目录的绝对路径，超出宽度时 SHALL 截断而不是折行。列表 SHALL 展示当前浏览目录的直接子目录，按名称升序排列，每行 SHALL 显示目录名并以 `/` 结尾表示目录语义。列表首行 SHALL 固定为动作行「切换到此目录」，其位置在所有目录行之前；该行 SHALL NOT 代表任何子目录，只表达「提交当前浏览目录」。上级入口 `../` SHALL 紧随动作行之后，位于所有子目录之前；当前浏览目录是文件系统根目录时 SHALL 省略该行。浮层 SHALL NOT 展示文件、隐藏态标记、文件大小或修改时间。键盘焦点项 SHALL 以焦点竖条与主题底色表达。列表多于可容纳行数时，卡片底部 SHALL 显示当前可见区间与总数（形如 `6–12 / 12`）。浮层打开时系统 SHALL 隐藏输入光标、保留 composer 边框与正文样式、降低 status line 可选段的强调样式并降低会话文字对比度；关闭后 SHALL 恢复。

#### Scenario: 展示子目录与上级入口
- **WHEN** 浮层打开且当前浏览目录不是文件系统根目录
- **THEN** 首行 SHALL 显示「切换到此目录」动作行
- **THEN** 第二行 SHALL 显示 `../` 上级入口
- **THEN** 其后每行 SHALL 显示一个直接子目录名并以 `/` 结尾
- **THEN** 子目录 SHALL 按名称升序排列，文件 SHALL NOT 出现在列表中

#### Scenario: 根目录没有上级入口
- **WHEN** 当前浏览目录是文件系统根目录
- **THEN** 列表 SHALL NOT 包含 `../` 行
- **THEN** 动作行之后 SHALL 直接是该目录的第一个子目录

#### Scenario: 打开时焦点落在可进入的条目
- **WHEN** 浮层刚打开或用户刚进入一个目录
- **THEN** 键盘焦点 SHALL 落在首个可直接进入的子目录
- **THEN** 该目录没有子目录时焦点 SHALL 落在上级入口；两者都不存在时 SHALL 落在动作行
- **THEN** 在打开瞬间按下回车 SHALL 只进入子目录或回退上级，SHALL NOT 提交切换

#### Scenario: 标题显示浏览路径
- **WHEN** 浮层打开或用户进入某个子目录
- **THEN** 卡片标题 SHALL 显示该次浏览的绝对路径
- **THEN** 路径过长时 SHALL 只截断显示，SHALL NOT 改变卡片宽度或行数预算

#### Scenario: 列表溢出显示区间
- **WHEN** 可见行数放不下全部条目
- **THEN** 浮层 SHALL 只显示可容纳的条目，并在底部显示当前可见区间与总数
- **THEN** 区间 SHALL 随焦点移动更新，且 SHALL NOT 超出卡片宽度

#### Scenario: 极小终端
- **WHEN** 会话窗口只保留最少行数
- **THEN** 浮层 SHALL 至少保留一个可操作条目
- **THEN** 帧长 SHALL 仍恰好等于终端总行数且 SHALL NOT 越界

### Requirement: 目录浮层的键盘与鼠标语义
浮层打开时，上移与下移键 SHALL 在条目之间移动焦点并在边界处停止，移动焦点 SHALL NOT 改变工作目录。回车键 SHALL 按高亮行的类型执行：高亮为动作行时提交当前浏览目录并关闭浮层；高亮为子目录时进入该子目录（浏览路径换成该目录并重新读取其直接子目录，焦点按打开规则落在新列表的首个可进入条目），SHALL NOT 切换工作目录；高亮为 `../` 时把浏览路径回退到上级目录，焦点 SHALL 落在刚离开的子目录行，SHALL NOT 切换工作目录。右移键 SHALL 进入当前高亮的子目录，焦点在动作行上时 SHALL 不产生任何效果；左移键 SHALL 把浏览路径回退到上级目录，在文件系统根目录时 SHALL 不改变任何状态。`Esc` SHALL 关闭浮层且不改变工作目录、会话或草稿。鼠标左键点击列表行 SHALL 等同于把焦点移到该行再按回车，因此点击子目录 SHALL 只进入、点击动作行才提交；点击浮层矩形之外 SHALL 只关闭浮层；滚轮 SHALL 按一项的步长移动焦点且 SHALL NOT 提交、关闭浮层或滚动底层会话。任何非导航按键 SHALL 先关闭浮层，再把按键交回下层处理。系统 SHALL NOT 提供按屏翻页键。

#### Scenario: 键盘移动与下钻
- **WHEN** 用户在浮层中用方向键移动焦点后按下右移键
- **THEN** 系统 SHALL 把浏览路径切换到高亮子目录并重新读取其直接子目录
- **THEN** 焦点 SHALL 落在新列表的首个可进入条目，工作目录 SHALL NOT 改变

#### Scenario: 左移回退
- **WHEN** 用户按下左移键且当前浏览目录不是文件系统根目录
- **THEN** 浏览路径 SHALL 回退到上级目录并重新读取
- **THEN** 焦点 SHALL 落在刚才离开的子目录行
- **THEN** 条目 SHALL 不因回退被提交，工作目录 SHALL NOT 改变

#### Scenario: 回车进入目录
- **WHEN** 高亮为子目录且用户按下回车
- **THEN** 系统 SHALL 进入该子目录并重新读取其直接子目录
- **THEN** 工作目录 SHALL 保持不变，浮层 SHALL 保持打开

#### Scenario: 回车回退上级
- **WHEN** 高亮为 `../` 且用户按下回车
- **THEN** 浏览路径 SHALL 回退到上级目录，工作目录 SHALL 保持不变

#### Scenario: 回车提交
- **WHEN** 高亮为动作行且用户按下回车
- **THEN** 系统 SHALL 关闭浮层并按目录切换事务提交当前浏览目录
- **THEN** 提交前按下方向键 SHALL NOT 改变工作目录

#### Scenario: 点击行与点击遮罩
- **WHEN** 用户左键点击某个子目录行
- **THEN** 系统 SHALL 进入该子目录，工作目录 SHALL NOT 改变，浮层 SHALL 保持打开
- **WHEN** 用户左键点击 `../` 行
- **THEN** 系统 SHALL 把浏览路径回退到上级目录，工作目录 SHALL NOT 改变
- **WHEN** 用户左键点击动作行
- **THEN** 系统 SHALL 把工作目录切换到当前浏览目录并关闭浮层
- **WHEN** 用户左键点击浮层矩形之外
- **THEN** 系统 SHALL 关闭浮层并保持工作目录与记录不变

#### Scenario: 滚轮只移动焦点
- **WHEN** 指针在浮层矩形内滚动滚轮
- **THEN** 系统 SHALL 按滚轮方向移动焦点并在边界处停止
- **THEN** 系统 SHALL NOT 提交切换、关闭浮层或滚动底层会话

#### Scenario: Esc 与非导航按键
- **WHEN** 浮层打开且用户按下 `Esc`
- **THEN** 系统 SHALL 关闭浮层且保持工作目录、会话与草稿不变
- **WHEN** 浮层打开且用户输入普通文本或其它快捷键
- **THEN** 系统 SHALL 先关闭浮层，再让该输入继续由下层消费者处理

### Requirement: 目录切换事务与反馈
提交切换时系统 SHALL 复用 `/cd` 定义的目录切换事务：路径解析与「必须是已存在目录」的校验在命令端口内完成，成功且确实换了目录时把当前会话的 journal 迁移到目标分区、尽力迁移该会话的 sidecar、追加一条 `local_notice` 迁移记录并整屏重建；失败时 SHALL 保持原工作目录、原会话身份、可见 transcript 与后续写入能力不变。提交成功后系统 SHALL 关闭浮层，status line 的 `dir` 段 SHALL 显示新的目录名，banner 目录段与 `/diff` 的仓库解析 SHALL 按新目录重算。目标目录等于当前工作目录时系统 SHALL 报告未发生迁移，SHALL NOT 重放会话、迁移文件或重绘整屏；该结局属于正常结果，系统 SHALL 使用非错误等级的提示报告，SHALL NOT 使用错误等级。切换 SHALL 只作用于当前活动标签，其他标签的工作目录、会话、草稿、后台任务与视图 SHALL 保持不变。空会话提交时系统 SHALL 只切换工作目录，SHALL NOT 创建 journal 或 sidecar。

#### Scenario: 切换成功
- **WHEN** 用户确认切换到一个可访问的目录
- **THEN** 系统 SHALL 关闭浮层并迁移当前会话到目标分区
- **THEN** status line 的 `dir` 段 SHALL 显示新目录名，transcript SHALL 追加一条迁移 notice
- **THEN** 后续工具、shell 与 `@` 文件选择器 SHALL 使用新工作目录

#### Scenario: 切换失败
- **WHEN** 目标目录在提交时已不存在、不可访问或 journal 迁移失败
- **THEN** 系统 SHALL 保持原工作目录与原会话，原 transcript SHALL 可继续写入
- **THEN** 系统 SHALL 通过既有本地提示通道报告失败原因，且不追加迁移 notice

#### Scenario: 目标等于当前目录
- **WHEN** 动作行提交的浏览目录等于当前工作目录
- **THEN** 系统 SHALL 以非错误等级的提示报告未发生迁移
- **THEN** 系统 SHALL NOT 重放会话、迁移文件或重绘整屏

#### Scenario: 空会话切换
- **WHEN** 当前会话尚未产生任何持久化 journal 且用户提交切换
- **THEN** 当前工作目录 SHALL 变为目标目录
- **THEN** 系统 SHALL NOT 在任一项目分区创建 journal 或 sidecar

#### Scenario: 其他标签不受影响
- **WHEN** 标签 A 通过浮层切换目录且标签 B 停留在原目录
- **THEN** 标签 B 的工作目录、会话、草稿与后台任务 SHALL 保持不变
- **THEN** 浮层 SHALL 只由标签 A 的输入仲裁持有，标签 B SHALL NOT 因该操作重绘或失焦

### Requirement: 与既有浮层、提示和后台标签的互斥
同一帧 SHALL 至多投影一个浮层。目录浮层与其他 status line 浮层（模型、推理强度、会话切换、context 用量卡）SHALL 互斥：任一方打开期间另一方的入口点击 SHALL NOT 打开第二个浮层。更高优先级的提示（工具审批、用户提问、文件选择器等）接管输入时，系统 SHALL 在下一帧省略目录浮层及其命中区域，命中旧区域的点击 SHALL NOT 切换目录，也 SHALL NOT 穿透到下层控件。非活动标签 SHALL NOT 响应目录浮层的指针事件，也 SHALL NOT 因该浮层开始绘制。

#### Scenario: 与其他 status line 浮层互斥
- **WHEN** 模型浮层或会话切换浮层打开着，用户点击 `dir` 段
- **THEN** 系统 SHALL NOT 同时打开目录浮层
- **THEN** 已打开的浮层 SHALL 按既有非导航按键语义关闭，目录浮层 SHALL NOT 自动继承其焦点

#### Scenario: 高优先级提示接管
- **WHEN** 工具审批或用户提问在目录浮层打开时接管输入
- **THEN** 系统 SHALL 在下一帧省略该浮层
- **THEN** 命中旧浮层区域的点击 SHALL NOT 切换工作目录

#### Scenario: 后台标签不响应
- **WHEN** 目录浮层属于非活动标签
- **THEN** 该标签 SHALL NOT 把帧写到终端，也 SHALL NOT 按指针事件改工作目录
- **THEN** 激活该标签后浮层状态 SHALL 与离开时一致

### Requirement: 降级与错误处理
进入的目标目录已不可访问（不存在、不是目录或无法读取）时，系统 SHALL 保留当前浏览路径、原列表与焦点，并通过既有本地提示通道给出一条中文提示，SHALL NOT 画空卡片或灰化条目。打开浮层时若起点目录不可访问，系统 SHALL NOT 打开浮层，SHALL 以错误等级提示报告原因；起点可访问但没有任何可浏览项时，系统 SHALL NOT 打开浮层，SHALL 以非错误等级的提示说明无事可做，SHALL NOT 把正常空态报告为错误。目录本身可访问但读不到任何子目录时，系统 SHALL 呈现只含动作行与上级入口的列表，SHALL NOT 视为失败。上述降级 SHALL NOT 改变工作目录、会话或持久化数据。

#### Scenario: 进入不可访问的目录
- **WHEN** 用户进入一个在打开后被删除的子目录
- **THEN** 系统 SHALL 保留原浏览路径与原列表
- **THEN** 系统 SHALL 给出中文提示，工作目录 SHALL NOT 改变

#### Scenario: 起点目录不可访问
- **WHEN** 点击 `dir` 段时当前工作目录已不存在或不是目录
- **THEN** 系统 SHALL NOT 打开浮层
- **THEN** 系统 SHALL 通过既有本地提示通道以错误等级报告原因

#### Scenario: 起点可访问但没有可浏览项
- **WHEN** 点击 `dir` 段时当前工作目录可访问，但既没有子目录也不是非根目录
- **THEN** 系统 SHALL NOT 打开浮层
- **THEN** 系统 SHALL 以非错误等级的提示说明当前目录没有可浏览的子目录

#### Scenario: 空目录不是失败
- **WHEN** 用户进入一个可访问但没有任何子目录的目录
- **THEN** 系统 SHALL 呈现只含上级入口的列表
- **THEN** 系统 SHALL NOT 给出错误提示或保留上一级列表

### Requirement: inline 后端不受影响
本变更 SHALL 只作用于 fullscreen 后端。inline 后端的 `dir` 段 SHALL 保持既有文本，SHALL NOT 产出可点区域，SHALL NOT 投影目录浮层；inline 的目录切换仍只通过 `/cd` 完成。目录浮层的快照、控制器与指针目标 SHALL NOT 出现在 inline 后端的渲染或输入路径上。命令层、配置层与持久化层 SHALL NOT 因本变更新增字段。

#### Scenario: inline 状态行保持纯展示
- **WHEN** inline 后端渲染 status line
- **THEN** `dir` 段 SHALL 保持纯文本，不产出可点区域
- **THEN** 系统 SHALL NOT 因点击或 hover 改变 status line 的任何内容

#### Scenario: 能力不进入共享层
- **WHEN** 检查目录浮层的快照、控制器与渲染调用
- **THEN** 它们 SHALL NOT 出现在 inline 后端的装配或绘制路径上
- **THEN** `ui.statusLine` 配置项与 `/cd` 命令的语义 SHALL 保持不变

