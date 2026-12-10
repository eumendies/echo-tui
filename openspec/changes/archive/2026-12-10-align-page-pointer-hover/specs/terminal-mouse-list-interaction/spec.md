## MODIFIED Requirements

### Requirement: 文件选择器支持鼠标列表浏览和选择
file picker SHALL 为左栏当前可见 entry 提供命中区域，并声明 hover 高亮语义：hover SHALL 只改变该行的视觉表现并请求一次重绘，SHALL NOT 改变当前项、已选路径集合或 preview 滚动位置。列表列滚轮 SHALL 逐项移动当前项、把焦点交给列表并重置 preview 滚动位置。

左键点击 SHALL 分两级：点击未选中 entry SHALL 只把当前项切换为该 entry、把焦点交给列表并重置 preview 滚动位置；点击当前已选中 entry SHALL 执行既有语义——目录进入目录、可选择的非目录切换多选状态、不可选择文件保持选择器打开并显示既有反馈。鼠标点击 SHALL NOT 直接插入 mention，mention 插入仍要求既有 Enter 确认。

#### Scenario: hover 文件列表项只高亮
- **WHEN** file picker 可见且鼠标移动到左栏一个当前可见 entry
- **THEN** 系统 SHALL 只高亮该行并重绘
- **THEN** 系统 SHALL NOT 改变当前项、焦点或 preview 滚动位置

#### Scenario: 首次点击只切换当前项
- **WHEN** file picker 可见且用户左键点击一个当前未选中的可见 entry
- **THEN** 系统 SHALL 把 list 设为当前焦点并将该 entry 设为当前项
- **THEN** 系统 SHALL 重置 preview 滚动位置，SHALL NOT 进入目录或改变多选状态

#### Scenario: 再次点击目录进入目录
- **WHEN** file picker 可见且用户左键点击当前已选中的可见目录
- **THEN** 系统 SHALL 执行与键盘 Right 相同的目录进入语义
- **THEN** 系统 SHALL 重置目录浏览所要求的当前项、query 和 preview 滚动状态

#### Scenario: 再次点击可选择文件切换多选
- **WHEN** file picker 可见且用户左键点击当前已选中的可选择非目录文件
- **THEN** 系统 SHALL 执行与键盘 Space 相同的选中状态切换
- **THEN** 系统 SHALL 保持 file picker 打开并更新已选路径摘要

#### Scenario: 文件选择仍须显式插入确认
- **WHEN** 用户通过鼠标改变 file picker 当前项或已选路径集合
- **THEN** 系统 SHALL NOT 仅因鼠标事件替换 composer trigger range 或插入 `@path` mention
- **WHEN** 用户随后按 Enter
- **THEN** 系统 SHALL 保持既有插入已选路径或当前项的语义
