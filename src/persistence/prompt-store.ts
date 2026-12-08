import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import type {
  UserPrompt,
  UserPromptDraftIssue,
  UserPromptMutationResult,
  UserPromptReadResult,
  UserPromptSaveInput
} from '../types/prompt';

// 预设提示词的书写规则与 JSON 存储放在一起：名称形态决定文件名以外的一切，
// 而「能不能落盘」和「焦点落在哪个字段」必须读同一份校验。

const PROMPT_FILE_NAME = 'prompts.json';
const PROMPT_FILE_VERSION = 1;
const PROMPT_NAME_MAX_LENGTH = 32;
const PROMPT_DESCRIPTION_MAX_LENGTH = 120;
const PROMPT_BODY_MAX_LENGTH = 20_000;
// Kebab-case：内置命令、MCP prompt 命令名与 skill 名都落在这个形态里，补全阶段不需要额外转义。
const PROMPT_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;

/** 名称允许用户带前导 `/`：从命令文本复制粘贴时不必手工删掉它。 */
function normalizePromptName(value: unknown): string {
  return String(value ?? '').trim().replace(/^\/+/u, '').trim();
}

function normalizePromptBody(value: unknown): string {
  return String(value ?? '').replace(/\r\n?/gu, '\n').trim();
}

/** 描述是单行说明：折行、制表与连续空白都压成一个空格。 */
function normalizePromptDescription(value: unknown): string {
  return String(value ?? '').replace(/\s+/gu, ' ').trim();
}

/**
 * 校验单条草稿的格式与长度；调用方负责补上「与保留名称冲突」这类需要外部上下文的判断。
 *
 * 校验顺序固定为名称 → 描述 → 正文，使面板总把焦点落在第一个需要修正的字段。
 */
function validatePromptDraft(
  draft: {body: string; description?: string; name: string}
): UserPromptDraftIssue | null {
  const name = normalizePromptName(draft.name);
  const body = normalizePromptBody(draft.body);
  const description = normalizePromptDescription(draft.description);

  if (name === '') {
    return {field: 'name', message: '请填写调用命令'};
  }

  if (!PROMPT_NAME_PATTERN.test(name)) {
    return {field: 'name', message: '调用命令仅限小写字母、数字和单个连字符'};
  }

  if (name.length > PROMPT_NAME_MAX_LENGTH) {
    return {field: 'name', message: `调用命令最多 ${PROMPT_NAME_MAX_LENGTH} 个字符`};
  }

  if (description.length > PROMPT_DESCRIPTION_MAX_LENGTH) {
    return {field: 'description', message: `描述最多 ${PROMPT_DESCRIPTION_MAX_LENGTH} 个字符`};
  }

  if (body === '') {
    return {field: 'body', message: '请填写正文'};
  }

  if (body.length > PROMPT_BODY_MAX_LENGTH) {
    return {field: 'body', message: `正文最多 ${PROMPT_BODY_MAX_LENGTH} 个字符`};
  }

  return null;
}

type PromptStoreOptions = {
  getNow?: () => Date; // 时间戳来源，测试注入固定时钟。
  readFile?: typeof fs.readFileSync; // 读取边界；测试用它模拟一次性的 I/O 失败。
  rename?: typeof fs.renameSync; // 原子替换边界；测试用它模拟替换失败。
  storagePath?: string; // 直接指定预设文件路径，缺省 `~/.echo/prompts.json`。
  writeFile?: typeof fs.writeFileSync; // 写入边界；测试用它模拟磁盘写失败。
};

type PromptStore = {
  read: () => UserPromptReadResult;
  remove: (name: string) => UserPromptMutationResult;
  save: (input: UserPromptSaveInput) => UserPromptMutationResult;
};

type PromptFile = {
  prompts: UserPrompt[]; // 文件顺序即列表顺序。
  version: number;
};

function getDefaultUserPromptPath(): string {
  return path.join(os.homedir(), '.echo', PROMPT_FILE_NAME);
}

/**
 * 创建预设存储。
 *
 * 读取带签名缓存：补全清单在每次渲染时都会求值，不能每帧都读盘解析；签名取文件的
 * inode、mtime 与大小，签名变化即视为外部改动。保存与删除成功后显式失效，因为同一秒内
 * 的两次写入可能得到相同的 mtime。
 *
 * 只缓存成功结果：文件暂时不可读（权限、句柄占用）属于可恢复状态，签名不会因为恢复而
 * 变化，缓存失败会让面板永久停在错误上。
 */
