# fullscreen-config-page Specification

## Purpose
定义 fullscreen 后端 `/config` 整屏配置中心的页面外壳、常规分组焦点、模型/工具/外观页、子页面、页面预算与 inline 不回归约束。
## Requirements
### Requirement: 配置页面外壳与四 Tab
fullscreen 后端 SHALL 以整屏页面呈现 `config` surface：页面行占满终端全部行数，SHALL NOT 在同屏保留会话窗口、composer 或 status line。页面 SHALL 在固定行号上给出标题、Tab strip、上分隔线、主体、下分隔线、状态行与末行键位提示；页面首行 SHALL 是标题，SHALL NOT 渲染页眉或标题之前的空行。Tab SHALL 为「常规」「模型与 Provider」「工具」「外观」四个，SHALL NOT 包含独立「沙箱」Tab。任一渲染行 SHALL NOT 超出安全渲染宽度。

#### Scenario: 打开配置页面
- **WHEN** fullscreen 后端打开 `/config`
- **THEN** 屏幕 SHALL 只显示配置页面与四个 Tab
- **THEN** 页面 SHALL NOT 显示会话窗口、composer 与状态栏

#### Scenario: 循环切换 Tab
- **WHEN** 用户在配置页面按 `Tab`
- **THEN** 系统 SHALL 在四个 Tab 间循环切换
- **THEN** 页面与模型子页面的 Tab strip SHALL 保持可见

#### Scenario: 窄终端与矮终端
- **WHEN** 终端列数或行数不足以容纳页面外壳与至少一行主体
- **THEN** 页面 SHALL 退化为单行尺寸提示
- **THEN** `Esc` SHALL 仍能关闭配置中心

### Requirement: 常规页分组与焦点
常规页 SHALL 按语义分组展示设置：左侧分组列表、右侧当前分组字段。分组 SHALL 由 command 层给出，渲染层决定列宽与排版。焦点 SHALL 复用视图态：`focusedPane = list` 表示分组列表，`focusedPane = content` 表示字段区。分组层 `↑↓` SHALL 切换分组并把当前设置行定位到该组首行，`→/Enter` SHALL 进入字段区；字段层 `↑↓` SHALL 在组内移动，`←`/`Esc` SHALL 回到分组层。分组层 `Esc` SHALL 走统一关闭流程（未保存草稿确认）。

#### Scenario: 分组导航
- **WHEN** 用户在分组列表按 `↑` 或 `↓`
- **THEN** 当前分组 SHALL 切换，右侧字段 SHALL 更新为该组字段
- **WHEN** 用户按 `→` 或 `Enter`
- **THEN** 焦点 SHALL 进入字段区第一行

#### Scenario: 字段区返回
- **WHEN** 用户在字段区按 `←` 或 `Esc`
- **THEN** 焦点 SHALL 回到分组列表
- **THEN** 当前字段与草稿 SHALL 保留

#### Scenario: 组内移动
- **WHEN** 用户在字段区按 `↑` 或 `↓`
- **THEN** 焦点 SHALL 在当前分组内移动并停在边界
- **THEN** 系统 SHALL NOT 跨组移动

### Requirement: 常规页内联编辑与入口行
全屏常规页 SHALL NOT 提供历史重绘预算行。常规页的数值型设置（压缩阈值、技能列表上下文占比、slash suggestion 上限）SHALL 支持 Enter 内联编辑：TEXT 追加字符、BACKSPACE 删除、Enter 校验提交、Esc 取消。校验失败 SHALL 保留输入并就地报错。布尔与枚举行 SHALL 沿用 Enter 切换/循环。`状态栏显示项`、`系统提示词`、`沙箱` 行 SHALL 作为入口打开对应子页面，SHALL NOT 在常规字段区内直接修改子域草稿。

#### Scenario: 内联编辑数值
- **WHEN** 用户在压缩阈值行按 Enter
- **THEN** 该行 SHALL 进入内联编辑并接受数字输入
- **WHEN** 用户按 Enter 提交合法值
- **THEN** 常规草稿 SHALL 更新且行 SHALL 退出编辑态

#### Scenario: 非法输入
- **WHEN** 内联编辑提交非法值
- **THEN** 页面 SHALL 就地显示错误
- **THEN** 输入 SHALL 保留供修正，草稿 SHALL NOT 更新

#### Scenario: 入口行打开子页面
- **WHEN** 用户在沙箱行按 Enter
- **THEN** 系统 SHALL 打开沙箱子面板
- **THEN** 常规草稿 SHALL NOT 被修改

