# fullscreen-notice-popover Specification

## Purpose
TBD - created by archiving change add-fullscreen-notice-popover. Update Purpose after archive.
## Requirements
### Requirement: 瞬时通知浮层的几何
fullscreen 模式 SHALL 把瞬时通知投影为贴住会话窗口右下角的卡片。卡片底边 SHALL 对齐会话窗口底部，右边界 SHALL 对齐安全渲染宽度；卡片宽度 SHALL 取固定上限与当前可用宽度的较小值，窄终端 SHALL 缩减到可用宽度之内。卡片高度 SHALL NOT 超过会话窗口行数；空间不足时系统 SHALL 先丢弃内边距、再丢弃说明行、最后按行截断正文，SHALL NOT 删除主行文本或越出安全渲染宽度。会话窗口没有可用行时系统 SHALL NOT 绘制通知。绘制通知 SHALL NOT 改变 footer 行数、会话窗口高度、输入光标位置或视口偏移。

#### Scenario: 右下角卡片
- **WHEN** 会话窗口高度充足且产生一条瞬时通知
- **THEN** 卡片 SHALL 贴住会话窗口底边并右对齐安全渲染宽度
- **THEN** 卡片 SHALL 保留上下内边距把正文与卡片边界分开

#### Scenario: 矮窗口先丢内边距
- **WHEN** 会话窗口行数不足以容纳内边距加正文
- **THEN** 系统 SHALL 丢弃内边距并保留主行文本
- **THEN** 卡片 SHALL NOT 越过会话窗口底边或覆盖 footer

#### Scenario: 窄终端充满可用宽度
- **WHEN** 终端宽度小于卡片宽度上限
- **THEN** 卡片 SHALL 缩减到安全渲染宽度之内
- **THEN** 正文 SHALL 折行显示，SHALL NOT 越过终端宽度

#### Scenario: 没有会话窗口时不绘制
- **WHEN** 会话窗口可用行数为 0
- **THEN** 系统 SHALL NOT 绘制瞬时通知
- **THEN** 帧 SHALL 仍恰好为终端总行数

### Requirement: 瞬时通知浮层的合成与样式
瞬时通知 SHALL 只覆盖卡片的列区间，其左侧列 SHALL 继续显示会话内容。合成时系统 SHALL 把底层会话行截断到卡片起始列之前并补齐到精确列宽，宽字符跨界时 SHALL 整字丢弃并用空格补齐，SHALL NOT 输出半个字；再在复位样式后写入卡片行，使左侧片段的样式不渗入卡片。卡片 SHALL 使用 footer 主题的局部底色，SHALL 用等级对应的强调色绘制左侧竖条，SHALL NOT 绘制等级图标或保留图标列，标题与说明行 SHALL 使用主题文字色并从竖条后同一列开始。进入渲染前文本 SHALL 去除终端控制字符。

#### Scenario: 左侧会话片段保留
- **WHEN** 瞬时通知覆盖会话窗口的右下角
- **THEN** 卡片左侧同一屏幕行 SHALL 显示原本的会话内容
- **THEN** 该片段的颜色与背景 SHALL 与通知未出现时一致

#### Scenario: 宽字符跨界
- **WHEN** 卡片起始列落在某个宽字符的中间
- **THEN** 系统 SHALL 丢弃该宽字符并用空格补齐卡片起始列之前的列
- **THEN** 系统 SHALL NOT 输出半个字符或让卡片左移一列

#### Scenario: 等级决定竖条强调色
- **WHEN** 瞬时通知等级为成功、信息、警告或错误
- **THEN** 卡片竖条 SHALL 使用该等级对应的主题颜色，标题和说明 SHALL 对齐且不含额外的图标列
- **THEN** 卡片底色与标题文字色 SHALL 保持一致，不随等级变化

#### Scenario: 控制字符不进入渲染
- **WHEN** 通知文本包含 ANSI 转义或其它控制字符
- **THEN** 系统 SHALL 在渲染前移除它们
- **THEN** 卡片样式 SHALL NOT 被通知文本改写

### Requirement: 瞬时通知的指针透明与投影边界
瞬时通知浮层 SHALL NOT 发布任何指针区域，SHALL NOT 拦截点击、hover、拖拽或滚轮。通知打开时系统 SHALL 继续发布会话窗口的选区与视口滚轮区域，SHALL 继续绘制选区高亮，SHALL 保持输入光标可见，SHALL NOT 降低会话文字对比度。通知 SHALL NOT 改变行缓冲内容、窗口切片、视口偏移或 footer 光标位置。

#### Scenario: 卡片覆盖区仍可拖选
- **WHEN** 瞬时通知显示且用户在卡片覆盖的屏幕区域按下并拖动
- **THEN** 系统 SHALL 按会话窗口选区处理该手势
- **THEN** 系统 SHALL NOT 把该手势交给通知本身

#### Scenario: 不降焦不隐藏光标
- **WHEN** 瞬时通知显示
- **THEN** 会话文字 SHALL 保持原对比度与底色
- **THEN** 输入光标 SHALL 保持可见并按原位置闪烁

#### Scenario: 不改变几何
- **WHEN** 瞬时通知出现或消失
- **THEN** footer 行数、会话窗口高度与视口偏移 SHALL 保持不变
- **THEN** 已提交的会话行 SHALL NOT 被重写或移动

### Requirement: 瞬时通知与其它浮层和模态的优先级
一帧内系统 SHALL 至多投影一个浮层。遮挡型浮层（模型与推理强度菜单）打开时 SHALL 优先于瞬时通知；任何接管输入的消费者（modal 提示、命令会话、文件选择器、只读子 Agent 视图、模型调节面板、本地提示 surface、斜杠补全等）活跃时 SHALL NOT 投影瞬时通知。瞬时通知的驻留计时 SHALL 在这些状态下暂停，恢复后继续。遮挡型浮层 SHALL 保持既有语义：整行覆盖、降低会话对比度、隐藏光标、拦截指针。瞬时通知 SHALL NOT 获得这些语义。

#### Scenario: 菜单压过通知
- **WHEN** 瞬时通知存在期间打开模型或推理强度菜单
- **THEN** 该帧 SHALL 只绘制菜单
- **THEN** 关闭菜单后系统 SHALL 继续显示剩余时长的通知

#### Scenario: 审批接管时不绘制通知
- **WHEN** 工具审批或用户问题提示接管输入
- **THEN** 系统 SHALL NOT 绘制瞬时通知
- **THEN** 系统 SHALL NOT 因该状态清除通知内容

#### Scenario: 遮挡型浮层语义不变
- **WHEN** 模型或推理强度菜单打开
- **THEN** 菜单 SHALL 继续整行覆盖、降低会话对比度、隐藏输入光标并拦截指针
- **THEN** 瞬时通知的透明语义 SHALL NOT 影响该菜单

