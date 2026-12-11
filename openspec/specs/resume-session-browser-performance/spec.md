# resume-session-browser-performance Specification

## Purpose
TBD - created by archiving change optimize-resume-performance. Update Purpose after archive.
## Requirements
### Requirement: Resume 与 Reference 使用轻量索引打开会话列表
系统 SHALL 使用当前项目 schemaVersion 1 的轻量 session index 构造 `/resume` 与 `/reference` 左侧候选列表，并 SHALL 在 index 条目与 journal 指纹有效时避免读取或 replay 任意候选 journal 正文。候选 SHALL 按 updatedAt 倒序排列，并携带消息数量和 index 中的会话标题；`/reference` SHALL 排除当前 session，两个入口 SHALL 保留现有分页窗口和空状态语义。

`/resume` 与 `/reference` 的左侧列表项 SHALL 只显示会话标题，把整列宽度让给可辨识内容。当前选中项的更新时间与消息条数 SHALL 显示在右栏标题行，格式为 `预览 · 更新时间 · N 条`；宽度不足时右栏标题按现有裁剪策略省略，SHALL NOT 挤占左侧标题列。

#### Scenario: 有效 index 快速打开列表
- **WHEN** 用户打开 `/resume` 且当前项目的所有 journal 都有指纹匹配的有效 index 条目
- **THEN** 系统 SHALL 仅通过 index 和轻量文件状态构造左侧列表
- **THEN** 系统 SHALL NOT 为构造列表读取或 replay 任意 journal 正文

#### Scenario: 有效 index 快速打开引用列表
- **WHEN** 用户打开 `/reference` 且当前项目的所有 journal 都有指纹匹配的有效 index 条目
- **THEN** 系统 SHALL 仅通过 index 和轻量文件状态构造排除当前 session 的左侧列表
- **THEN** 系统 SHALL NOT 为候选标题或列表预览预先读取任意 journal 正文

#### Scenario: 左侧列表项只显示标题
- **WHEN** 用户打开 `/resume` 或 `/reference` 且候选列表非空
- **THEN** 每个列表项 SHALL 只展示该会话的 index 标题
- **THEN** 列表项 SHALL NOT 展示更新时间或消息条数

#### Scenario: 选中项元数据显示在右栏标题
- **WHEN** 用户切换左侧选中项
- **THEN** 右栏标题行 SHALL 展示该选中项的更新时间与消息条数
- **THEN** 右栏标题宽度不足时 SHALL 省略自身内容
- **THEN** 左侧标题列宽度 SHALL NOT 因该元数据变化

#### Scenario: 当前项目没有 session
- **WHEN** 用户打开 `/resume` 且当前项目没有 `.jsonl` session journal
- **THEN** 系统 SHALL 显示现有可关闭空状态
- **THEN** 系统 SHALL NOT 启动预览加载

#### Scenario: 当前项目没有其他可引用 session
- **WHEN** 用户打开 `/reference` 且过滤当前 session 后没有候选
- **THEN** 系统 SHALL 显示现有可关闭空状态
- **THEN** 系统 SHALL NOT 启动预览加载

### Requirement: 选中会话预览按需加载
系统 SHALL 在 `/resume` 或 `/reference` 左侧列表 surface 已可渲染后，仅为当前选中的 session 异步加载右侧预览。预览记录 SHALL 覆盖该最终 session 的全部可见文本记录，记录数量 SHALL NOT 设上限；单条文本 SHALL 保持 500 字符截断，连续 subagent 运行 SHALL 折叠为单条摘要。预览加载 SHALL 使用 journal 的只读最终 replay 状态，并 SHALL NOT 修改当前 transcript、源 journal、当前 journal pointer 或 index 中的列表摘要。预览加载 SHALL 按行读取 journal，SHALL NOT 额外保留完整文件副本（整文件字符串或等量的中间副本），其读取过程的常驻内存 SHALL 由读取缓冲、最大单行解析开销与重放期间的有效状态构成；预览加载 SHALL NOT 保留未参与预览投影的完整 replay records。读取 SHALL NOT 阻塞事件循环，使加载期间的导航、取消与其他输入保持可用。

#### Scenario: 首帧不等待预览
- **WHEN** `/resume` 已从 index 得到非空候选列表
- **THEN** 系统 SHALL 打开带左侧列表和右侧 loading 状态的 surface
- **THEN** 首次 surface 渲染 SHALL NOT 等待选中 journal 完成读取或 replay

#### Scenario: Reference 首帧不等待预览
- **WHEN** `/reference` 已从 index 得到非空候选列表
- **THEN** 系统 SHALL 打开带左侧标题列表和右侧 loading 状态的 surface
- **THEN** 首次 surface 渲染 SHALL NOT 等待选中 journal 完成读取或 replay

