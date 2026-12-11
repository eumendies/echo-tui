# fullscreen-mcp-page Specification

## Purpose
TBD - created by archiving change add-fullscreen-mcp-page. Update Purpose after archive.
## Requirements
### Requirement: `mcp` surface 以整屏页面呈现
fullscreen 后端 SHALL 将 `mcp` command surface 以整屏页面呈现：页面行 SHALL 占满终端全部行数，SHALL NOT 在同屏保留会话窗口、composer、status line 或 footer 首行槽位。呈现方式 SHALL 由渲染后端按 surface kind 选择，surface 数据与 command handler SHALL NOT 携带呈现方式字段，SHALL NOT 因渲染后端不同改变视图树、条目集合、焦点标识、草稿或按键语义。inline 后端 SHALL 继续渲染既有 `/mcp` footer 卡片，其可见输出 SHALL 与迁移前逐字节一致。

#### Scenario: fullscreen 打开 MCP 管理
- **WHEN** fullscreen 后端渲染 `mcp` surface
- **THEN** 屏幕 SHALL 只显示 MCP 管理页面
- **THEN** 页面 SHALL NOT 显示会话窗口、composer、status line 与「回到底部」控件
- **THEN** 帧长 SHALL 恰好等于终端行数

#### Scenario: handler 不感知后端
- **WHEN** 同一个 `mcp` command session 分别在 inline 与 fullscreen 下渲染
- **THEN** 两个后端 SHALL 消费同一份 surface 数据
- **THEN** command handler SHALL NOT 读取渲染后端或终端尺寸来决定行为

#### Scenario: inline 输出不变
- **WHEN** inline 后端渲染任意视图的 `mcp` surface
- **THEN** 可见输出 SHALL 与迁移前的 `/mcp` 卡片一致
- **THEN** 系统 SHALL NOT 因页面注册改变 inline 的边框、8 行正文上限或提示

### Requirement: 页面外壳、层级副标题与状态行
页面 SHALL 在固定行号上依次给出标题、上分隔线、层级副标题、空行、栏头、主体、下分隔线、状态行与末行键位提示；页面首行 SHALL 是标题，SHALL NOT 渲染页眉、产品名或标题之前的空行。标题 SHALL 直接使用 surface 提供的层级标题，SHALL NOT 解析或重写该字符串；草稿存在未保存改动时 SHALL 在右侧追加未保存提示，放不下时整块让位给标题。副标题 SHALL 由渲染层按 surface 的 canonical 取值生成：总览给出 server 数量与全局开关，server 层给出「草稿 transport · 当前运行」的运行态，集合子视图给出该段的编辑语义，清单层给出只读边界，错误层给出问题数与草稿保留状态；SHALL NOT 在副标题里重复标题已有的层级名称。状态行 SHALL 按「错误 > 成功反馈 > 诊断」取值，分栏呈现时诊断 SHALL 优先出现在概览右栏；仅当右栏预算连首条诊断都放不下时，状态行 SHALL 补显示首条，SHALL NOT 在同一帧里重复同一条诊断。任一渲染行 SHALL NOT 超出安全渲染宽度。

#### Scenario: 标题与未保存提示
- **WHEN** 页面渲染草稿存在未保存改动的任意层级
- **THEN** 首行 SHALL 显示 surface 提供的层级标题，右侧 SHALL 显示未保存提示
- **THEN** 页面 SHALL NOT 用标题拼接自定义面包屑

#### Scenario: 层级副标题
- **WHEN** 页面渲染总览
- **THEN** 副标题 SHALL 给出 server 数量与 MCP 总开关状态
- **WHEN** 页面渲染 server 层
- **THEN** 副标题 SHALL 给出草稿 transport 与当前运行态

#### Scenario: 状态行优先级
- **WHEN** 同一视图同时存在错误、成功反馈与诊断
- **THEN** 状态行 SHALL 显示错误
- **WHEN** 只有成功反馈
- **THEN** 状态行 SHALL 显示成功反馈

