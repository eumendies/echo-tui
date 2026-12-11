## MODIFIED Requirements

### Requirement: 文件选择器预览与可见布局
**inline 后端**的 file picker SHALL 使用 footer transient surface 呈现两栏布局；**fullscreen 后端**的整屏页面版式由 `fullscreen-file-picker` 规定，SHALL NOT 复用本节的 box 宽度、面板高度预算与两栏外壳。两种呈现共用同一份内容约束：左栏 SHALL 展示文件和目录列表，右栏 SHALL 展示当前项 preview；列表 SHALL NOT 显示文件大小；surface SHALL 提供当前目录、已选路径集合、查询与 notice，由呈现方式自行排版。surface 与 command 层 SHALL NOT 携带呈现方式字段。

#### Scenario: 渲染两栏文件选择器
- **WHEN** inline 后端的 file picker surface 可见
- **THEN** TUI SHALL 渲染包含当前路径、已选文件摘要、文件列表、preview 和操作提示的 footer surface
- **THEN** 文件列表 SHALL 不显示文件大小
- **THEN** 文件列表 SHALL 使用不同 marker 区分已选、可选未选和不可选文件

#### Scenario: fullscreen 页面不套用面板规则
- **WHEN** fullscreen 后端呈现 file picker
- **THEN** 系统 SHALL 使用页面自己的外壳行数、页边距与主体高度
- **THEN** 系统 SHALL NOT 为页面套用面板的可用行数预算、box 宽度或固定外壳行数

#### Scenario: 已选文件摘要
- **WHEN** file picker 已选择一个或多个文件
- **THEN** surface SHALL 显示已选文件数量
- **THEN** surface SHALL 显示能够放入当前宽度的已选文件路径摘要
- **THEN** 当已选路径无法完整显示时，surface SHALL 使用 `+N` 或等价方式提示剩余数量

#### Scenario: 文本文件 preview 支持滚动
- **WHEN** file picker 当前项是可预览文本文件
- **THEN** preview SHALL 显示文本文件名、文本类型信息和带行号的内容窗口
- **WHEN** preview focus 激活且用户按 Up 或 Down
- **THEN** preview SHALL 上下滚动内容窗口

#### Scenario: PDF preview 显示提交语义
- **WHEN** file picker 当前项是 PDF 文件
- **THEN** preview SHALL 显示该文件是 PDF
- **THEN** preview SHALL 说明提交时会提取 PDF 文字作为上下文
- **THEN** preview SHALL 说明不支持 OCR 或页面渲染

#### Scenario: 图片 preview 显示附件语义
- **WHEN** file picker 当前项是受支持图片文件
- **THEN** preview SHALL 显示图片无法在终端内预览
- **THEN** preview SHALL 说明选择后会作为图片输入发送给模型

#### Scenario: 其他非文本文件 preview 显示不可用
- **WHEN** file picker 当前项是不支持文件
- **THEN** preview SHALL 显示无法预览
- **THEN** preview SHALL 说明当前仅支持选择文本、PDF 和受支持图片文件

#### Scenario: 两种呈现共用预览投影
- **WHEN** 面板与页面分别渲染同一份 preview 正文
- **THEN** 两者的「正文 → 物理行」折行结果 SHALL 来自同一份实现
- **THEN** 系统 SHALL NOT 在页面渲染器中另写一套折行或行号处理
