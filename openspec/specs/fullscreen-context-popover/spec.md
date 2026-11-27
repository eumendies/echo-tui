# fullscreen-context-popover Specification

## Purpose
TBD - created by archiving change add-fullscreen-context-popover. Update Purpose after archive.
## Requirements
### Requirement: context 用量浮层的内容与几何
fullscreen 模式 SHALL 在用户点击 status line 的 `ctx` 段时打开 context 用量浮层。卡片 SHALL 从安全渲染宽度第 1 列起整行覆盖、从 composer 首行上沿向上铺开，底边 SHALL 紧贴 composer 且 SHALL NOT 覆盖或移动 composer 与 status line。卡片高度 SHALL NOT 超过会话窗口可用行数，SHALL NOT 改变 footer 行数、会话窗口高度、footer 首行的屏幕位置或视口偏移。

卡片 SHALL 展示最近一次真实 provider context usage 的总览：已用 token 与 context window、窗口占用百分比、窗口占用 gauge、剩余容量。卡片 SHALL 同时展示按分类组织的占用明细，顶层分类 SHALL 为系统提示词、工具、消息与推理，Memory 与 Skills SHALL 作为系统提示词的子项展示；系统提示词的展示 token 数 SHALL 等于底层 system、memory 与 skills segment 之和，各分类 token 数之和 SHALL 等于已用 token 数。子项 SHALL NOT 显示可与父项相加的全局百分比。

可用宽度充足时卡片 SHALL 采用左右两栏，左栏为总览、右栏为分类明细；可用宽度不足时 SHALL 改为单栏堆叠，并 SHALL 优先保留总览。

#### Scenario: 宽终端双栏展示
- **WHEN** 终端宽度足以容纳两栏，且 context 用量浮层打开
- **THEN** 卡片 SHALL 在左栏显示百分比、已用/窗口与 gauge，在右栏显示分类明细
- **THEN** 每个非零顶层分类 SHALL 显示颜色标记、名称、token 数与占已用 token 的百分比
- **THEN** System prompt 下 SHALL 显示非零的 Memory 与 Skills 子项

#### Scenario: 窄终端堆叠展示
- **WHEN** 终端宽度不足以容纳两栏，且 context 用量浮层打开
- **THEN** 卡片 SHALL 按总览、gauge、分类明细的顺序单栏堆叠
- **THEN** 行预算允许时 SHALL 继续显示 Memory 与 Skills 子项

#### Scenario: 分类总和等于已用 token
- **WHEN** context 用量浮层展示分类明细
- **THEN** 顶层分类的 token 数之和 SHALL 等于已用 token 数
- **THEN** Memory 与 Skills SHALL NOT 作为独立顶层分类重复计入

#### Scenario: 打开与关闭不改变几何
- **WHEN** context 用量浮层打开或关闭
- **THEN** footer 行数、会话窗口高度与 composer 位置 SHALL 保持不变
- **THEN** 视口偏移 SHALL NOT 改变

### Requirement: 行预算与内容降级
context 用量浮层的高度 SHALL 受会话窗口可用行数与固定上限的较小值约束，并 SHALL 与 status line 列表浮层共用同一份预留规则。空间不足时系统 SHALL 按固定顺序降级：先丢弃上下内边距，再丢弃 Memory 与 Skills 子项，再按分类顺序丢弃顶层明细，再丢弃「用量构成」表头，最后丢弃剩余容量行。已用/窗口摘要行与 gauge SHALL 属于最后保留项。可用行数少于绘制摘要与 gauge 所需的两行时，系统 SHALL NOT 绘制卡片，也 SHALL NOT 发布命中区域。

卡片行宽 SHALL 收敛在安全渲染宽度之内，SHALL NOT 折行或越过终端宽度。

#### Scenario: 矮窗口先丢子项
- **WHEN** 会话窗口行数不足以同时容纳总览、全部顶层明细与子项
- **THEN** 系统 SHALL 先省略 Memory 与 Skills 子项
- **THEN** 卡片的已用/窗口摘要、gauge 与顶层明细 SHALL 保持完整

#### Scenario: 更矮时只保留总览
- **WHEN** 会话窗口行数不足以容纳任何顶层明细
- **THEN** 系统 SHALL 保留已用/窗口摘要与 gauge
- **THEN** 系统 SHALL NOT 越过会话窗口可用行数输出卡片行

#### Scenario: 预算不足时不绘制
- **WHEN** 会话窗口可用行数不足以容纳摘要行与 gauge
- **THEN** 系统 SHALL NOT 绘制 context 用量浮层
- **THEN** 帧 SHALL 仍恰好为终端总行数

#### Scenario: 窄终端行宽收敛
- **WHEN** 终端宽度小于卡片的目标宽度
- **THEN** 卡片行 SHALL 缩减到安全渲染宽度之内
- **THEN** 系统 SHALL NOT 触发终端自动换行

### Requirement: 关闭与指针语义
context 用量浮层打开时，系统 SHALL 发布一条覆盖全屏的遮挡型点击区域（屏幕绝对坐标），SHALL NOT 为该卡片发布可提交元素区域、hover 区域或滚轮区域。点击卡片本体、卡片之外的会话区、composer 或 status line 时，系统 SHALL 关闭该浮层，SHALL NOT 把该点击交给底层控件或会话选区。浮层关闭后，原覆盖区域 SHALL 恢复为打开前的会话内容。