#### Scenario: 诊断不随布局消失
- **WHEN** 分栏右栏因预算不足连首条诊断都没显示
- **THEN** 状态行 SHALL 显示首条诊断
- **WHEN** 右栏已显示首条诊断（其余诊断可能仍在「还有 N 行」之外）
- **THEN** 状态行 SHALL NOT 重复该诊断

### Requirement: 总览的主从双栏与运行事实右栏
总览 SHALL 在正文宽度足够时左右分栏：左栏为开关与 server 窗口及栏头（含 server 焦点位置），右栏为当前焦点 server 的运行事实（名称、运行态、transport、三类计数、只读工具数、capabilities 与诊断）；右栏内容 SHALL 来自 surface 携带的 canonical 摘要，SHALL NOT 由渲染层重新读取配置或连接 server。焦点落在全局开关或动作行时右栏 SHALL 留白，SHALL NOT 展示其他 server 的事实。右栏 SHALL 按主体可用高度铺满，SHALL NOT 被左栏条目数截断：左栏只有两三行时右栏仍要显示计数、能力与诊断。分栏所需的最小正文宽度 SHALL 与 `/agents` 页面共用同一份推导（正文 87 列）。安全宽度不足时主体 SHALL 改为单栏列表，行尾恢复条目自带的次级说明；两种布局 SHALL 使用相同的条目集合与领域选中标识，并在终端 resize 后保持焦点与草稿。

#### Scenario: 宽屏主从分栏
- **WHEN** 总览在满足分栏断点的终端渲染
- **THEN** 左栏 SHALL 显示开关与 server 窗口、焦点位置
- **THEN** 右栏 SHALL 显示焦点 server 的运行态与清单计数
- **THEN** 栏头与主体之间 SHALL 空一行

#### Scenario: 窄屏单栏
- **WHEN** 总览在低于分栏断点的终端渲染
- **THEN** 主体 SHALL 只显示列表，且 SHALL NOT 出现分栏竖线
- **THEN** 条目行尾 SHALL 显示 transport 与计数摘要

#### Scenario: 右栏铺满主体高度
- **WHEN** 总览左栏只有全局开关、一个 server 与保存动作
- **THEN** 右栏 SHALL 继续显示计数、只读工具数与 capabilities，以及可见范围内的诊断
- **THEN** 右栏行数 SHALL 由主体高度决定，而不是由左栏条目数决定

#### Scenario: 焦点落在动作行
- **WHEN** 总览焦点移动到全局开关、新增或保存动作行
- **THEN** 右栏 SHALL 留白
- **THEN** 页面 SHALL NOT 显示上一次选中 server 的事实

### Requirement: server 表单、集合子视图与真实光标
server 表单与集合子视图 SHALL 以单栏定宽标签列呈现：标签列宽 SHALL 随正文宽度收敛在固定上下限之间，值列 SHALL 在剩余宽度内贴右，与动作行提示落在同一条右边线上，超宽值只在值列预算内截断。行内编辑态 SHALL 返回真实终端光标，光标列 SHALL 等于「页边距 + 焦点竖条 + 前缀 + 标签列宽 + 间隔 + 值列内前导偏移 + 缓冲内偏移」；缓冲超出值列宽度时 SHALL 从光标向前保留可见字符、丢弃开头并补省略号，光标 SHALL 仍落在可见文本之后。密钥缓冲 SHALL 只投影固定掩码，SHALL NOT 把原文或长度交给布局；空密钥缓冲 SHALL 显示占位说明而不是掩码。编辑态 SHALL NOT 改变按键语义：Enter 提交、Esc 取消、退格只作用于缓冲。

#### Scenario: 标量字段行内编辑
- **WHEN** 用户在 server 表单对 URL、command 或 timeoutMs 发起行内编辑
- **THEN** 页面 SHALL 在该字段值列显示真实光标
- **THEN** 光标 SHALL 位于缓冲末字符之后且不触碰终端末列

#### Scenario: 值与动作提示对齐
- **WHEN** 页面同时渲染事实行与动作行
- **THEN** 事实值与动作提示 SHALL 结束于同一条右边线
- **THEN** 事实标签 SHALL 保持固定列宽左对齐