#### Scenario: 选中项预览加载成功
- **WHEN** 当前选中 session 的只读 journal replay 成功
- **THEN** 右侧 SHALL 显示覆盖该最终 session 全部可见文本记录的 preview records，记录数量 SHALL NOT 受 20 条上限约束
- **THEN** 被 truncate 移除的 records SHALL NOT 出现在预览中

#### Scenario: 选中项预览加载失败
- **WHEN** 当前选中 session 在按需读取期间无法读取或 replay
- **THEN** 右侧 SHALL 显示稳定的预览失败状态
- **THEN** 左侧其他候选和当前 transcript SHALL 保持不变
- **THEN** 该失败 SHALL NOT 终止进程，也 SHALL NOT 以未捕获异常的形式逃逸到事件循环

#### Scenario: 大 journal 预览的读取内存特征
- **WHEN** 用户选中一个尺寸远大于预览投影结果的 session
- **THEN** 预览加载 SHALL NOT 以整文件为单位读取 journal 内容
- **THEN** 预览加载 SHALL NOT 为投影构造或保留完整文件副本
- **THEN** 读取期间事件循环 SHALL 保持可用：列表移动、Esc 取消与后台响应 SHALL NOT 被整份读取阻塞

### Requirement: 快速导航不触发过期预览
系统 SHALL 对 `/resume` 与 `/reference` 连续列表移动触发的预览请求进行 120ms 短延迟合并，并 SHALL 使用命令 generation、active command 和 session 身份隔离迟到结果。只有仍属于发起预览的 active command session 及当前选中项的结果才能更新右栏。

#### Scenario: 连续移动只加载最终停留项
- **WHEN** 用户在防抖窗口内连续移动经过多个 session
- **THEN** 系统 SHALL 立即更新左侧选中项
- **THEN** 系统 SHALL 只为最终稳定停留的 session 启动预览读取

#### Scenario: 较早请求晚于当前请求完成
- **WHEN** session A 的预览请求启动后用户选择 session B
- **AND** session A 的结果晚于 session B 或当前选择返回
- **THEN** session A 的迟到结果 SHALL NOT 覆盖 session B 的右侧状态

#### Scenario: 关闭后预览完成
- **WHEN** 用户通过 Esc、Enter 或其他生命周期动作关闭 `/resume` 或 `/reference`
- **AND** 此前启动的预览请求随后完成
- **THEN** 迟到结果 SHALL NOT 重新打开或更新任何 command surface

### Requirement: 预览缓存有界且按 journal 指纹失效
系统 SHALL 在 `/resume` 与 `/reference` 之间共享最多 5 个 session 的预览缓存，并 SHALL 使用 cwd、sessionId 与 journal 指纹区分缓存版本。缓存条目 SHALL 携带覆盖全部可见文本记录的 preview records，记录数量 SHALL NOT 以 20 条为界；单条文本 SHALL 保持 500 字符截断。系统 SHALL NOT 把未经预览投影的完整 replay records（含工具协议与 provider-private 原文）保存到 surface、command session data 或预览缓存。

#### Scenario: 重访未变化 session
- **WHEN** 用户重新选中一个已有预览缓存且 journal 指纹未变化的 session
- **THEN** 系统 SHALL 可直接使用缓存显示预览
- **THEN** 系统 SHALL NOT 再次读取该 journal 正文

#### Scenario: journal 已发生变化
- **WHEN** sessionId 相同但 journal size 或 mtime 与缓存 key 不同
- **THEN** 系统 SHALL 将旧缓存视为未命中
- **THEN** 系统 SHALL 重新只读加载当前 journal 预览

#### Scenario: 候选不属于当前 cwd
- **WHEN** 预览请求携带的候选 cwd 与当前 cwd 不一致
- **THEN** 系统 SHALL 拒绝加载或缓存该候选预览

### Requirement: 确认恢复继续验证完整 journal
系统 SHALL 在用户确认选中 session 时通过正式 session load 路径 replay 完整 journal，并只在加载成功后替换当前 transcript。index 或预览缓存 SHALL NOT 作为恢复内容的事实来源。

#### Scenario: 有预览后确认恢复
- **WHEN** 用户在右侧预览已显示后按 Enter
- **THEN** 系统 SHALL 通过正式 loadSession 路径验证并加载选中 journal
- **THEN** 恢复后的 records、状态和 journal reference SHALL 与完整 replay 结果一致

### Requirement: 确认引用继续只读验证完整 journal
系统 SHALL 在用户确认 `/reference` 候选时通过完整只读 session load 路径 replay journal，并只在加载成功后创建 pending 引用。index 标题、右栏预览或预览缓存 SHALL NOT 作为引用正文的事实来源，sourcePath SHALL 根据当前 cwd 与 sessionId 生成。

