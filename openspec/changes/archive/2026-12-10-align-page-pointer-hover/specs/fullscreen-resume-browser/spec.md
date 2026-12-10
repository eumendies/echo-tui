## ADDED Requirements

### Requirement: 页面指针与两级点击
fullscreen 的 `/resume` 页面 SHALL 为每个可见会话行发布一个以会话 id 为标识、声明 hover 高亮语义的点击目标：hover SHALL 只改变该行的视觉表现并请求一次重绘，SHALL NOT 改变选中会话、预览内容、滚动偏移或 command session 状态，也 SHALL NOT 请求 preview。点击 SHALL 分两级：点击未选中会话 SHALL 把焦点移回列表、选中该会话、清除过期 notice，并按既有防抖规则请求其 preview；点击当前已选中会话 SHALL 执行与「先选中该会话再按 `Enter`」相同的恢复语义。删除确认、空列表与当前会话删除保护 SHALL NOT 发布会话恢复目标。列表列 SHALL 发布滚轮区域并逐项移动当前会话（含清除过期 notice、重置预览偏移与按防抖规则请求 preview），SHALL NOT 恢复会话；右侧预览滚轮 SHALL NOT 触发选中、恢复或 preview 请求。

#### Scenario: hover 只高亮
- **WHEN** `/resume` 页面显示列表且指针移到一个可见会话行上
- **THEN** 系统 SHALL 只高亮该行并重绘一次
- **THEN** 选中会话、预览内容与预览偏移 SHALL 保持不变，且 SHALL NOT 追加 preview 请求

#### Scenario: 首次点击只选中并请求预览
- **WHEN** 用户左键点击一个当前未选中的可见会话行
- **THEN** 系统 SHALL 把焦点移回列表、选中该会话并清除过期 notice
- **THEN** 系统 SHALL 按既有防抖规则请求该会话的 preview，SHALL NOT 恢复会话或关闭页面

#### Scenario: 再次点击恢复会话
- **WHEN** 用户左键点击当前已选中的可见会话行
- **THEN** 系统 SHALL 执行既有的恢复流程并关闭 `/resume`
- **THEN** 系统 SHALL NOT 恢复窗口外或 stale frame 对应的会话

#### Scenario: 列表滚轮逐项移动
- **WHEN** 用户在列表列区间滚动
- **THEN** 系统 SHALL 选中相邻会话、清除过期 notice、把预览偏移归零并按防抖规则请求其 preview
- **THEN** 系统 SHALL NOT 恢复会话或关闭页面

#### Scenario: 删除确认不发布恢复目标
- **WHEN** 页面处于删除确认状态
- **THEN** 会话行 SHALL NOT 发布可点区域
- **THEN** 点击 SHALL NOT 恢复或删除会话

## MODIFIED Requirements

### Requirement: 预览列内容
页面预览列 SHALL 显示当前选中会话的标题、次要信息（更新时间与消息数）与记录正文；每条记录 SHALL 以角色标记开头并按可用宽度折行，续行 SHALL 保持悬挂缩进，记录之间 SHALL 以空行分隔。内容超出可见高度时，预览 SHALL 在说明行右端显示无计数的方向指示：上方还有未显示内容为 `↑`、下方还有为 `↓`、两侧都有为 `↑↓`。该指示 SHALL NOT 显示行区间、总行数或带计数的「更多」，SHALL NOT 占用正文行，SHALL NOT 让整屏翻页跳过任何记录。加载中、读取失败与无记录三种状态 SHALL 各自显示稳定的中文文案。

#### Scenario: 长记录折行
- **WHEN** 一条记录文本超过预览列宽度
- **THEN** 该记录 SHALL 折行为多行，续行与正文左边界对齐
- **THEN** 任一渲染行 SHALL NOT 超出预览列宽度

#### Scenario: 溢出指示不占正文行
- **WHEN** 预览内容超过一屏
- **THEN** 说明行右端 SHALL 显示对应的方向指示，正文行 SHALL 全部留给记录
- **THEN** 连续按 `PageDown` 翻到最后一屏 SHALL 覆盖全部记录，SHALL NOT 跳过任何一条

#### Scenario: 空预览与失败
- **WHEN** 选中会话没有可预览记录，或预览读取失败
- **THEN** 页面 SHALL 显示对应的中文提示
- **THEN** 系统 SHALL NOT 显示空白正文或伪造记录
