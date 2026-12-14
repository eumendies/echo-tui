# fullscreen-render-mode Specification

## Purpose
定义 fullscreen 渲染模式的选择与生效时机、alternate screen 生命周期与终端恢复、整帧行缓冲绘制、
全屏垂直预算、提交投影目标与会话窗口的映射，以及光标/鼠标坐标系。
## Requirements
### Requirement: 渲染模式选择与生效时机
系统 SHALL 使用 `ui.renderMode` 选择 TUI 输出后端：`inline`（默认）或 `fullscreen`。该值 SHALL 在 TUI 启动时读取一次，并同时决定终端是否进入 alternate screen 以及使用哪个 `AppRenderer` 实现。系统 SHALL 以同一个交互式判定（stdin 与 stdout 均为 TTY）同时决定后端选择、终端初始化与退出行为；任一不是 TTY 时 SHALL 一律使用 `inline`，SHALL NOT 进入 alternate screen，也 SHALL NOT 向非 TTY 输出写入整屏光标控制序列。运行中保存配置 SHALL 只给出需要重启的提示，SHALL NOT 在进程内热切换后端、重建 renderer 或改写终端屏幕模式。字段缺失、类型错误或值不属于枚举时 SHALL 单独回退 `inline`，且 SHALL NOT 阻断 TUI 或 headless run。

#### Scenario: 默认渲染模式
- **WHEN** `ui.renderMode` 缺失或为 `inline`
- **THEN** TUI SHALL 使用既有 inline 渲染路径
- **THEN** 系统 SHALL NOT 输出进入或离开 alternate screen 的 ANSI 序列
- **THEN** 用户可见 UI、键位、surface 与既有行为 SHALL 与本次变更前完全一致

#### Scenario: fullscreen 模式启动
- **WHEN** `ui.renderMode` 为 `fullscreen`
- **THEN** TUI SHALL 在首帧绘制前进入 alternate screen
- **THEN** TUI SHALL 使用 fullscreen 输出后端渲染同一份 `RenderState`

#### Scenario: 非法值回退默认
- **WHEN** `ui.renderMode` 为 `"full"`、`true`、`1`、`null` 或其他非法值
- **THEN** 系统 SHALL 只把该字段归一化为 `inline`
- **THEN** 其他有效设置、TUI 启动与 headless run SHALL 不受影响

#### Scenario: 非交互式终端不启用全屏
- **WHEN** `ui.renderMode` 为 `fullscreen` 但 stdin 或 stdout 不是 TTY
- **THEN** 系统 SHALL 使用 `inline` 后端
- **THEN** 系统 SHALL NOT 进入 alternate screen，也 SHALL NOT 输出整屏光标定位序列
- **THEN** 输出重定向与管道消费 SHALL 保持既有 inline 行为

#### Scenario: 运行中保存需要重启
- **WHEN** 用户在配置中心把渲染模式从 `inline` 改为 `fullscreen` 或反向修改并保存
- **THEN** 配置中心 SHALL 提示该设置需要重启 echo-tui 后生效
- **THEN** 当前进程 SHALL 继续使用启动时选定的后端

### Requirement: alternate screen 生命周期与终端恢复
fullscreen 模式 SHALL 在绘制首帧之前进入 alternate screen，并 SHALL 在应用交还终端前退出 alternate screen。退出 SHALL 与既有终端清理共用同一路径：停用鼠标报告、停用 bracketed paste、退出 alternate screen、显示光标、复位文本样式，再恢复 raw mode 与 stdin 暂停状态。所有退出入口（正常退出、`Ctrl+C`、`Ctrl+D`、`SIGINT`/`SIGTERM`、前台更新前的收尾）SHALL 经过该路径。非 TTY 输出与 headless `--once` SHALL NOT 进入 alternate screen。

#### Scenario: 首帧前进入 alternate screen
- **WHEN** fullscreen 模式启动且 stdin 与 stdout 均为 TTY
- **THEN** 系统 SHALL 在输出 banner 与首帧之前进入 alternate screen
- **THEN** 进入序列 SHALL 与 bracketed paste、鼠标模式初始化处于同一初始化阶段

#### Scenario: 正常退出恢复宿主终端
- **WHEN** 用户在 fullscreen 模式下正常退出
- **THEN** 系统 SHALL 先移除当前帧与鼠标状态，再退出 alternate screen
- **THEN** 宿主终端 SHALL 恢复到进入前的屏幕内容与光标可见状态
- **THEN** 系统 SHALL NOT 在退出 alternate screen 之后再向终端写入额外空行

