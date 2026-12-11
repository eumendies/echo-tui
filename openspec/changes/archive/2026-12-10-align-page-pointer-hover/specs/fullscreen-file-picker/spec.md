## MODIFIED Requirements

### Requirement: 页面内的指针区域与焦点
页面 SHALL 按 footer 相对行发布指针区域：左栏每个当前可见条目 SHALL 发布一个可点区域并携带该条目的稳定路径标识，并声明 hover 高亮语义——hover SHALL 只改变该行的视觉表现，SHALL NOT 改变当前项、已选路径集合、预览内容或滚动偏移。左栏列区间 SHALL 发布滚轮区域并逐项移动当前条目（重置预览偏移但不改已选路径）。右栏预览正文行区间 SHALL 发布一个滚轮区域且列区间限定在预览列内。点击 SHALL 分两级：点击未选中条目 SHALL 把焦点移回列表、选中该条目并重置预览偏移；点击当前已选中条目 SHALL 沿用既有文件选择器语义——目录进入目录、可选文件切换多选、不可选文件保持打开并提示。SHALL NOT 因鼠标事件插入 mention。

#### Scenario: hover 不改变当前项
- **WHEN** 用户在左栏划过若干可见条目
- **THEN** 系统 SHALL 只高亮被悬停行并重绘
- **THEN** 当前项、已选路径集合与预览内容 SHALL 保持不变

#### Scenario: 首次点击只选中条目
- **WHEN** 用户点击页面左栏一个当前未选中的可见条目
- **THEN** 系统 SHALL 把焦点移回列表、选中该条目并重置预览偏移
- **THEN** 系统 SHALL NOT 进入目录、切换多选或插入 mention
- **THEN** 系统 SHALL NOT 命中装饰行、栏头或未显示的条目

#### Scenario: 再次点击执行既有语义
- **WHEN** 用户点击页面左栏当前已选中的可见条目
- **THEN** 点击目录 SHALL 执行与键盘 `→` 相同的进入语义
- **THEN** 点击可选文件 SHALL 执行与 `Space` 相同的多选切换
- **THEN** 点击不可选文件 SHALL 保持选择器打开并显示既有提示

#### Scenario: 列表滚轮移动当前条目
- **WHEN** 用户在左栏列区间滚动
- **THEN** 系统 SHALL 逐项移动当前条目并重置预览偏移
- **THEN** 已选路径集合与 composer 文本 SHALL 保持不变

#### Scenario: 滚轮只作用于预览列
- **WHEN** 用户在预览列区间使用滚轮
- **THEN** 系统 SHALL 滚动预览正文
- **THEN** 系统 SHALL NOT 改变选中项或已选路径集合

#### Scenario: 窄屏单栏不发布预览区域
- **WHEN** 页面收成单栏且焦点在文件列表
- **THEN** 系统 SHALL NOT 发布预览滚轮区域
