## MODIFIED Requirements

### Requirement: /resume 页面布局
fullscreen 的 `/resume` SHALL 以整屏页面呈现：首行显示页面标题（command 层已把可恢复会话总数写进标题），第 2 行显示上分隔线，第 3 行显示双栏栏头，倒数第 2 行显示下分隔线，末行显示键位提示，其余行用于双栏主体。页面 SHALL NOT 渲染页眉、产品名行或 `/resume` 面包屑。页边距 SHALL 随安全宽度分档收紧（≥70 列 3 列、≥45 列 2 列、其余 1 列），预览列宽 SHALL 设上限以免超宽终端一行过长。

#### Scenario: 宽终端双栏
- **WHEN** 安全宽度不小于 82 列
- **THEN** 页面 SHALL 左右并排显示会话列表与预览，中间以竖线分隔
- **THEN** 左栏宽度 SHALL 保持在 25 至 39 列之间

#### Scenario: 窄终端单栏
- **WHEN** 安全宽度小于 82 列
- **THEN** 页面 SHALL 只显示当前焦点栏，并允许在列表与预览之间切换
- **THEN** 任一渲染行 SHALL NOT 超出安全渲染宽度

#### Scenario: 首行即标题
- **WHEN** 页面渲染第一行
- **THEN** 该行 SHALL 显示 command 层给出的页面标题
- **THEN** 页面 SHALL NOT 出现产品名行、`/resume` 面包屑或标题之前的空行

#### Scenario: 页边距随宽度收紧
- **WHEN** 安全宽度落在不同档位
- **THEN** 页面左右边距 SHALL 按 3 / 2 / 1 列逐档收紧
- **THEN** 标题 SHALL 在放不下时按安全宽度裁剪，而不是挤压其他固定行