#### Scenario: 信号与快捷键清理
- **WHEN** fullscreen 模式下收到 `SIGINT`/`SIGTERM`，或用户触发 `Ctrl+C`/`Ctrl+D`
- **THEN** 系统 SHALL 通过同一清理路径退出 alternate screen、关闭鼠标与 bracketed paste 并恢复光标
- **THEN** 终端 SHALL NOT 停留在 alternate screen、raw mode 或鼠标报告模式下

#### Scenario: 前台更新流程交还终端
- **WHEN** fullscreen 模式下用户选择立即更新
- **THEN** 系统 SHALL 在启动 npm 与重启进程之前完成终端收尾并退出 alternate screen
- **THEN** npm 的 stdout/stderr SHALL 直接写入宿主终端而不是 alternate screen

#### Scenario: 非 TTY 与 headless
- **WHEN** stdin 或 stdout 不是 TTY，或运行 `--once`
- **THEN** 系统 SHALL NOT 输出 alternate screen 序列
- **THEN** headless 输出格式、退出码与既有行为 SHALL 保持不变

### Requirement: 全屏整帧绘制
fullscreen 后端 SHALL 每次绘制恰好 `rows` 行的一帧。绘制 SHALL 与上一帧逐行比较：内容相同的行 SHALL NOT 被重写，内容变化的行 SHALL 原位覆写并清理行尾残余。每一行的写入 SHALL 使用屏幕绝对光标定位，SHALL NOT 依赖上一行的收尾列或终端折行行为；光标最终位置 SHALL 同样使用绝对定位。整帧绘制期间 SHALL 隐藏光标，结束后按当前输入 surface 恢复。fullscreen 模式 SHALL 在进入 alternate screen 时关闭终端自动换行（DECAWM），并在交还终端前恢复，使任何超出屏幕宽度的投影只被裁剪而不会把后续行整体下推。fullscreen 后端 SHALL NOT 输出清理终端 scrollback 的序列。

#### Scenario: 帧形状恒等于终端行数
- **WHEN** fullscreen 后端在 `rows = 24` 的终端上绘制
- **THEN** 帧 SHALL 恰好包含 24 行
- **THEN** 帧 SHALL NOT 依赖「帧高变化」分支决定光标移动方式

#### Scenario: 未变行不重写
- **WHEN** 连续两帧中某些行内容完全相同
- **THEN** 系统 SHALL NOT 为这些行输出内容重写序列
- **THEN** 光标 SHALL 仅按行数下移

#### Scenario: 变化行覆写并清理行尾
- **WHEN** 某一行内容发生变化
- **THEN** 系统 SHALL 先把光标绝对定位到该行行首，再复位文本样式、写入新内容并清理行尾残余

#### Scenario: 超宽行不移位后续内容
- **WHEN** 某一行投影的实际显示宽度超过终端可见宽度（例如宽字符宽度与计算口径不一致）
- **THEN** 该行超出部分 SHALL 被终端裁剪
- **THEN** 后续行的内容 SHALL 仍落在各自预期的物理行上，SHALL NOT 整体下移
- **THEN** 系统 SHALL NOT 因该行触发整屏滚动

#### Scenario: 退出时恢复自动换行
- **WHEN** fullscreen 模式交还终端
- **THEN** 系统 SHALL 在离开 alternate screen 之前恢复终端自动换行
- **THEN** 用户 shell 的换行行为 SHALL 与进入前一致

#### Scenario: 不触发末行自动换行
- **WHEN** 某一行内容达到终端安全渲染宽度上限
- **THEN** 系统 SHALL NOT 写入第 `columns` 列
- **THEN** 帧 SHALL NOT 因自动换行产生滚动或错位

#### Scenario: 不清理宿主 scrollback
- **WHEN** fullscreen 后端发生任意一次重绘
- **THEN** 系统 SHALL NOT 输出清理 scrollback 的序列
- **THEN** 宿主终端离开 alternate screen 后的历史内容 SHALL 保持完整