#### Scenario: 有预览后确认引用
- **WHEN** 用户在 `/reference` 右侧预览已显示后按 Enter
- **THEN** 系统 SHALL 完整只读 replay 选中 journal
- **THEN** pending 引用素材 SHALL 来自完整 replay 结果且当前 transcript SHALL 保持不变

#### Scenario: 引用候选完整加载失败
- **WHEN** 用户确认的引用候选无法通过完整只读 replay 验证
- **THEN** 系统 SHALL 显示稳定的引用失败状态
- **THEN** 系统 SHALL NOT 使用已有右栏预览创建 pending 引用

### Requirement: Resume Surface 在宽终端接近占满可用宽度
系统 SHALL 让 **inline 后端**的 resume 双栏面板在宽终端中使用接近完整的安全宽度，并 SHALL 在窄终端继续遵守最后一列安全边界和左右栏最小可读空间。fullscreen 页面呈现的页边距与列宽规则由 `fullscreen-resume-browser` 规定，SHALL NOT 复用本条的 box 宽度规则。

#### Scenario: 宽终端渲染历史会话浏览器
- **WHEN** inline 后端的 resume 双栏面板终端安全宽度至少为 64 列
- **THEN** box width SHALL 等于安全宽度减去 4 列水平边距
- **THEN** box width SHALL NOT 再受固定 118 列上限限制

#### Scenario: 窄终端渲染历史会话浏览器
- **WHEN** inline 后端的 resume 双栏面板终端安全宽度小于 64 列
- **THEN** renderer SHALL 使用完整安全宽度
- **THEN** 任意渲染行 SHALL NOT 超出终端安全宽度

#### Scenario: 页面呈现不套用 box 规则
- **WHEN** fullscreen 后端以整屏页面呈现 `/resume`
- **THEN** 系统 SHALL 使用页面自己的页边距与列宽规则
- **THEN** 系统 SHALL NOT 为页面套用「安全宽度减 4 列」的 box 宽度

### Requirement: 预览单行投影且面板高度自适应终端
**inline 后端**的 `/resume` 与 `/reference` 右栏预览 SHALL 把每条 preview record 投影为单行摘要：首部 SHALL 携带 role 前缀，正文超出右栏安全宽度时 SHALL 以省略号截断，任一渲染行 SHALL NOT 超出右栏安全宽度。fullscreen 页面呈现的预览 SHALL 按 `fullscreen-resume-browser` 折行展示，不适用单行摘要规则。inline resume 双栏面板 SHALL 依据渲染层传入的可用行数预算自适应终端高度：面板主体高度 SHALL 等于该预算减去固定外壳行数 6，未提供预算时主体 SHALL 保持 8 行。左栏候选窗口 SHALL 由渲染层按同一主体高度以选中项为中心投影，surface SHALL 携带完整候选集合与当前选中项的领域标识。预览偏移 SHALL 由视图层持有，并 SHALL 按与当前呈现方式一致的投影与主体高度钳制上界；command session 数据 SHALL NOT 存储滚动偏移。两种呈现方式的「记录 → 视觉行」投影与上界计算 SHALL 来自同一份实现，SHALL NOT 各自重算。

#### Scenario: 长消息单行截断
- **WHEN** inline 面板的某条 preview record 文本超过右栏安全宽度
- **THEN** 该记录 SHALL 渲染为单行摘要并以省略号截断
- **THEN** 任一渲染行 SHALL NOT 超出右栏安全宽度

#### Scenario: 高终端展开面板
- **WHEN** 终端行数较多且 footer 传入较大的可用行数预算
- **THEN** inline 面板主体高度 SHALL 等于该预算减去固定外壳行数 6
- **THEN** 左栏候选窗口与右栏预览 SHALL 使用相同的主体高度投影

#### Scenario: 未提供高度预算
- **WHEN** inline renderer 被直接调用且未提供可用行数预算
- **THEN** 面板主体高度 SHALL 保持现有 8 行默认值

#### Scenario: 预览滚动到底部
- **WHEN** 用户在预览焦点持续向下滚动，偏移超过最大滚动位置
- **THEN** 视图层 SHALL 将可见窗口钳制在最后一个有效窗口
- **THEN** 预览 SHALL 能逐条遍历全部可见记录，不因按消息条数计算的上界被截断

#### Scenario: 左栏窗口按主体高度投影
- **WHEN** 候选数量超过面板主体高度
- **THEN** 渲染层 SHALL 以选中项为中心投影可见窗口并显示上下更多提示
- **THEN** surface SHALL 携带完整候选集合与当前选中项的领域标识，且 SHALL NOT 携带独立的隐藏数量字段

#### Scenario: 切换选中会话后预览从头展示
- **WHEN** 用户把焦点移到另一个候选会话
- **THEN** 右栏预览滚动偏移 SHALL 重置到起始位置
- **THEN** handler SHALL NOT 自行写入该偏移

