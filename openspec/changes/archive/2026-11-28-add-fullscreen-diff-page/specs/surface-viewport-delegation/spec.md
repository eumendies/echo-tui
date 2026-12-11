## ADDED Requirements

### Requirement: 呈现布局偏好由视图层持有
command surface 的呈现布局偏好（例如 `/diff` 的 unified / split）SHALL 由视图层持有，与滚动偏移同属会话级视图态。command handler 的 session data 与 surface SHALL NOT 存储该偏好。command handler SHALL 通过受控端口表达切换意图，端口 SHALL 依据当前呈现方式的可用空间决定是否生效，并返回是否发生变化。新 command session SHALL 回到默认偏好；终端宽度不足以容纳偏好布局时渲染 SHALL 回退到可用布局，且 SHALL NOT 丢弃偏好。

#### Scenario: 切换意图不落在 surface
- **WHEN** 用户触发视图布局切换
- **THEN** 系统 SHALL 更新视图层持有的偏好
- **THEN** session data 与 surface SHALL 保持不变
- **THEN** handler SHALL NOT 读取终端行列数或自行判断可用空间

#### Scenario: 可用性门控
- **WHEN** 当前呈现方式没有足够空间容纳偏好布局
- **THEN** 端口 SHALL 拒绝切换并返回未变化
- **THEN** 系统 SHALL NOT 产生多余重绘

#### Scenario: 宽度回退与会话重置
- **WHEN** 终端变窄使偏好布局无法容纳
- **THEN** 渲染 SHALL 使用可用布局，偏好 SHALL 保留
- **WHEN** 新 command session 打开
- **THEN** 视图偏好 SHALL 回到默认值