### Requirement: 全屏垂直预算
fullscreen 后端 SHALL 在 `rows` 之内自行分配标签栏、会话窗口与 footer 的高度。标签栏存在时 SHALL 恰好占用 1 行；会话窗口 SHALL 保留实现定义的最小可见行数（不少于 3 行，终端过小时按可用高度收紧），footer 的可用高度 SHALL 为其余行数。footer 高度 SHALL 只由输入 surface 与其自身内容决定，SHALL NOT 包含未提交的流式尾部。footer 内部既有高度裁剪与窗口化逻辑 SHALL 继续生效。终端高度不足以同时容纳标签栏、最小会话窗口与至少 1 行 footer 时，系统 SHALL 先压缩会话窗口，再压缩 footer；存在多个标签时 SHALL NOT 省略标签栏，只有仅有一个标签时才 MAY 省略。系统 SHALL NOT 输出越界内容。fullscreen 后端 SHALL NOT 使用 inline 的顶部两行预留规则作为自身预算依据。

#### Scenario: 标签栏占用固定一行
- **WHEN** fullscreen 后端在 `rows = 24` 的终端上绘制且标签栏可见
- **THEN** 标签栏 SHALL 恰好占 1 行
- **THEN** 会话窗口高度 SHALL 等于 `rows - 1 - footer 行数`
- **THEN** 帧总行数 SHALL 仍恰好为 24

#### Scenario: 高面板保留会话窗口
- **WHEN** command surface（例如 `/config`、`/resume`）在 `rows = 24` 的终端上请求高于 20 行的内容
- **THEN** 会话窗口 SHALL 仍保留至少 3 行
- **THEN** footer SHALL 在收紧后的预算内裁剪或窗口化自身内容

#### Scenario: 极小终端
- **WHEN** `rows` 小于容纳标签栏、3 行会话窗口与 1 行 footer 所需的最小高度
- **THEN** 存在多个标签时系统 SHALL 保留标签栏，并先把会话窗口压缩到 0 行、再把 footer 压缩到 1 行
- **THEN** 只有仅有一个标签时系统 MAY 省略标签栏
- **THEN** 系统 SHALL 至少渲染 1 行可用内容且 SHALL NOT 产生越界光标位置

#### Scenario: 未提交尾部不改变 footer 高度
- **WHEN** assistant 正在 streaming 且未提交尾部行数增加
- **THEN** footer 高度 SHALL 保持不变
- **THEN** 会话窗口高度 SHALL 保持不变，新增尾部 SHALL 在窗口内部推挤较早内容
- **THEN** 系统 SHALL NOT 让帧总行数超过 `rows`

### Requirement: 提交投影目标与会话窗口映射
fullscreen 模式下，既有条款中「写入 terminal scrollback」的已提交投影 SHALL 解释为「追加到应用私有行缓冲的已提交前缀」。流式稳定前缀、shell 运行期确定行与 transcript record 投影 SHALL 保持既有确定时机、边界与去重语义，仅替换输出目标。尚未提交的流式尾部 SHALL 作为会话流尾部投影：跟随态显示在会话窗口底部，SHALL NOT 固定占据 composer 上方区域；回看态 SHALL NOT 进入会话窗口。系统 SHALL NOT 向宿主终端的原生 scrollback 写入应用内容。

行缓冲上限 SHALL 在**任何重建或追加之前**应用当前渲染偏好：调大历史重绘预算后的第一次重建 SHALL 直接保留新上限允许的行数，SHALL NOT 先按旧上限裁剪再等下一次重建。行缓冲 SHALL 接受远大于自身容量的单批输入（只保留可容纳的尾部），SHALL NOT 因一次性展开超大数组而失败。

#### Scenario: 流式稳定前缀追加到行缓冲
- **WHEN** assistant 正文或 reasoning 在 activity tick 上跨越新的稳定边界
- **THEN** 系统 SHALL 把新增的已提交投影追加到行缓冲尾部
- **THEN** footer pending preview SHALL 从该边界之后继续显示未提交尾部
- **THEN** 分批追加结果 SHALL 等于同一记录一次完整投影的对应前缀

#### Scenario: shell 输出沿用既有确定语义
- **WHEN** shell 模式命令运行并产生输出
- **THEN** 已确定的命令回显与输出行 SHALL 按既有边界追加到行缓冲
- **THEN** 命令结束时的收尾投影 SHALL 与既有 shell record 投影一致

#### Scenario: record 投影与 pending 不重复
- **WHEN** 一个 streaming 段最终落成 assistant record 并追加投影
- **THEN** 行缓冲中该段内容 SHALL NOT 出现重复
- **THEN** 会话窗口 SHALL 在追加后不再显示对应的未提交尾部