function createPromptStore(options: PromptStoreOptions = {}): PromptStore {
  const targetPath = options.storagePath || getDefaultUserPromptPath();
  const readFile = options.readFile || fs.readFileSync;
  const rename = options.rename || fs.renameSync;
  const writeFile = options.writeFile || fs.writeFileSync;
  let cachedSignature: string | null = null;
  let cachedResult: UserPromptReadResult | null = null;

  /** 把文件当前状态压成缓存键；缺失与不可读各自是稳定取值。 */
  function readSignature(): string {
    try {
      const stats = fs.statSync(targetPath);
      return `${stats.ino}:${stats.mtimeMs}:${stats.size}`;
    } catch (error: unknown) {
      return isNodeErrorCode(error, 'ENOENT') ? 'missing' : 'unreadable';
    }
  }

  function read(): UserPromptReadResult {
    const signature = readSignature();

    if (cachedResult && cachedSignature === signature) {
      return cachedResult;
    }

    const result = readPromptFile(targetPath, readFile);

    if (result.ok) {
      cachedSignature = signature;
      cachedResult = result;
    } else {
      cachedSignature = null;
      cachedResult = null;
    }

    return result;
  }

  function write(prompts: UserPrompt[]): UserPromptMutationResult {
    const file: PromptFile = {version: PROMPT_FILE_VERSION, prompts: prompts.map((prompt) => ({...prompt}))};
    const tempPath = `${targetPath}.tmp-${process.pid}-${Date.now()}`;

    try {
      fs.mkdirSync(path.dirname(targetPath), {recursive: true});
      writeFile(tempPath, `${JSON.stringify(file, null, 2)}\n`, 'utf8');
      rename(tempPath, targetPath);
    } catch (error: unknown) {
      // 临时文件里有完整预设正文：替换失败时尽力清掉，避免留下用户看不到的残留副本。
      try {
        fs.rmSync(tempPath, {force: true});
      } catch {}

      return {ok: false, error: `无法保存预设文件：${formatError(error)}`};
    }

    cachedSignature = null;
    cachedResult = null;
    return {ok: true, prompts: file.prompts};
  }

  function save(input: UserPromptSaveInput): UserPromptMutationResult {
    const current = read();

    // 读取失败时绝不写入：否则会把用户手工编辑的无效文件覆盖成空列表。
    if (!current.ok) {
      return current;
    }

    const name = normalizePromptName(input.name);
    const body = normalizePromptBody(input.body);
    const description = normalizePromptDescription(input.description);
    const previousName = input.previousName === undefined ? undefined : normalizePromptName(input.previousName);
    const index = previousName === undefined
      ? -1
      : current.prompts.findIndex((prompt) => prompt.name === previousName);

    if (previousName !== undefined && index < 0) {
      return {ok: false, error: `要编辑的预设 /${previousName} 不存在`};
    }

    if (current.prompts.some((prompt, promptIndex) => prompt.name === name && promptIndex !== index)) {
      return {ok: false, error: `/${name} 已被另一条预设占用`, field: 'name'};
    }

    const issue = validatePromptDraft({body, description: input.description, name: input.name});

    if (issue) {
      return {ok: false, error: issue.message, field: issue.field};
    }

    const timestamp = (options.getNow || (() => new Date()))().toISOString();
    const prompts = index >= 0
      ? current.prompts.map((prompt, promptIndex) => promptIndex === index
        ? {...prompt, name, description, body, updatedAt: timestamp}
        : prompt)
      : [...current.prompts, {name, description, body, createdAt: timestamp, updatedAt: timestamp}];

    return write(prompts);
  }

  function remove(name: string): UserPromptMutationResult {
    const current = read();

    if (!current.ok) {
      return current;
    }

    const normalizedName = normalizePromptName(name);
    const prompts = current.prompts.filter((prompt) => prompt.name !== normalizedName);

    if (prompts.length === current.prompts.length) {
      return {ok: false, error: `要删除的预设 /${normalizedName} 不存在`};
    }

    return write(prompts);
  }

  return {read, remove, save};
}

