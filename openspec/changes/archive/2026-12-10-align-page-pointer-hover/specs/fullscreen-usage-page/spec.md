## MODIFIED Requirements

### Requirement: 页面指针与滚轮
页面 SHALL 按 footer 相对行坐标发布指针区域：每个可见日期行 SHALL 发布一个以日期为标识的点击目标，并声明 hover 高亮语义——hover SHALL 只改变该行的视觉表现，SHALL NOT 改变选中日期、当日模型栏内容、活动栏或滚动偏移。点击 SHALL 分两级：点击未选中日期 SHALL 选中该日期、把焦点移回日期栏并刷新当日模型栏，视图 SHALL 回到日期视图；点击当前已选中日期 SHALL 在日期视图与当日模型视图之间切换，即下钻或收起。失效标识 SHALL NOT 改变选择。日期栏可见时 SHALL 发布该栏列区间内的滚轮区域，滚轮 SHALL 逐天移动选中日期、刷新当日模型栏并把视图带回日期视图，SHALL NOT 下钻。模型栏可见时 SHALL 发布该栏列区间内的滚轮区域，滚轮 SHALL 滚动模型窗口并把焦点交给模型栏，SHALL NOT 改变选中日期；只显示日期栏的窄屏布局 SHALL NOT 发布模型栏区域，反之亦然。

#### Scenario: hover 不改变选中日期
- **WHEN** 用户在日期列表中划过若干可见日期行
- **THEN** 系统 SHALL 只高亮被悬停行并重绘
- **THEN** 选中日期、模型栏内容与活动栏 SHALL 保持不变

#### Scenario: 首次点击选中日期
- **WHEN** 用户点击某个当前未选中的可见日期行
- **THEN** 系统 SHALL 选中该日期、把焦点移到日期栏并刷新当日模型栏
- **THEN** 视图 SHALL 回到日期视图
- **THEN** 系统 SHALL NOT 命中表头、摘要或未显示的日期

#### Scenario: 再次点击切换下钻
- **WHEN** 用户点击当前已选中的可见日期行
- **THEN** 系统 SHALL 在日期视图与当日模型视图之间切换
- **THEN** 选中日期与模型栏数据 SHALL 保持不变

#### Scenario: 日期栏滚轮移动选中日期
- **WHEN** 用户在日期栏列区间滚动
- **THEN** 系统 SHALL 选中相邻日期、刷新当日模型栏并把视图带回日期视图
- **THEN** 系统 SHALL NOT 下钻或关闭页面

#### Scenario: 滚轮只作用于模型栏
- **WHEN** 用户在模型栏列区间使用滚轮
- **THEN** 系统 SHALL 滚动模型窗口
- **THEN** 选中日期 SHALL 保持不变