#### Scenario: 未提交尾部随会话流滚动
- **WHEN** 视口处于跟随尾部状态且存在 streaming、reasoning、tool 预览或 shell 运行期尾部
- **THEN** 这些行 SHALL 出现在会话窗口最后若干行
- **THEN** composer 与 status line SHALL 保持在屏幕底部，不受尾部行数影响

#### Scenario: 调大历史预算立即生效
- **WHEN** 用户把历史重绘预算从有限值改为“不限”并触发一次破坏性重建
- **THEN** 该次重建的行缓冲 SHALL 直接按新上限保留行
- **THEN** 系统 SHALL NOT 需要第二次重建才达到新上限

#### Scenario: 超大单批提交
- **WHEN** 单批已提交投影的行数远大于行缓冲上限
- **THEN** 系统 SHALL 只保留可容纳的尾部行，其余视为已丢弃
- **THEN** 该批次的追加 SHALL NOT 因数组展开规模而失败

#### Scenario: 回看历史时不显示未提交尾部
- **WHEN** 用户已将视口滚动到较早内容
- **THEN** 会话窗口 SHALL 只显示已提交投影
- **THEN** 系统 SHALL NOT 把未提交尾部插入回看窗口或 footer

### Requirement: destructive 重绘与 owner 切换
fullscreen 后端 SHALL 在列宽变化、行数压缩、主题或显示偏好变化、历史预算变化、`/resume`、Undo、BTW 与子 Agent 视图切换以及从独立视图返回主会话时，按当前宽度、主题与当前 owner 的记录集合重建行缓冲并整帧重绘。重建 SHALL NOT 复用旧宽度下的行数或窗口切片。重建后视口 SHALL 回到跟随尾部状态。

#### Scenario: 列宽变化重建行缓冲
- **WHEN** terminal columns 变化触发恢复
- **THEN** 系统 SHALL 按新宽度重新投影 banner、所选历史、in-flight 投影与 footer
- **THEN** 行缓冲 SHALL 只包含本次重建结果，SHALL NOT 残留旧宽度折行

#### Scenario: 行数压缩重建帧
- **WHEN** terminal rows 变小
- **THEN** 系统 SHALL 重建帧并按新的窗口高度重新切片
- **THEN** 帧 SHALL NOT 残留超出新高度的旧行

#### Scenario: owner 切换重建投影
- **WHEN** 用户进入或离开 BTW、子 Agent 视图
- **THEN** 系统 SHALL 按目标 owner 的记录集合重建行缓冲与 footer
- **THEN** 视口 SHALL 回到跟随尾部状态，SHALL NOT 沿用其他 owner 的偏移

### Requirement: 光标与鼠标坐标系
fullscreen 后端 SHALL 在 frame 快照中提供屏幕绝对坐标：光标的 1-based 行号与 1-based 列号，以及 footer 区域的 1-based 首行行号。鼠标命中区域与视口滚轮区域 SHALL 使用屏幕绝对行号表达。普通输入态光标 SHALL 落在 composer 逻辑光标位置并可见；不可编辑 command surface SHALL 保持光标隐藏。定位信息不可用时系统 SHALL 退化为忽略鼠标事件，键盘交互 SHALL 保持可用。

#### Scenario: composer 光标回到逻辑位置
- **WHEN** fullscreen 模式下用户编辑 composer 或触发重绘
- **THEN** 可见光标 SHALL 位于 composer 当前逻辑行列

#### Scenario: 不可编辑 surface 隐藏光标
- **WHEN** info、select、config、resume 等不可编辑 surface 活跃
- **THEN** 系统 SHALL NOT 在该 surface 上显示可编辑光标

#### Scenario: 绝对坐标免重复定位
- **WHEN** fullscreen 后端提供了 footer 首行行号
- **THEN** 鼠标命中 SHALL 直接使用该绝对行号换算 footer 相对坐标
- **THEN** 系统 SHALL NOT 为每帧重复查询终端光标位置