#### Scenario: 掩码编辑
- **WHEN** 用户编辑 env 或 headers 的值
- **THEN** 值列 SHALL 只显示固定数量的掩码字符
- **THEN** 输出 SHALL NOT 包含输入缓冲的原文
- **THEN** 光标位置 SHALL 与缓冲长度无关

#### Scenario: 空密钥缓冲
- **WHEN** 用户进入已有密钥值的编辑态但尚未输入
- **THEN** 值列 SHALL 显示「留空不改动」占位而不是空行

### Requirement: 清单只读详情栏、窗口化与问题列表
清单视图 SHALL 复用总览的分栏骨架：左栏为清单条目与焦点位置，右栏为当前焦点条目的只读明细；右栏 SHALL NOT 提供下钻、执行或复制动作，因此 SHALL NOT 新增清单详情层级。任意层级的条目集合超出可用行数时 SHALL 用「↑/↓ N 更多」窗口化，SHALL NOT 静默丢弃条目，也 SHALL NOT 沿用 inline 卡片的固定 8 行上限。保存失败视图 SHALL 按声明顺序编号呈现问题，按正文宽度折行，超出可用行数时末行 SHALL 标注剩余行数。视图条目集合为空时 SHALL 在主体首行显示空状态说明（`emptyLines` 或兜底文案），SHALL NOT 只显示栏头与空白正文；空集合的栏头 SHALL NOT 显示位置标签。确认视图 SHALL 在当前焦点动作行标注「当前选择」，由渲染层按选中态派生。

#### Scenario: 清单右栏
- **WHEN** 清单在满足分栏断点的终端渲染
- **THEN** 右栏 SHALL 显示焦点条目的只读明细
- **THEN** 左栏条目行尾 SHALL NOT 重复同一串明细

#### Scenario: 空集合视图
- **WHEN** 清单视图的条目集合为空
- **THEN** 主体首行 SHALL 显示空状态说明
- **THEN** 栏头 SHALL NOT 显示 `1 / 0` 这类位置标签

#### Scenario: 长列表窗口化
- **WHEN** 条目数量超过主体可用行数
- **THEN** 页面 SHALL 显示包含当前焦点的窗口
- **THEN** 窗口两侧 SHALL 以「↑/↓ N 更多」标注被省略的条目数量

#### Scenario: 保存失败的问题列表
- **WHEN** 保存失败的问题条数或单条长度超过主体可用行数
- **THEN** 问题 SHALL 按序号逐条呈现并按宽度折行
- **THEN** 末行 SHALL 标注还有多少行未显示

### Requirement: 页面预算、极小终端与键位提示
页面主体高度 SHALL 与 `pageSurfaceBodyHeight()` 使用同一份推导：总览与清单因栏头与栏头下空行各让一行，其余层级不再让行；页面 SHALL NOT 产生滚动上界。安全宽度或行数低于页面下限时 SHALL 退化为单行尺寸提示并保留 `Esc` 可用。键位提示 SHALL 继续来自 `surfaceHint(surface)` 的 `mcp` 分支，页面只做安全宽度裁剪与弱化着色，SHALL NOT 复制 demo 的键位文案。页面 SHALL NOT 发布点击候选或滚轮区域，鼠标交互开启时 SHALL 仍只有键盘。

#### Scenario: 主体高度与预算同源
- **WHEN** 同一份 `mcp` surface 分别用于页面渲染与视图端口预算
- **THEN** 两者 SHALL 得到同一个主体高度
- **THEN** 页面 SHALL NOT 产生非零滚动上界

#### Scenario: 极小终端
- **WHEN** 终端低于页面下限
- **THEN** 页面 SHALL 只显示一行尺寸提示
- **THEN** 其余行 SHALL 留白

#### Scenario: 键位提示来源
- **WHEN** 页面渲染任意视图
- **THEN** 末行 SHALL 显示 `surfaceHint` 对该视图给出的提示
- **THEN** 提示 SHALL 在正文宽度内裁剪

