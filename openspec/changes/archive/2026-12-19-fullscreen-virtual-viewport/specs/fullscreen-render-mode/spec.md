## MODIFIED Requirements

### Requirement: 提交投影目标与会话窗口映射
fullscreen 模式下，既有条款中「写入 terminal scrollback」的已提交投影 SHALL 解释为「成为应用内可阅读的稳定投影；主会话按窗口取行，独立视图沿用私有行缓冲」。流式稳定前缀、shell 运行期确定行与 transcript record 投影 SHALL 保持既有确定时机、边界与去重语义，仅替换输出目标。尚未提交的流式尾部 SHALL 作为会话流尾部投影：跟随态显示在会话窗口底部，SHALL NOT 固定占据 composer 上方区域；回看态 SHALL NOT 进入会话窗口。系统 SHALL NOT 向宿主终端的原生 scrollback 写入应用内容。

全屏主会话的窗口和展示缓存 SHALL 独立于 inline 历史预算。系统 SHALL 接受远大于缓存容量的单批输入，SHALL NOT 因一次性展开超大数组而失败。

#### Scenario: 流式稳定前缀进入会话投影
- **WHEN** assistant 正文或 reasoning 在 activity tick 上跨越新的稳定边界
- **THEN** 系统 SHALL 让新确定的投影成为可阅读的稳定前缀
- **THEN** 跟随态 pending SHALL 从该边界之后继续展示未提交尾部
- **THEN** 分批追加结果 SHALL 等于同一记录一次完整投影的对应前缀

#### Scenario: shell 输出沿用既有确定语义
- **WHEN** shell 模式命令运行并产生输出
- **THEN** 已确定的命令回显与输出行 SHALL 按既有边界进入稳定投影
- **THEN** 命令结束时的收尾投影 SHALL 与既有 shell record 投影一致

#### Scenario: record 投影与 pending 不重复
- **WHEN** 一个 streaming 段最终落成 assistant record 并追加投影
- **THEN** 该段内容在会话投影中 SHALL NOT 出现重复
- **THEN** 会话窗口 SHALL 在追加后不再显示对应的未提交尾部

#### Scenario: 未提交尾部随会话流滚动
- **WHEN** 视口处于跟随尾部状态且存在 streaming、reasoning、tool 预览或 shell 运行期尾部
- **THEN** 这些行 SHALL 出现在会话窗口最后若干行
- **THEN** composer 与 status line SHALL 保持在屏幕底部，不受尾部行数影响

#### Scenario: 调整 inline 预算不改变全屏投影
- **WHEN** 外部仅将 inline 历史重绘预算由有限值改为“不限”
- **THEN** 系统 SHALL NOT 因此重建全屏窗口、变更容量或移动阅读锚点

#### Scenario: 超大单批提交
- **WHEN** 单批已提交投影的行数远大于展示缓存上限
- **THEN** 系统 SHALL 保持缓存有界，不因驱逐排版结果而使正式记录不可回看
- **THEN** 该批次的追加 SHALL NOT 因数组展开规模而失败

#### Scenario: 回看历史时不显示未提交尾部
- **WHEN** 用户已将视口滚动到较早内容
- **THEN** 会话窗口 SHALL 只显示已提交投影
- **THEN** 系统 SHALL NOT 把未提交尾部插入回看窗口或 footer

### Requirement: destructive 重绘与 owner 切换
fullscreen 后端 SHALL 在列宽变化、行数压缩、主题或显示偏好变化、`/resume`、Undo、BTW 与子 Agent 视图切换以及从独立视图返回主会话时，按当前宽度、主题与当前 owner 的记录集合重建会话投影并整帧重绘。重建 SHALL NOT 复用旧宽度下的行数或窗口切片。重建后视口 SHALL 回到跟随尾部状态。

#### Scenario: 列宽变化重建会话投影
- **WHEN** terminal columns 变化触发恢复
- **THEN** 系统 SHALL 按新宽度重新投影 banner、所选历史、in-flight 投影与 footer
- **THEN** 窗口 SHALL 只包含本次重建结果，SHALL NOT 残留旧宽度折行

#### Scenario: 行数压缩重建帧
- **WHEN** terminal rows 变小
- **THEN** 系统 SHALL 重建帧并按新的窗口高度重新切片
- **THEN** 帧 SHALL NOT 残留超出新高度的旧行

#### Scenario: owner 切换重建投影
- **WHEN** 用户进入或离开 BTW、子 Agent 视图
- **THEN** 系统 SHALL 按目标 owner 的记录集合重建会话投影与 footer
- **THEN** 视口 SHALL 回到跟随尾部状态，SHALL NOT 沿用其他 owner 的定位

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
- **THEN** banner SHALL 位于会话流起始位置
- **THEN** 后续提交内容 SHALL 使 banner 随之上移出窗口，且 SHALL NOT 固定在屏幕顶部

#### Scenario: command surface 不进入会话区
- **WHEN** command surface 处于活跃状态
- **THEN** 该 surface SHALL 仅在 footer 区域呈现
- **THEN** 系统 SHALL NOT 把 surface 内容追加到会话窗口或正文投影