### Requirement: 会话投影原语复用
fullscreen 后端的会话流 SHALL 复用 inline 使用的同一批渲染原语：banner、transcript block 投影、工具与子 Agent 渲染、Markdown 与 pending preview。相同记录、宽度和显示偏好下，除 fullscreen 主会话的运行过程控件、每个控件下方新增的一行留白及收起的过程行外，原有会话内容 SHALL 逐行一致。footer SHALL NOT 受 inline 输出约束：fullscreen SHALL 自行组合 footer，允许逐面分化文案、布局与控件；复用共享 footer surface 渲染函数属于实现选择，SHALL NOT 作为外部一致性要求。v1 建立的双后端 footer 逐行等价目标在本变更后作废。

#### Scenario: 会话窗口内容一致
- **WHEN** 同一记录集合按相同宽度和显示偏好分别由 inline 与 fullscreen 投影
- **THEN** 不参与运行过程折叠的 transcript 投影逐行内容 SHALL 相同
- **THEN** 除运行过程控件、控件留白和收起的过程行外，差异 SHALL 仅限窗口高度、输出目标与 footer 组合方式

#### Scenario: 展开后原文仍然等价
- **WHEN** fullscreen 主会话展开运行过程，inline 按相同宽度、主题与显示偏好渲染同一组记录
- **THEN** 忽略 fullscreen 的标题、末尾收起入口及各自下方新增的一行留白后，两者对应的原始 transcript 行 SHALL 逐行相同
- **THEN** inline SHALL NOT 新增运行过程控件或收起过程正文

#### Scenario: footer 允许分化
- **WHEN** fullscreen 的 footer 需要承载 inline 没有的控件或不同文案
- **THEN** 系统 SHALL 允许 fullscreen footer 与 inline footer 逐行不同
- **THEN** 系统 SHALL NOT 以 footer 差异为由判定回归

#### Scenario: banner 位于会话流起始
- **WHEN** fullscreen 模式绘制启动 banner
- **THEN** banner SHALL 位于行缓冲起始位置
- **THEN** 后续提交内容 SHALL 使 banner 随之上移出窗口，且 SHALL NOT 固定在屏幕顶部

#### Scenario: command surface 不进入会话区
- **WHEN** command surface 处于活跃状态
- **THEN** 该 surface SHALL 仅在 footer 区域呈现
- **THEN** 系统 SHALL NOT 把 surface 内容追加到会话窗口或行缓冲

### Requirement: 有效渲染模式决定整套 UI 装配
TUI SHALL 在启动时按同一个有效渲染模式选择 renderer、surface 呈现与高度策略、命令表、模式专属交互和退出显示策略。两种模式 SHALL 使用各自的 UI 装配入口和同一个共享进程外壳；fullscreen 装配 SHALL 创建标签注册表、标签栏鼠标交互与每标签会话运行时，inline 装配 SHALL 只创建一个会话运行时且 SHALL NOT 创建标签注册表、标签栏或标签指针处理。共享进程外壳 SHALL NOT 创建 fullscreen 专属的状态栏浮层、会话切换浮层、瞬时通知浮层和选区自动滚动器。用于命令识别、执行和建议的命令表 SHALL 来自同一次模式选择；可滚动 surface 的呈现形态与可用高度 SHALL 与实际绘制一致。

#### Scenario: inline 只装配单标签
- **WHEN** 有效模式为 `inline`
- **THEN** 系统 SHALL 使用 inline renderer、既有 panel 预算和默认命令表
- **THEN** 系统 SHALL 只创建一个会话运行时且 SHALL NOT 创建标签注册表、标签栏或标签指针处理
- **THEN** 系统 SHALL NOT 创建 fullscreen 专属交互对象或注册其输入与指针处理

#### Scenario: fullscreen 装配标签与运行时
- **WHEN** 有效模式为 `fullscreen`
- **THEN** 系统 SHALL 创建标签注册表、标签栏鼠标交互和初始标签的会话运行时
- **THEN** 后续新建标签 SHALL 通过同一工厂创建独立运行时
- **THEN** 所有标签 SHALL 共享同一个终端、输入解析与整屏绘制出口

#### Scenario: 非 TTY 时整套退回 inline
- **WHEN** `ui.renderMode` 为 `fullscreen` 但 stdin 或 stdout 任一不是 TTY
- **THEN** 系统 SHALL 按 inline 装配整套 UI，而不是只更换 renderer
- **THEN** 系统 SHALL NOT 使用 fullscreen 命令覆盖、page 预算、浮层、视口交互、标签注册表或标签栏，也 SHALL NOT 进入 alternate screen

