## MODIFIED Requirements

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
