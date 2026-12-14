## MODIFIED Requirements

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
