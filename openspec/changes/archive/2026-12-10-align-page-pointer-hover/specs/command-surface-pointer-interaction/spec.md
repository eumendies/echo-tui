## MODIFIED Requirements

### Requirement: `/resume` 支持会话 hover 与恢复点击
`/resume` 的当前可见会话行 SHALL 声明 hover 高亮语义：hover SHALL 只改变该行的视觉表现并请求一次重绘，SHALL NOT 改变列表焦点、选中会话、预览内容或滚动偏移，也 SHALL NOT 请求 preview。列表列滚轮 SHALL 返回列表焦点、选中相邻会话、清除过期 notice、重置预览偏移并按既有防抖规则请求 preview，SHALL NOT 恢复会话。

左键点击 SHALL 分两级：点击未选中会话 SHALL 执行与列表滚轮相同的选中与预览刷新，SHALL NOT 恢复会话；点击当前已选中会话 SHALL 执行与先选中该会话后按 `Enter` 相同的恢复语义。删除确认、空列表和当前会话删除保护 SHALL NOT 产生会话恢复 hit region 或改变既有键盘安全语义。右侧预览滚轮 SHALL NOT 触发选中或恢复。

#### Scenario: hover 只高亮
- **WHEN** 用户 hover 一个当前可见会话（包括从右侧滚动后的 preview focus 返回）
- **THEN** 系统 SHALL 只高亮该行并重绘
- **THEN** hover SHALL NOT 回到 list focus、改变选中会话、恢复或删除会话，也 SHALL NOT 请求 preview

#### Scenario: 首次点击只选中并请求预览
- **WHEN** 用户左键点击一个当前未选中的可见会话
- **THEN** 系统 SHALL 回到 list focus、选中该会话、清除过期 notice 并按既有防抖规则请求其 preview
- **THEN** 系统 SHALL NOT 恢复会话或关闭 command session

#### Scenario: 再次点击恢复命中 session
- **WHEN** 用户左键点击当前已选中的可见会话（包括 preview focus）
- **THEN** 系统 SHALL 关闭 `/resume` command session 并恢复该命中会话
- **THEN** 系统 SHALL NOT 恢复窗口外、preview pane 或 stale frame 对应的会话

### Requirement: `/copy` 支持消息 hover 与选择切换点击
`/copy` 的列表条目 SHALL 声明 hover 高亮语义：hover SHALL 只改变该行的视觉表现并请求一次重绘，SHALL NOT 切换 list focus、改变当前消息、勾选集合或预览内容。列表列滚轮 SHALL 逐项移动当前消息、把焦点交给列表并重置 preview scroll，SHALL NOT 改变勾选集合。

左键点击 SHALL 分两级：点击未选中消息 SHALL 选中该消息、把焦点交给列表并重置 preview scroll，SHALL NOT 改变勾选；点击当前已选中消息 SHALL 执行与 `Space` 相同的选择切换。鼠标操作 SHALL NOT 直接写入剪贴板、关闭 `/copy` surface 或触发 Enter 的复制操作。

#### Scenario: hover 只高亮
- **WHEN** 用户 hover 当前可见左侧消息
- **THEN** 系统 SHALL 只高亮该行并重绘
- **THEN** 系统 SHALL NOT 改变 list focus、当前消息或该消息的 selected 状态

#### Scenario: 首次点击只选中
- **WHEN** 用户左键点击当前未选中的可见消息
- **THEN** 系统 SHALL 选中该消息、把焦点交给列表并重置 preview scroll
- **THEN** 系统 SHALL NOT 改变该消息的勾选状态

#### Scenario: 再次点击只切换选择
- **WHEN** 用户左键点击当前已选中的可见消息
- **THEN** 系统 SHALL 切换该消息是否包含在 selectedIds
- **THEN** 系统 SHALL 保持 `/copy` surface 打开，且 SHALL NOT 调用 clipboard 写入

### Requirement: `/diff` 支持文件 hover 与选择点击
`/diff` 的当前可见左侧文件条目 SHALL 声明 hover 高亮语义：hover SHALL 只改变该行的视觉表现并请求一次重绘，SHALL NOT 改变当前文件、list focus 或 detail scroll。列表列滚轮 SHALL 逐项移动当前文件、把焦点交给列表并从 detail 顶部展示其内容。

左键点击 SHALL 分两级：点击未选中文件 SHALL 把该文件设为 selectedIndex、切换为 list focus 并重置 detail scroll；点击当前已选中文件 SHALL 把焦点交给 detail 栏，SHALL NOT 改变当前文件或 detail scroll。点击文件 SHALL NOT 关闭 `/diff`，因为既有 Enter 语义是关闭面板而不是确认文件操作。仅右侧可见 detail 主体的垂直滚轮 SHALL 滚动当前文件详情。右栏 SHALL NOT 因滚轮区域变成可点击的文件列表。

#### Scenario: hover 只高亮
- **WHEN** 用户 hover `/diff` 当前可见左侧文件
- **THEN** 系统 SHALL 只高亮该行并重绘
- **THEN** 系统 SHALL NOT 改变 selectedIndex、detailScroll 或 command session 状态

#### Scenario: 首次点击文件更新 detail
- **WHEN** 用户左键点击当前未选中的可见左侧文件
- **THEN** 系统 SHALL 选择该文件并从 detail 顶部展示其内容
- **THEN** 系统 SHALL 保持 `/diff` command session 打开

#### Scenario: 再次点击把焦点交给 detail
- **WHEN** 用户左键点击当前已选中的可见左侧文件
- **THEN** 系统 SHALL 把焦点交给 detail 栏
- **THEN** 系统 SHALL 保持 selectedIndex 与 detailScroll 不变

#### Scenario: 右栏滚轮仅移动 detail
- **WHEN** 用户在 `/diff` 当前可见右侧 detail 主体滚动
- **THEN** 系统 SHALL 在当前文件可见详情的边界内更新 detailScroll，即使此前处于 list focus
- **THEN** 系统 SHALL 保持 selectedIndex 和 command session 不变
