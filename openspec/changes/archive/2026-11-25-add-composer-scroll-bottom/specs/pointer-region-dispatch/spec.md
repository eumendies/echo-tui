## MODIFIED Requirements

### Requirement: 鼠标区域协议与坐标空间
系统 SHALL 用统一的区域描述表达所有可鼠标交互的位置，且 SHALL 只定义两类区域：可点区域（`click`）与可滚区域（`wheel`）。可点区域 SHALL 携带归属处理器身份、可见矩形范围、结构化语义目标与可选的 hover 语义；可滚区域 SHALL 携带归属处理器身份、可见矩形范围与栏位目标。每条区域 SHALL 自带坐标空间标签：`footer` 的行相对 footer（0-based），`screen` 的行是屏幕绝对（1-based）。帧 SHALL 用单个区域列表表达全部区域，SHALL NOT 按坐标空间拆成多个集合。元素身份 SHALL 可由「归属处理器身份 + 语义目标」派生，使同一元素跨帧稳定。区域 SHALL 是可序列化数据，SHALL NOT 携带回调、渲染器实例或应用状态引用。归属身份 SHALL 由知道归属的产出方一次性补齐（footer 组合层在裁剪后盖章，窗口区域由 fullscreen 渲染层给出），帧构造 SHALL NOT 再注入身份、包装语义目标或按坐标空间分组。

#### Scenario: footer 区域沿用相对坐标
- **WHEN** command surface、slash suggestion、choice、file picker 等 footer 内元素产生可点击区域
- **THEN** 其行范围 SHALL 相对 footer 计算，并带 `space: 'footer'` 标签
- **THEN** 渲染层 SHALL NOT 为这些元素计算整屏绝对位置

#### Scenario: 窗口内控件使用绝对坐标
- **WHEN** fullscreen 的会话窗口内产生可交互区域
- **THEN** 其行范围 SHALL 为屏幕绝对 1-based 行，并带 `space: 'screen'` 标签
- **THEN** 系统 SHALL NOT 为其请求终端光标位置定位

#### Scenario: 两类区域共存于同一列表
- **WHEN** 同一帧同时包含 footer 控件与窗口控件
- **THEN** 系统 SHALL 用同一个区域列表表达两者
- **THEN** 命中 SHALL 依据每条区域的 `kind` 与 `space` 标签选择，SHALL NOT 依赖它位于哪个集合

#### Scenario: 区域不含回调
- **WHEN** 渲染层产出区域
- **THEN** 区域 SHALL 只包含种类、坐标空间、身份、范围、语义目标与 hover 语义
- **THEN** 系统 SHALL NOT 通过闭包把业务动作附着在区域上

### Requirement: 命中优先级与重叠规则
系统 SHALL 在 footer 空间与屏幕空间的区域之间保持互不相交的布局前提。同一坐标空间与同一交互种类的区域内 SHALL 以列表顺序表达层级，后写出的区域位于上层，命中时从后向前匹配。滚轮命中的优先级 SHALL 为 footer 空间的滚轮区域先于屏幕空间的滚轮区域。

#### Scenario: 嵌套区域的后写者优先
- **WHEN** 同一屏幕位置上存在同一坐标空间、同一交互种类的两个区域
- **THEN** 系统 SHALL 命中列表中更靠后的区域
- **THEN** 渲染层 SHALL NOT 产出无法确定层级的重复区域

#### Scenario: footer 滚轮区域优先
- **WHEN** 滚轮报告同时落在 footer 空间的滚轮区域与屏幕空间的会话窗口区域
- **THEN** 系统 SHALL 命中 footer 空间的滚轮区域
- **THEN** 会话窗口 SHALL NOT 滚动

#### Scenario: 屏幕空间点击优先
- **WHEN** 鼠标按下同时落在屏幕空间与 footer 空间的点击区域
- **THEN** 系统 SHALL 命中屏幕空间的区域
- **THEN** 系统 SHALL NOT 同时派发 footer 空间的区域