/**
 * 读取并校验整份文件。
 *
 * 任何一条无效都会让整次读取失败：静默丢弃坏条目等于替用户删数据，而面板拿不到原因
 * 也无从修复。错误信息带上文件名与条目序号，让用户能直接定位手工编辑的位置。
 */
function readPromptFile(targetPath: string, readFile: typeof fs.readFileSync): UserPromptReadResult {
  let raw: string;

  try {
    raw = readFile(targetPath, 'utf8');
  } catch (error: unknown) {
    if (isNodeErrorCode(error, 'ENOENT')) {
      return {ok: true, prompts: []};
    }

    return {ok: false, error: `无法读取预设文件：${formatError(error)}`};
  }

  try {
    return {ok: true, prompts: parsePromptFile(JSON.parse(raw))};
  } catch (error: unknown) {
    return {ok: false, error: createFormatError(targetPath, error)};
  }
}

/**
 * 格式诊断统一带上文件路径与中文前缀。
 *
 * `JSON.parse` 抛的是英文 `SyntaxError`，只显示它会让用户不知道改哪个文件；
 * 条目错误本身是中文，前缀让「同一个文件里第几条有问题」与「文件在哪」出现在一起。
 */
function createFormatError(filePath: string, error: unknown): string {
  const detail = error instanceof SyntaxError ? `JSON 解析失败：${error.message}` : formatError(error);
  return `预设文件格式错误（${filePath}）：${detail}`;
}

function parsePromptFile(value: unknown): UserPrompt[] {
  if (!isPlainObject(value)) {
    throw new Error('预设文件根节点必须是对象');
  }

  if (value.version !== PROMPT_FILE_VERSION) {
    throw new Error(`预设文件版本必须是 ${PROMPT_FILE_VERSION}`);
  }

  if (!Array.isArray(value.prompts)) {
    throw new Error('预设文件缺少 prompts 数组');
  }

  const prompts = value.prompts.map((prompt, index) => parseUserPrompt(prompt, index));
  const names = new Set(prompts.map((prompt) => prompt.name));

  if (names.size !== prompts.length) {
    throw new Error('预设文件包含重复名称');
  }

  return prompts;
}

function parseUserPrompt(value: unknown, index: number): UserPrompt {
  const label = `预设条目 #${index + 1}`;

  if (!isPlainObject(value)) {
    throw new Error(`${label} 必须是对象`);
  }

  if (typeof value.name !== 'string' || !PROMPT_NAME_PATTERN.test(value.name) || value.name.length > PROMPT_NAME_MAX_LENGTH) {
    throw new Error(`${label} 的 name 必须是 ${PROMPT_NAME_MAX_LENGTH} 个字符以内的 kebab-case 名称`);
  }

  if (typeof value.body !== 'string' || normalizePromptBody(value.body) === '') {
    throw new Error(`${label} 的 body 不能为空`);
  }

  const body = normalizePromptBody(value.body);

  if (body.length > PROMPT_BODY_MAX_LENGTH) {
    throw new Error(`${label} 的 body 超过 ${PROMPT_BODY_MAX_LENGTH} 个字符`);
  }

  if (value.description !== undefined && (typeof value.description !== 'string' || normalizePromptDescription(value.description).length > PROMPT_DESCRIPTION_MAX_LENGTH)) {
    throw new Error(`${label} 的 description 必须是 ${PROMPT_DESCRIPTION_MAX_LENGTH} 个字符以内的字符串`);
  }

  if (typeof value.createdAt !== 'string' || typeof value.updatedAt !== 'string') {
    throw new Error(`${label} 缺少 createdAt 或 updatedAt`);
  }

  const description = normalizePromptDescription(value.description);

  return {
    name: value.name,
    ...(description === '' ? {} : {description}),
    body,
    createdAt: value.createdAt,
    updatedAt: value.updatedAt
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isNodeErrorCode(error: unknown, code: string): boolean {
  return Boolean(error && typeof error === 'object' && 'code' in error && error.code === code);
}

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export {
  PROMPT_FILE_NAME,
  PROMPT_FILE_VERSION,
  createPromptStore,
  getDefaultUserPromptPath,
  normalizePromptBody,
  normalizePromptName,
  validatePromptDraft
};

export type {
  PromptStore,
  PromptStoreOptions
};