### Requirement: 模型页列表与详情同屏
模型页 SHALL 在宽终端同屏显示 Provider 列表与当前 Provider 详情/表单：`list` 模式下右栏为只读详情，`form`、`preset`、`headerList`、`headerDetail`、`modelDetail`、`modelList` 模式下右栏为对应子页面。左栏 SHALL 保持 Provider 选中状态与新增/保存入口。页面 SHALL 复用既有模型编辑状态机的按键语义（`Enter` 打开/执行、`d` 删除、`s` 设默认、`Esc` 逐层返回、内联编辑）。

#### Scenario: 列表态详情
- **WHEN** 用户在 Provider 列表移动选中项
- **THEN** 右侧详情 SHALL 更新为当前 Provider 的只读事实
- **THEN** 系统 SHALL NOT 修改草稿

#### Scenario: 进入表单
- **WHEN** 用户在 Provider 列表按 `→` 或 Enter
- **THEN** 右栏 SHALL 切换为 provider 表单并保留左侧列表
- **THEN** 后续按键 SHALL 由既有模型编辑状态机处理

#### Scenario: 删除与默认模型
- **WHEN** 用户在 provider 或 model 行按 `d`
- **THEN** 系统 SHALL 执行既有删除语义
- **WHEN** 用户在 model 行按 `s`
- **THEN** 系统 SHALL 把该模型设为默认模型

### Requirement: 工具页与外观预览
工具页 SHALL 以列表展示主 Agent 工具开关与显式保存行；Enter/Space 切换开关，保存行写入现有端口。外观页 SHALL 以「主题列表 + 实时预览」呈现：预览 SHALL 使用该主题的 footer/blocks/syntax 颜色渲染示例会话，并包含 boxed composer 与状态栏；SHALL NOT 在渲染期读盘。Enter SHALL 继续立即应用主题并触发既有恢复流程。

#### Scenario: 工具开关
- **WHEN** 用户在工具行按 Enter 或 Space
- **THEN** 草稿的启用状态 SHALL 切换
- **THEN** 保存行 SHALL 仍可显式写入配置

#### Scenario: 预览不应用
- **WHEN** 用户在外观页移动主题选中项
- **THEN** 右侧预览 SHALL 更新为该主题的颜色
- **THEN** 系统 SHALL NOT 修改 `theme.json` 或当前运行主题

#### Scenario: 应用主题
- **WHEN** 用户在外观页按 Enter
- **THEN** 系统 SHALL 持久化主题并应用当前进程主题

### Requirement: 子页面与 Esc 层级
系统提示词、状态栏、沙箱、放弃确认与错误视图 SHALL 在整屏页面呈现，并复用既有状态机。Esc SHALL 按「编辑/确认 → 子页面 → 常规字段 → 分组 → 关闭」逐层返回；Tab 在 menu/read 等允许切页的子页面 SHALL 保持现有语义，在编辑/确认态 SHALL NOT 切页。

#### Scenario: 从子页面返回
- **WHEN** 用户在沙箱子面板按 Esc
- **THEN** 系统 SHALL 回到打开前的 Tab 与分组
- **THEN** 沙箱草稿 SHALL 保留

#### Scenario: 未保存关闭
- **WHEN** 任一 Tab（含常规 Tab 内的沙箱子面板）存在未保存草稿且用户试图关闭配置中心
- **THEN** 系统 SHALL 显示统一放弃确认并列出草稿所在 Tab
- **THEN** 只有确认放弃后系统 SHALL 关闭且不写入配置

### Requirement: 页面预算与滚动同源
配置页的主体高度 SHALL 由终端行数减去页面固定外壳行数得到；系统提示词阅读态的滚动上界 SHALL 使用页面主体高度与同一份投影计算。视图端口 SHALL 使用与页面渲染相同的高度推导，command handler SHALL NOT 读取终端行列数。

#### Scenario: 阅读态滚到底
- **WHEN** 用户在系统提示词阅读态连续按 `PageDown`
- **THEN** 最后一屏 SHALL 停在最后一行
- **THEN** 系统 SHALL NOT 出现越界偏移或空白屏

#### Scenario: 高度变化
- **WHEN** 终端行数变化
- **THEN** 视图端口 SHALL 按新的页面主体高度重新钳制偏移

### Requirement: inline 面板不回归
inline 后端 SHALL 继续以 footer 面板呈现配置中心；Tab strip SHALL 为四个 Tab，常规页 SHALL 增加「沙箱设置」入口行并保留既有沙箱面板。除 Tab strip 与沙箱入口行外，inline 的键盘语义与逐行输出 SHALL 保持不变；surface golden 的差异 SHALL 仅限这些显式变化。

#### Scenario: inline 四 Tab
- **WHEN** inline 后端打开 `/config`
- **THEN** Tab strip SHALL 显示四个 Tab
- **THEN** 常规页 SHALL 可通过「沙箱设置」进入既有沙箱面板

#### Scenario: inline 模型编辑不变
- **WHEN** inline 后端进入模型页
- **THEN** provider/header/model 子页面的按键与输出 SHALL 与变更前一致
