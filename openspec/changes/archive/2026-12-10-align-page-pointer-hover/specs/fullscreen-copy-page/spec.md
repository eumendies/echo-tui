## MODIFIED Requirements

### Requirement: 页面指针与滚轮
页面 SHALL 按 footer 相对行坐标发布指针区域：每个可见消息行 SHALL 发布一个以消息 id 为标识的点击目标，并声明 hover 高亮语义——hover SHALL 只改变该行的视觉表现，SHALL NOT 改变当前消息、勾选集合、预览内容或滚动偏移。点击 SHALL 分两级：点击未选中消息 SHALL 把焦点移回列表、选中该消息并重置预览偏移（与键盘移动当前项同口径），SHALL NOT 改变勾选状态；点击当前已选中消息 SHALL 执行与 `Space` 相同的勾选切换。溢出提示行与空态说明 SHALL NOT 发布点击目标，失效标识 SHALL NOT 改变选择。列表列 SHALL 发布滚轮区域并逐项移动当前消息（重置预览偏移但不改勾选）。预览可见时 SHALL 发布该栏列区间内的滚轮区域，滚轮 SHALL 滚动原文并把焦点交给预览，SHALL NOT 改变当前消息或勾选；窄屏只显示列表时 SHALL NOT 发布该区域。

#### Scenario: hover 不改变当前消息与勾选
- **WHEN** 用户在消息列表中划过若干可见消息行
- **THEN** 系统 SHALL 只高亮被悬停行并重绘
- **THEN** 当前消息、勾选集合与预览内容 SHALL 保持不变

#### Scenario: 首次点击选中消息
- **WHEN** 用户点击某个当前未选中的可见消息行
- **THEN** 系统 SHALL 选中该消息、把焦点移到列表并重置预览偏移
- **THEN** 该消息的勾选状态 SHALL 保持不变
- **THEN** 系统 SHALL NOT 命中栏头、汇总行、提示行或未显示的消息

#### Scenario: 再次点击切换勾选
- **WHEN** 用户点击当前已选中的可见消息行
- **THEN** 系统 SHALL 执行与 `Space` 相同的勾选切换
- **THEN** 页面 SHALL 保持打开，且 SHALL NOT 写入剪贴板

#### Scenario: 列表滚轮移动当前消息
- **WHEN** 用户在消息列表列区间滚动
- **THEN** 系统 SHALL 逐项移动当前消息并重置预览偏移
- **THEN** 勾选集合与剪贴板 SHALL 保持不变

#### Scenario: 滚轮只作用于预览
- **WHEN** 用户在预览列区间使用滚轮
- **THEN** 系统 SHALL 滚动原文并聚焦预览
- **THEN** 当前消息与勾选状态 SHALL 保持不变
- **THEN** 系统 SHALL NOT 写入剪贴板或关闭页面
