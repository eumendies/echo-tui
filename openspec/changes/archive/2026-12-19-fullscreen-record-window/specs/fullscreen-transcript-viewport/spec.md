## MODIFIED Requirements

### Requirement: 视口高度与跟随
每个标签的会话窗口高度 SHALL 等于 `rows` 减去标签栏占用行数与当前 footer 行数，最小为 0。标签栏可见时 SHALL 扣减 1 行；标签栏省略时 SHALL NOT 扣减。存在多个标签时标签栏 SHALL 始终可见，极端矮终端下会话窗口高度 MAY 为 0。主会话、BTW 和子 Agent 独立视图 SHALL 区分跟随和阅读。跟随时新内容自动推进窗口；阅读时以首行内容锚点定位，不以距缓存末尾的行数定位。

#### Scenario: 标签栏占用后的窗口高度
- **WHEN** fullscreen 在 `rows = 24` 的终端上绘制，标签栏占 1 行且 footer 占 6 行
- **THEN** 活动标签的会话窗口高度 SHALL 为 17 行
- **THEN** 帧总行数 SHALL 仍恰好为 24

#### Scenario: 空闲时窗口贴尾
- **WHEN** 会话没有新增内容且视口处于跟随态，内容足以填屏
- **THEN** 窗口最后一行 SHALL 是当前投影最后一行
- **THEN** 窗口 SHALL NOT 留出空白尾行

#### Scenario: 跟随状态下内容推进
- **WHEN** 视口跟随尾部且新增已提交行
- **THEN** 窗口 SHALL 自动显示新的尾部内容
- **THEN** 系统 SHALL NOT 需要用户操作才能看到新内容

#### Scenario: 内容不足一屏
- **WHEN** 当前可展示的内容少于窗口高度
- **THEN** 窗口 SHALL 从首个可展示行开始显示
- **THEN** 余下区域 SHALL 保持为空且 SHALL NOT 重复显示内容

#### Scenario: 多标签矮终端窗口可以为 0
- **WHEN** 存在多个标签且终端高度只够标签栏与 1 行 footer
- **THEN** 会话窗口高度 SHALL 为 0
- **THEN** 标签栏 SHALL 仍可见并可切换标签

#### Scenario: 输入区高度变化
- **WHEN** 任一会话视图的窗口因 composer 或其他 footer 内容从 12 行缩到 7 行再还原，未触发破坏性重建
- **THEN** 阅读态 SHALL 保持首行身份，从底部增减行；跟随态 SHALL 始终展示最新尾部
