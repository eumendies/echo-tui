## MODIFIED Requirements

### Requirement: 选区渲染与样式隔离
选区覆盖的可见单元格 SHALL 显示与普通文本可区分的效果。选区 SHALL NOT 破坏行内既有背景与文字属性；离开选区后 SHALL 恢复进入选区前的背景。遮挡型浮层打开时 SHALL NOT 绘制窗口选区高亮；瞬态通知浮层打开时 SHALL 继续绘制窗口选区高亮。超出当前窗口的选区部分 SHALL NOT 绘制。

#### Scenario: 带底色的行保持原背景
- **WHEN** 选区内包含 diff 增删行或代码块文本
- **THEN** 选区块 SHALL 使用选中的可区分效果
- **THEN** 选区块之外的同一行 SHALL 恢复原背景

#### Scenario: 遮挡型浮层打开不显示选区
- **WHEN** 选区存在且模型或推理强度菜单打开
- **THEN** 会话窗口 SHALL NOT 显示选区高亮
- **THEN** 关闭浮层后选区高亮 SHALL 恢复

#### Scenario: 瞬态通知不抑制选区
- **WHEN** 选区存在且瞬时通知正在显示
- **THEN** 会话窗口 SHALL 继续绘制选区高亮
- **THEN** 通知卡片覆盖的区域 SHALL 只覆盖显示，SHALL NOT 清除选区状态

#### Scenario: 滚出窗口的部分不绘制
- **WHEN** 选区起点滚动到窗口上方
- **THEN** 窗口内 SHALL 只绘制仍可见的选区部分
- **THEN** 复制内容 SHALL 仍包含完整选区

### Requirement: 选区复制到系统剪贴板
释放左键且选区非空时，系统 SHALL 把选区纯文本写入系统剪贴板。选中文本 SHALL 按显示列切片，SHALL NOT 输出 ANSI 序列，SHALL NOT 切出半个宽字符；多行选区 SHALL 以 LF 连接并裁掉行尾空白。复制成功 SHALL 以不写入 transcript 的瞬时通知给出可见确认；输出后端不支持瞬时通知时 SHALL 回退为本地 notice 记录。复制失败 SHALL 以瞬时通知报告原因，SHALL NOT 中断会话。

#### Scenario: 多行复制保留文本结构
- **WHEN** 选区跨越多行并包含宽字符与 ANSI 着色
- **THEN** 剪贴板 SHALL 收到按行连接、无 ANSI、无半个宽字符的纯文本
- **THEN** 每行尾部空白 SHALL 被裁掉

#### Scenario: 复制成功有确认
- **WHEN** 选区纯文本成功写入系统剪贴板
- **THEN** 系统 SHALL 以瞬时通知确认复制
- **THEN** 系统 SHALL NOT 追加本地 notice transcript 记录

#### Scenario: 复制失败有提示
- **WHEN** 系统剪贴板命令全部不可用
- **THEN** 系统 SHALL 以瞬时通知显示失败原因
- **THEN** 会话与选区 SHALL 保持可用

#### Scenario: 后端不支持瞬时通知
- **WHEN** 复制成功或失败且当前输出后端不提供瞬时通知投影
- **THEN** 系统 SHALL 以本地 notice 或 error 记录呈现结果
- **THEN** 结果 SHALL 与会话一起持久化
