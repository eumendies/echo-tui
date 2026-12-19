## MODIFIED Requirements

### Requirement: 按完整块从尾部应用行数软预算
以下完整块后缀及其预算场景仅适用于 inline。fullscreen 主会话 SHALL 保留完整展示依赖和可见性规则，但按窗口取得所需行，SHALL NOT 为满足固定行数而预先排版整个后缀。

inline SHALL 在既有可见性过滤和完整块分组之后，从最新块向前按需排版，累计当前宽度和主题下的实际历史行数；有限预算达到后 SHALL 停止排版更早块，并按原顺序输出选中的连续块后缀。若外层折叠结果依赖较早过程栏展示正文，系统 SHALL 将该过程栏至结果的连续驻留块区间作为不可分选择单元，重叠依赖区间 SHALL 合并。预算 SHALL 计入块自身的空行，SHALL NOT 计入 banner、压缩/预算提示、in-flight/shell 投影或 footer。零预算 SHALL 表示不限。

#### Scenario: 保留跨过预算的完整边界块
- **WHEN** 预算为 1,000 行，最新两个可见块分别有 600 行和 700 行且前方仍有历史
- **THEN** 系统 SHALL 按原顺序输出这两个块共 1,300 行
- **THEN** 系统 SHALL NOT 为凑足 1,000 行切断边界块或排版更早块

#### Scenario: 工具对和子运行分组不被拆开
- **WHEN** 预算边界落在既有工具 call/result 对或连续子 Agent 分组之内
- **THEN** 系统 SHALL 保留整个既有渲染块及其状态、标题和内部顺序
- **THEN** 系统 SHALL NOT 因尾部选择改变并行过程过滤、外层报告压缩或意外中断提示语义

#### Scenario: 最新单块超过预算
- **WHEN** 最新可见块自身为 5,000 行且预算为 1,000 行
- **THEN** 系统 SHALL 完整输出该块并停止向前选择
- **THEN** 系统 SHALL NOT 声称最终行数受 1,000 行硬限制，也 SHALL NOT 修改或截断该块正文

#### Scenario: 折叠外层结果依赖过程报告
- **WHEN** 既有投影把单委派的外层工具结果折叠为身份和状态，正文由较早的驻留过程栏提供，且预算边界原本落在两者之间
- **THEN** 系统 SHALL 将依赖的过程栏、外层结果及两者之间的块整体纳入所选后缀，即使这使结果超过预算
- **THEN** 系统 SHALL NOT 只保留折叠状态而丢失对应正文，SHALL NOT 改变原有报告去重语义
- **THEN** 依赖关系 SHALL 仅使用当前驻留记录，不重新加载已压缩历史

#### Scenario: 不足预算或不限
- **WHEN** 所有可见历史行数不足预算，或配置值为零
- **THEN** 历史正文输出 SHALL 与相同宽度、主题、偏好下既有完整活跃投影等价
- **THEN** 系统 SHALL NOT 显示预算省略提示

#### Scenario: 隐藏内容不占预算
- **WHEN** 记录包含 provider-private 内容、关闭显示的 reasoning summary、并行子运行过程或仍由 footer 承载的内部调用
- **THEN** 系统 SHALL 先按既有规则排除这些投影
- **THEN** 它们 SHALL NOT 消耗行数预算或使应显示的近期内容被提前省略

### Requirement: 增量与实时输出不被历史预算裁剪
历史预算 SHALL NOT 限制普通新增记录、流式稳定前缀、in-flight 重投影或 footer pending。系统 SHALL NOT 为维持预算主动清空既有 scrollback，或在普通输入/footer tick 上新增全历史扫描。预算不构成终端 scrollback 总量上限。

#### Scenario: 恢复后继续新增消息
- **WHEN** inline 有限预算恢复后继续追加消息，使终端已有历史超过配置行数
- **THEN** 系统 SHALL 按既有 append 规则显示新增内容，SHALL NOT 为回收旧行主动清屏
- **THEN** 下一次主会话破坏性恢复 SHALL 重新按当前记录选择预算后缀

#### Scenario: 活跃流式响应期间重绘
- **WHEN** assistant、reasoning 或 shell 活动期间触发破坏性重绘
- **THEN** inline 稳定历史 SHALL 应用配置预算，fullscreen 主会话 SHALL 按新窗口和有限预读范围恢复
- **THEN** in-flight 已确定投影与 pending 尾部 SHALL 保持既有边界和去重语义，不被历史预算截去

#### Scenario: 预算不影响预览与 headless
- **WHEN** 系统显示 `/resume`/`/reference` 的候选预览或执行 `--once`
- **THEN** 对应流程 SHALL 保持既有展示和输出范围，不使用主会话历史预算裁剪内容