#### Scenario: 两种呈现方式共用投影
- **WHEN** 面板与页面分别渲染同一条 preview record
- **THEN** 两者的行数与滚动上界 SHALL 来自同一份投影实现
- **THEN** 系统 SHALL NOT 在渲染器与视图端口各维护一套折行或截断逻辑

### Requirement: Resume 会话浏览器支持确认删除历史会话
系统 SHALL 在非空 `/resume` 会话浏览器中将 `d` 作为当前选中 session 的删除快捷键；该快捷键在列表或预览焦点下都针对同一选中项生效。对于非当前 session，系统 SHALL 在删除前切换至独立确认 surface，展示目标会话的可辨识标题、更新时间及不可恢复提示；确认 surface SHALL 使用 `Enter` 确认和 `Esc` 取消，且确认前不得修改持久化文件、当前 transcript 或会话列表。

#### Scenario: 按 d 打开删除确认
- **WHEN** 用户在 `/resume` 选中一个非当前持久化 session 并按下 `d`
- **THEN** 系统 SHALL 显示该 session 的删除确认 surface
- **THEN** 系统 SHALL NOT 在此时删除 journal、index 条目或 settings sidecar

#### Scenario: 取消删除返回浏览器
- **WHEN** 用户处于 `/resume` 删除确认 surface 并按下 `Esc`
- **THEN** 系统 SHALL 返回原会话浏览器而不删除目标 session
- **THEN** 系统 SHALL 为仍存在的原选中项恢复可用的预览 loading 或已加载状态
- **THEN** 系统 SHALL 恢复进入确认前的焦点与预览滚动位置

#### Scenario: 确认删除后刷新候选
- **WHEN** 用户在 `/resume` 删除确认 surface 按下 `Enter` 且持久化删除成功
- **THEN** 系统 SHALL 从存储重新读取 `/resume` 候选，而非仅修改旧的命令内存数组
- **THEN** 系统 SHALL 将选中索引钳制到仍存在的候选、将焦点设为列表，并仅在存在候选时加载新的选中项预览

#### Scenario: 删除最后一个候选
- **WHEN** 用户确认删除 `/resume` 中最后一个候选且删除成功
- **THEN** 系统 SHALL 显示既有可关闭的“没有可恢复会话”空状态
- **THEN** 系统 SHALL NOT 为不存在的候选启动预览加载

### Requirement: Resume 禁止删除当前正在使用的 session
系统 SHALL 不允许 `/resume` 删除当前 app 正在使用且持有 journal 写入 reference 的持久化 session。用户对该选中项按下 `d` 时，系统 SHALL 保持当前 transcript、journal 和浏览器候选不变，并显示稳定的中文说明；删除端口 SHALL 独立重复执行该保护，不得仅依赖 UI 检查。

#### Scenario: 尝试删除当前 session
- **WHEN** 用户在 `/resume` 选中当前正在使用的持久化 session 并按下 `d`
- **THEN** 系统 SHALL NOT 打开可执行删除的确认 surface
- **THEN** 系统 SHALL 显示当前会话不能删除的说明，且后续追加仍 SHALL 写入原 journal

### Requirement: 删除生命周期隔离异步预览
系统 SHALL 在进入 `/resume` 删除确认、取消确认、删除成功、删除失败或关闭浏览器时使不再适用的预览请求失效。只有仍属于当前 active `/resume` 浏览状态且对应当前选中 session 的预览结果才能更新右栏；已删除 session 的预览缓存 SHALL 被移除。

#### Scenario: 确认期间预览迟到完成
- **WHEN** 用户进入 session A 的删除确认前已启动 session A 或其他 session 的预览请求
- **AND** 该请求在确认 surface 显示后完成
- **THEN** 迟到结果 SHALL NOT 覆盖删除确认 surface 或恢复旧的浏览器状态

#### Scenario: 删除后旧预览迟到完成
- **WHEN** 用户确认删除 session A 并且 session A 的预览请求随后完成
- **THEN** 系统 SHALL NOT 显示 session A 的预览内容
- **THEN** 系统 SHALL NOT 将 session A 写回候选或预览缓存

### Requirement: 删除失败保留可理解的确认上下文
系统 SHALL 在用户确认后无法删除目标 session 时保留或恢复可理解的命令上下文，并以稳定中文文案提示失败、目标已不存在或当前 session 保护原因。系统 SHALL NOT 因删除失败加载、切换或清空当前 transcript，也不得删除其他 session。

#### Scenario: 确认时目标已被外部删除
- **WHEN** 用户打开 session A 的删除确认后，session A journal 在确认前被外部移除
- **AND** 用户按下 `Enter`
- **THEN** 系统 SHALL 提示目标已不存在或删除未完成
- **THEN** 系统 SHALL 保持当前 transcript 不变，并在用户返回浏览器后依据存储重新枚举候选