#### Scenario: fullscreen 命令与 surface 预算跟随有效模式
- **WHEN** 有效模式为 `fullscreen` 且用户执行有专用实现的命令（例如 `/usage`）
- **THEN** 系统 SHALL 选择既有 fullscreen 命令实现，并保留命令目录、建议与执行之间的一致性

#### Scenario: surface 交互预算与绘制同源
- **WHEN** fullscreen 中的可滚动 page 或 footer panel 打开或随终端 resize 重绘
- **THEN** page 主体或 footer panel 的交互预算 SHALL 与该 surface 的实际呈现形态和可用高度一致，包括标签栏行与 resize 后的滚动上界

### Requirement: 模式专属交互沿用共享输入仲裁和帧发布
TUI SHALL 保持现有键盘输入优先级及指针帧发布路径。fullscreen 中接收会话键盘的浮层 SHALL 接入现有消费者仲裁；应用级标签输入边界 SHALL 保留在会话输入之前处理 `Esc` 与标签快捷键。瞬时通知 SHALL NOT 参与键盘输入仲裁，MAY 在鼠标交互开启时发布卡片点击区域。fullscreen 的指针交互 SHALL 复用现有指针注册、当前帧命中和按 owner 派发，SHALL NOT 要求所有指针浮层先成为键盘消费者。由视口滚动、拖选自动滚动或回到底部产生的新帧 SHALL 通过与普通重绘相同的发布路径更新指针命中区域。

#### Scenario: 高优先级提示接管后旧浮层不可操作
- **WHEN** fullscreen 状态栏或会话切换浮层打开时，审批或提问接管输入
- **THEN** 键盘 SHALL 交给当前有效消费者，命中旧浮层区域的指针事件 SHALL NOT 触发原浮层动作或穿透到底层控件
- **THEN** 瞬时通知 SHALL 在输入被接管期间隐藏并冻结驻留计时

#### Scenario: 标签快捷键先于会话输入链
- **WHEN** fullscreen 中活动标签正在等待工具审批，用户按下 `Ctrl+T`
- **THEN** 应用外壳 SHALL 在把该事件交给会话输入链之前消费它
- **THEN** 新标签 SHALL 成为活动标签，原审批 SHALL 保持挂起

#### Scenario: 滚动后按新帧命中
- **WHEN** fullscreen 中滚轮、拖选边缘自动滚动或回到底部改变了视口
- **THEN** 下一次指针事件 SHALL 使用最新成功绘制帧的命中区域
- **THEN** 若已达视口边界而没有生成新帧，系统 SHALL NOT 发布额外帧

#### Scenario: 无更高优先级消费者时 Esc 保持选区清除语义
- **WHEN** fullscreen 下存在选区，用户按下 `Esc`，且没有活跃消费者、待处理消息或会话引用优先消费该按键
- **THEN** 系统 SHALL 清除选区并停止拖选自动滚动，SHALL NOT 用同一次 `Esc` 中断 assistant turn 或 shell

#### Scenario: 通知支持点击但不接管键盘
- **WHEN** 鼠标交互开启且 fullscreen 正在显示瞬时通知
- **THEN** 点击通知卡片 SHALL 能关闭通知
- **THEN** 普通键盘输入 SHALL 继续按原有输入链处理，SHALL NOT 被通知消费

### Requirement: 模式资源随共享终端交还路径释放
两种模式 SHALL 使用相同的应用关闭和终端清理路径。应用主动退出或交给前台更新时，模式专属资源 SHALL 在终端交还前停止；收尾显示 SHALL 遵循启动时选定的有效模式。

#### Scenario: fullscreen 退出或立即更新时停止绘制
- **WHEN** fullscreen 应用主动退出或因立即更新而关闭
- **THEN** 系统 SHALL 停止拖选自动滚动、摘除输入与 resize 监听，并禁止迟到应用回调重绘
- **THEN** 系统 SHALL 恢复宿主终端，且 SHALL NOT 在退出 alternate screen 后补空行
- **THEN** 如需启动前台更新进程，系统 SHALL 等终端交还完毕后再启动

#### Scenario: inline 收尾与 headless 不变
- **WHEN** 有效模式为 `inline` 的 TUI 正常关闭，或 CLI 以 `--once` 运行
- **THEN** inline TUI SHALL 保留既有终端恢复和收尾换行
- **THEN** `--once` SHALL NOT 创建 TUI 模式装配或终端监听