#### Scenario: 点击卡片本体关闭
- **WHEN** context 用量浮层打开且鼠标左键落在卡片矩形内
- **THEN** 系统 SHALL 关闭该浮层
- **THEN** 系统 SHALL NOT 打开其他浮层或改变 composer 内容

#### Scenario: 点击 footer 不穿透
- **WHEN** context 用量浮层打开且鼠标左键落在 composer 或 status line 上
- **THEN** 系统 SHALL 关闭该浮层
- **THEN** 系统 SHALL NOT 把该点击交给 composer、模型段、推理强度段或会话标题段

#### Scenario: 滚轮不滚动会话
- **WHEN** context 用量浮层打开且用户滚动滚轮
- **THEN** 系统 SHALL NOT 改变浮层内容
- **THEN** 系统 SHALL NOT 滚动底层会话或改变视口偏移

#### Scenario: 关闭后恢复会话
- **WHEN** context 用量浮层关闭
- **THEN** 原覆盖区域 SHALL 重新显示与打开前一致的会话内容
- **THEN** 会话降焦 SHALL 解除且输入光标 SHALL 恢复可见

### Requirement: 键盘关闭语义
context 用量浮层打开时，`Esc` SHALL 关闭浮层并消费该事件。其他语义输入事件 SHALL 先关闭浮层，再交回下层消费者处理，SHALL NOT 被浮层吞掉。浮层 SHALL NOT 提供选项导航、提交或翻页语义。

#### Scenario: Esc 关闭
- **WHEN** context 用量浮层打开且用户按下 `Esc`
- **THEN** 系统 SHALL 关闭该浮层
- **THEN** 当前模型、effort、会话与 composer 内容 SHALL 保持不变

#### Scenario: 普通输入透传
- **WHEN** context 用量浮层打开且用户输入普通字符
- **THEN** 系统 SHALL 关闭该浮层
- **THEN** 该字符 SHALL 继续由 composer 处理

#### Scenario: 无导航语义
- **WHEN** context 用量浮层打开且用户按下方向键或回车
- **THEN** 系统 SHALL 关闭该浮层并把该事件交回下层处理
- **THEN** 浮层 SHALL NOT 改变任何内部焦点或提交动作

### Requirement: 与其它浮层和模态的优先级
一帧内系统 SHALL 至多投影一个浮层。context 用量浮层 SHALL 在输入仲裁把它选为当前消费者时才投影；任何接管输入的消费者（工具审批、用户问题、文件选择、自动更新、命令会话、只读子 Agent 视图、模型调节面板、本地提示 surface）活跃时 SHALL NOT 投影该浮层。帧刷新前命中旧浮层区域的点击 SHALL NOT 交给已失效的浮层，也 SHALL NOT 穿透到下层控件。

浮层打开期间助手回合 SHALL 照常运行与重绘；打开或关闭该浮层 SHALL NOT 中断回合、清空 context usage 或追加 transcript 记录。

#### Scenario: 模态接管时省略浮层
- **WHEN** context 用量浮层打开后工具审批或用户问题接管输入
- **THEN** 下一帧 SHALL NOT 绘制 context 用量浮层
- **THEN** 命中旧浮层区域的点击 SHALL NOT 关闭模态或穿透到 footer 控件

#### Scenario: 运行中打开不中断回合
- **WHEN** 助手回合正在进行且用户点击 `ctx` 段
- **THEN** 系统 SHALL 打开 context 用量浮层
- **THEN** 该回合 SHALL 继续运行，status line SHALL 继续刷新

#### Scenario: 浮层不落盘
- **WHEN** context 用量浮层打开后关闭
- **THEN** 系统 SHALL NOT 追加 transcript record 或写入会话 journal

### Requirement: 数据来源与 usage 失效
context 用量浮层的内容 SHALL 来自最近一次真实 provider context usage，SHALL NOT 使用本地实时估算冒充 provider usage。没有 provider context usage 时系统 SHALL NOT 打开该浮层，也 SHALL NOT 为 `ctx` 段发布命中区域。

浮层打开期间系统 SHALL 读取当前 context usage 快照，使新到达的 usage 反映到卡片数字上。usage 在打开后失效（切换模型、清空会话、恢复会话等）时，系统 SHALL 停止投影该浮层并释放输入，SHALL NOT 保留没有内容的浮层状态。

#### Scenario: 无 usage 不打开
- **WHEN** 尚未收到真实 provider context usage
- **THEN** 用户点击 `ctx` 段 SHALL NOT 打开浮层
- **THEN** 系统 SHALL NOT 使用本地估算生成卡片内容

#### Scenario: 新 usage 更新卡片
- **WHEN** 浮层打开期间 provider 返回新的 context usage
- **THEN** 卡片中的已用 token、百分比、gauge 与分类明细 SHALL 更新为新快照
- **THEN** 系统 SHALL NOT 关闭并重新打开浮层

#### Scenario: usage 失效后释放输入
- **WHEN** 浮层打开期间 context usage 被清空
- **THEN** 系统 SHALL NOT 再投影该浮层
- **THEN** 输入 SHALL 回到普通 composer，且 SHALL NOT 出现无内容却占用输入的浮层

