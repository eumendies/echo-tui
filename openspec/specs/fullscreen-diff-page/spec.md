# fullscreen-diff-page Specification

## Purpose
TBD - created by archiving change add-fullscreen-diff-page. Update Purpose after archive.
## Requirements
### Requirement: diff 页面外壳与双栏布局
fullscreen 后端 SHALL 以整屏页面呈现 `diff` surface：页面行占满终端全部行数，SHALL NOT 在同屏保留会话窗口、composer、status line 或 footer 首行槽位。页面 SHALL 在固定行号上依次给出页面标题、上分隔线、汇总行、栏头、栏头下空行、主体、下分隔线与末行键位提示；页面首行 SHALL 是标题，SHALL NOT 渲染页眉、产品名行或标题之前的空行。安全渲染宽度足够时主体 SHALL 为左右两栏：左栏文件列表、右栏当前文件详情；不足时 SHALL 只显示焦点栏。任一渲染行 SHALL NOT 超出安全渲染宽度。

#### Scenario: 宽终端同屏两栏
- **WHEN** diff 页面在安全宽度 ≥82 列的终端渲染
- **THEN** 主体 SHALL 同时显示文件列表与当前文件详情，并用一条竖线分隔
- **THEN** 汇总行 SHALL 显示 source 标签、文件数与总新增/删除行数

#### Scenario: 窄终端只显示焦点栏
- **WHEN** diff 页面在安全宽度 <82 列的终端渲染
- **THEN** 页面 SHALL 只显示焦点栏及其栏头

#### Scenario: 首行即标题
- **WHEN** 页面渲染第一行
- **THEN** 该行 SHALL 显示 `surface.title` 的文案
- **THEN** 页面 SHALL NOT 出现产品名行、命令面包屑或标题之前的空行

#### Scenario: 行宽不越界
- **WHEN** 页面在任意宽度下渲染，且文件路径或 diff 行超长
- **THEN** 任一渲染行 SHALL NOT 超出安全渲染宽度
- **THEN** 超宽内容 SHALL 按列宽截断或折行，而不是越界写入

### Requirement: 目录分组文件列表
左栏 SHALL 按文件路径的目录部分分组：每个分组 SHALL 有一行分组标题，组与组之间 SHALL 有一个空行。文件行 SHALL 包含类型字母（修改 `M`、新增 `A`、删除 `D`、重命名 `R`）、文件名与新增/删除行数；当前文件 SHALL 用 `▌` 与焦点背景表达。列表窗口 SHALL 以当前文件为中心，溢出时首/末行 SHALL 换成未显示数量提示；分组标题、空行与提示行 SHALL NOT 成为可选中或可点击的文件。

#### Scenario: 分组与类型字母
- **WHEN** 页面渲染包含多个目录的文件列表
- **THEN** 每个目录 SHALL 只出现一次分组标题
- **THEN** 文件行 SHALL 显示对应类型字母与 `+n −n`

#### Scenario: 列表溢出
- **WHEN** 文件数量超过列表主体高度
- **THEN** 列表 SHALL 在窗口首行或末行显示未显示数量提示
- **THEN** 该提示行 SHALL NOT 发布点击目标

#### Scenario: 选中文件变化
- **WHEN** 用户在列表焦点按下 `↑` / `↓`
- **THEN** 当前文件 SHALL 移动并保持可见
- **THEN** 详情滚动偏移 SHALL 重置到起始位置

### Requirement: 详情投影、视图模式与滚动上界同源
右栏详情 SHALL 使用与 inline 面板同一份「文件 → 物理行」投影：文件名与类型、目录行、空行、hunk 头与 unified/split 行。详情布局 SHALL 由视图态中的 `auto` / `unified` / `split` 偏好决定：`auto` 沿用面板的并排阈值；显式 `split` 在详情列宽不足以并排时 SHALL 回退 unified；宽度恢复后 SHALL 重新按偏好呈现。页面详情可见行数 SHALL 为整屏行数减 10（有 notice 时再减 1）；视图端口 SHALL 使用当前视图模式下的同一份行投影计算上界与一屏行数，command handler SHALL NOT 读取终端行列数或自行计算上界。

#### Scenario: 自动布局
- **WHEN** 视图偏好为 `auto` 且详情列宽足以并排
- **THEN** 详情 SHALL 使用 side-by-side，删除行在 old 侧、新增行在 new 侧
- **WHEN** 详情列宽不足以并排
- **THEN** 详情 SHALL 使用 unified，并用 `+` / `-` 标记增删

#### Scenario: 手动切换模式
- **WHEN** 视图偏好为 `split` 且详情列宽足以并排
- **THEN** 详情 SHALL 使用 side-by-side
- **WHEN** 视图偏好为 `unified`
- **THEN** 详情 SHALL 使用 unified，即使列宽足以并排

#### Scenario: 宽度回退
- **WHEN** 视图偏好为 `split` 但终端变窄到无法并排
- **THEN** 渲染 SHALL 回退为 unified
- **THEN** 视图偏好 SHALL 保留，终端重新变宽后恢复并排

#### Scenario: 模式改变行数后重新钳制
- **WHEN** 用户在 unified 与 split 之间切换导致详情物理行数改变
- **THEN** 视图端口 SHALL 用新模式的投影重新计算上界
- **THEN** 当前偏移 SHALL 被钳制到新上界内

#### Scenario: 分页滚动不越过末行
- **WHEN** 用户在详情焦点连续按 `PageDown`
- **THEN** 最后一屏 SHALL 停在详情末行
- **THEN** 系统 SHALL NOT 出现空白屏或越界偏移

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

### Requirement: notice 让行与极小终端降级
页面 SHALL 在 `surface.notices` 非空时把它们显示在下分隔线之上（多条以分隔符拼接并截断），并让列表与详情各减一行；提示 SHALL NOT 覆盖键位行或下分隔线。当终端列数或行数不足以容纳页面外壳与至少一行主体时，页面 SHALL 退化为单行提示（包含调整终端尺寸的建议与退出键），SHALL NOT 输出越界内容或半截布局；该降级 SHALL 保持 `Esc` 可退出。

#### Scenario: fallback 来源提示
- **WHEN** diff source 为 change history fallback 且存在完整性提示
- **THEN** 页面 SHALL 在下分隔线上方显示该提示
- **THEN** 详情末行 SHALL 随之上移一行

#### Scenario: 终端过小
- **WHEN** 页面渲染时终端列数小于 30 或行数小于 14
- **THEN** 页面 SHALL 只显示一行尺寸提示
- **THEN** 用户按 `Esc` SHALL 仍能关闭该 surface

### Requirement: inline 面板不回归
inline 后端 SHALL 继续以既有 boxed 面板呈现 `diff` surface：文件列表、详情、source、统计与提示的渲染逻辑 SHALL 与本变更前一致，只允许提示行按「可切换视图」补充 `v 视图`。`DiffCommandSurface` SHALL NOT 新增呈现字段，command handler SHALL NOT 感知渲染后端。面板的并排阈值与自动布局 SHALL 保持不变。

#### Scenario: 面板输出稳定
- **WHEN** inline 后端渲染 diff surface
- **THEN** 除提示行外，输出 SHALL 与变更前的面板渲染逐字节一致
- **THEN** 面板的自动并排阈值 SHALL 保持不变

#### Scenario: 面板也支持视图切换
- **WHEN** inline 面板的详情列宽足以并排且用户按下 `v`
- **THEN** 面板 SHALL 在 unified 与 split 之间切换
- **THEN** 视图偏好 SHALL 由视图层持有，不写入 session data 或 surface

