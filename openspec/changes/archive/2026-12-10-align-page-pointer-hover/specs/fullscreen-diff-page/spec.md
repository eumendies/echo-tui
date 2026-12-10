## MODIFIED Requirements

### Requirement: 页面指针与滚轮
页面 SHALL 按 footer 相对行坐标发布指针区域：每个可见文件行 SHALL 发布一个以文件 path 为标识的点击目标，并声明 hover 高亮语义——hover SHALL 只改变该行的视觉表现，SHALL NOT 改变当前文件、详情内容或滚动偏移。点击 SHALL 分两级：点击未选中文件 SHALL 把焦点移回列表、选中该文件并从详情顶部展示其内容；点击当前已选中文件 SHALL 把焦点交给详情栏（等价于在该栏使用滚轮后的焦点结果），SHALL NOT 关闭页面、SHALL NOT 改变当前文件。分组标题、空行与溢出提示 SHALL NOT 发布点击目标。列表列 SHALL 发布滚轮区域并逐项移动当前文件（选中即把详情回到顶部）。详情可见时 SHALL 发布该栏列区间内的滚轮区域，滚轮 SHALL 滚动详情并把焦点交给详情，SHALL NOT 改变当前文件；窄屏只显示列表时 SHALL NOT 发布该区域。

#### Scenario: hover 不改变当前文件
- **WHEN** 用户在文件列表中划过若干可见文件行
- **THEN** 系统 SHALL 只高亮被悬停行并重绘
- **THEN** 当前文件、详情内容与详情偏移 SHALL 保持不变

#### Scenario: 首次点击选中文件
- **WHEN** 用户点击某个当前未选中的可见文件行
- **THEN** 系统 SHALL 选中该文件、把焦点移到列表并从详情顶部展示其内容
- **THEN** 系统 SHALL NOT 命中分组标题、空行或未显示的文件

#### Scenario: 再次点击把焦点交给详情
- **WHEN** 用户点击当前已选中的可见文件行
- **THEN** 系统 SHALL 把焦点交给详情栏
- **THEN** 当前文件与详情偏移 SHALL 保持不变，页面 SHALL 保持打开

#### Scenario: 列表滚轮移动当前文件
- **WHEN** 用户在文件列表列区间滚动
- **THEN** 系统 SHALL 逐项移动当前文件、把焦点交给列表并从详情顶部展示新文件
- **THEN** 页面 SHALL 保持打开；到达边界时焦点与详情偏移 SHALL 保持不变

#### Scenario: 滚轮只作用于详情
- **WHEN** 用户在详情列区间使用滚轮
- **THEN** 系统 SHALL 滚动详情并聚焦详情
- **THEN** 当前文件 SHALL 保持不变
