## MODIFIED Requirements

### Requirement: 视口高度与跟随
每个标签的会话窗口高度 SHALL 等于 `rows` 减去标签栏占用行数与当前 footer 行数，并 SHALL NOT 超过该标签行缓冲行数。标签栏可见时 SHALL 扣减 1 行；标签栏省略时 SHALL NOT 扣减。存在多个标签时标签栏 SHALL 始终可见，极端矮终端下会话窗口高度 MAY 为 0。视口 SHALL 使用距底部偏移表达位置：偏移为 `0` 时跟随尾部，窗口显示最新已提交行；偏移大于 `0` 时显示较早内容。新内容到达且偏移为 `0` 时，窗口 SHALL 自动推进以保持跟随；偏移收缩到 `0` 时系统 SHALL 恢复跟随状态。

#### Scenario: 标签栏占用后的窗口高度
- **WHEN** fullscreen 在 `rows = 24` 的终端上绘制，标签栏占 1 行且 footer 占 6 行
- **THEN** 活动标签的会话窗口高度 SHALL 为 17 行
- **THEN** 帧总行数 SHALL 仍恰好为 24

#### Scenario: 空闲时窗口贴尾
- **WHEN** 会话没有新增内容且视口偏移为 0
- **THEN** 窗口最后一行 SHALL 是行缓冲最后一行
- **THEN** 窗口 SHALL NOT 留出空白尾行

#### Scenario: 跟随状态下内容推进
- **WHEN** 视口偏移为 0 且行缓冲新增已提交行
- **THEN** 窗口 SHALL 自动显示新的尾部内容
- **THEN** 系统 SHALL NOT 需要用户操作才能看到新内容

#### Scenario: 内容不足一屏
- **WHEN** 行缓冲行数小于窗口高度
- **THEN** 窗口 SHALL 从缓冲首行开始显示
- **THEN** 余下区域 SHALL 保持为空且 SHALL NOT 重复显示内容

#### Scenario: 多标签矮终端窗口可以为 0
- **WHEN** 存在多个标签且终端高度只够标签栏与 1 行 footer
- **THEN** 会话窗口高度 SHALL 为 0
- **THEN** 标签栏 SHALL 仍可见并可切换标签

### Requirement: 投影重建与 owner 切换的视口状态
任意一次会话投影重建（resize、主题或显示偏好变化、历史预算变化、`/resume`、Undo、BTW 或子 Agent 视图切换）SHALL 把该标签的视口偏移重置为 `0`。系统 SHALL NOT 在重建后沿用旧偏移，也 SHALL NOT 用重建结果补足旧窗口位置。标签切换本身 SHALL NOT 被视为该标签的投影重建：系统 SHALL 保留目标标签自己的视口偏移、草稿与会话视图。若目标标签自上次激活后终端宽度发生变化且尚未重建，激活时 SHALL 先按新宽度重建该标签视图，并把视口偏移重置为 `0`。

#### Scenario: resize 后回到跟随
- **WHEN** 用户在活动标签中回看历史时终端尺寸发生变化
- **THEN** 系统 SHALL 按新宽度重建该标签的行缓冲
- **THEN** 该标签的视口 SHALL 回到跟随尾部状态

#### Scenario: 切换视图后不沿用偏移
- **WHEN** 用户在回看状态下进入 BTW 或子 Agent 视图，随后返回主会话
- **THEN** 两个 owner 的投影 SHALL 各自重建
- **THEN** 返回后的视口 SHALL 处于跟随尾部状态

#### Scenario: 切换标签保留各自偏移
- **WHEN** 标签 A 在回看态，用户切换到标签 B 后再切回标签 A，且终端宽度未变化
- **THEN** 标签 A 的会话视图与视口偏移 SHALL 保持离开时的状态
- **THEN** 系统 SHALL NOT 为切换标签回放完整历史或重置滚动位置

#### Scenario: 后台标签 resize 后首次激活
- **WHEN** 标签 B 在后台期间终端宽度发生变化，用户随后激活标签 B
- **THEN** 标签 B 的激活首帧 SHALL 使用新宽度重建
- **THEN** 该标签的视口 SHALL 回到跟随尾部状态
