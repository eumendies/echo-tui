## REMOVED Requirements

### Requirement: 会话投影与 inline 等价
**Reason**: 该要求描述的是 fullscreen v1 的收敛目标——两种后端 footer 逐行一致。该目标已达成且被回归测试覆盖；后续 fullscreen 会逐面分化 footer、composer 与 status line，逐行等价会直接禁止这些能力。
**Migration**: 由新增的「会话投影原语复用」要求替代：保留 transcript 投影原语的复用与一致性，footer 组合交由 fullscreen 自行决定。

## ADDED Requirements

### Requirement: 会话投影原语复用
fullscreen 后端的会话流 SHALL 复用 inline 使用的同一批渲染原语：banner、transcript block 投影、工具与子 Agent 渲染、Markdown 与 pending preview，使同一记录集合在同一宽度下产生相同的会话窗口内容。footer SHALL NOT 受 inline 输出约束：fullscreen SHALL 自行组合 footer，允许逐面分化文案、布局与控件；复用共享 footer surface 渲染函数属于实现选择，SHALL NOT 作为外部一致性要求。v1 建立的双后端 footer 逐行等价目标在本变更后作废。

#### Scenario: 会话窗口内容一致
- **WHEN** 同一记录集合与同一宽度分别由 inline 与 fullscreen 投影
- **THEN** transcript 投影的逐行内容 SHALL 相同
- **THEN** 差异 SHALL 仅限窗口高度、输出目标与 footer 组合方式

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
