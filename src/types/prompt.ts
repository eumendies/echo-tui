// 用户预设提示词的领域协议：只描述一条预设是什么，以及读写它的结果形态。
// 存储路径、文件格式与缓存策略都属于存储层，handler 只消费这里的结构化结果。

/**
 * 一条用户保存的预设提示词。
 *
 * `name` 同时是调用命令名与身份：文件内唯一，改名的语义就是更换身份。
 */
export type UserPrompt = {
  body: string; // 发送给模型的正文；换行已归一为 `\n`，首尾空白已去除。
  createdAt: string; // 首次保存时间（ISO 8601）。
  description?: string; // 补全候选与管理列表用的单行说明；空值表示未填写。
  name: string; // 调用命令名，不含 `/`：小写字母、数字与单个连字符。
  updatedAt: string; // 最近一次保存时间（ISO 8601）。
};

export type UserPromptReadResult =
  | {ok: true; prompts: UserPrompt[]} // 按文件数组顺序返回；文件缺失属于空列表而非失败。
  | {ok: false; error: string}; // 文件不可读或结构无效；调用方不得用空列表覆盖它。

/** 预设表单的三个字段；校验失败时用它把焦点落回出错字段。 */
export type UserPromptField = 'body' | 'description' | 'name';

export type UserPromptMutationResult =
  | {ok: true; prompts: UserPrompt[]} // 写入成功后磁盘上的完整列表。
  | {ok: false; error: string; field?: UserPromptField}; // 校验或写盘失败；文件保持原样；field 只在字段级错误时给出。

export type UserPromptSaveInput = {
  body: string; // 待保存正文，写入前统一归一并去除首尾空白。
  description?: string; // 选填说明；省略或空白表示清空。
  name: string; // 目标调用命令名。
  previousName?: string; // 改名时被替换的旧名称；缺省表示新增一条。
};

/**
 * 单条草稿的校验结果。
 *
 * `field` 让面板把焦点落回出错字段，因此它必须是表单的真实字段名，而不是错误分类。
 */
export type UserPromptDraftIssue = {
  field: UserPromptField; // 出错字段。
  message: string; // 可直接展示的中文原因。
};
