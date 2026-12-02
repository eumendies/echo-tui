// 工作目录受控端口：路径解析与目录校验留在这里，handler 只处理用户可见文案。

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import type {CommandHostApp, CommandWorkspacePathResult} from '../../types/command';
import type {AppContext} from '../state/app-context';

const DIRECTORY_CACHE_TTL_MS = 1000;

type WorkspaceCommandPortOptions = {
  appContext: Pick<AppContext, 'getCurrentCwd' | 'switchCwd'>; // 目录读取与切换事务的唯一来源。
  repaint: () => void; // 整屏重建：banner 目录段与历史排版都按新目录重算。
  now?: () => number; // 目录列表缓存的时钟来源；测试用它推进过期时间。
};

/**
 * 把用户写的路径解析成绝对路径：`~` 与 `~/` 相对 home，其余相对给定基准目录。
 *
 * `/cd` 执行与 `/cd` 参数提示都走这里，两层才不会各自解释一遍 `~`。
 */
function resolveWorkspacePath(raw: string, baseDir: string): CommandWorkspacePathResult {
  const target = raw.trim();

  if (target === '~' || target.startsWith('~/')) {
    return {ok: true, path: path.resolve(os.homedir(), target.slice(2))};
  }

  // `~user` 是 shell 特性，这里不支持；当成字面量只会让用户看到"目录不存在：<cwd>/~user"。
  if (target.startsWith('~')) {
    return {ok: false, error: `只支持 ~/ 形式的 home 简写：${target}`};
  }

  return {ok: true, path: path.resolve(baseDir, target)};
}

/**
 * 创建工作目录端口：切换事务、目录枚举与目录存在判定都收在这里。
 *
 * `switchTo` 成功且确实发生切换时由端口负责整屏重建；目录枚举供参数提示使用，
 * 建议状态每帧都会求值，因此列目录必须缓存，只有换目录或缓存过期才重新读取。
 */
function createWorkspaceCommandPort(options: WorkspaceCommandPortOptions): CommandHostApp['workspace'] {
  const {appContext, repaint} = options;
  const now = options.now || Date.now;
  const directoryCache = new Map<string, {names: string[]; expiresAt: number}>();

  /** 解析绑定当前工作目录的路径；`switchTo` 与参数提示共用同一个实现。 */
  function resolvePath(raw: string): CommandWorkspacePathResult {
    return resolveWorkspacePath(raw, appContext.getCurrentCwd());
  }

  /** 只接受已存在的目录；文件、缺失路径与不可访问路径都折算成可直接展示的中文原因。 */
  function validateDirectory(targetPath: string): string | null {
    try {
      return fs.statSync(targetPath).isDirectory() ? null : `不是目录：${targetPath}`;
    } catch (error: unknown) {
      return isNodeErrorCode(error, 'ENOENT')
        ? `目录不存在：${targetPath}`
        : `无法访问目录：${targetPath}`;
    }
  }

  /**
   * 列出直接子目录并按名称排序；读取失败返回空数组且不写缓存，
   * 避免不可读目录永久停留在"已读取"的状态。
   */
  function listDirectories(absolutePath: string): string[] {
    const current = now();
    const cached = directoryCache.get(absolutePath);

    if (cached && cached.expiresAt > current) {
      return cached.names;
    }

    const names = readDirectoryNames(absolutePath);

    if (!names) {
      directoryCache.delete(absolutePath);
      return [];
    }

    directoryCache.set(absolutePath, {names, expiresAt: current + DIRECTORY_CACHE_TTL_MS});
    return names;
  }

  return {
    getCurrent() {
      return appContext.getCurrentCwd();
    },
    resolvePath,
    listDirectories,
    isDirectory: isExistingDirectory,
    switchTo(target: string) {
      const resolved = resolvePath(target);

      if (!resolved.ok) {
        return {ok: false, error: resolved.error};
      }

      const targetPath = resolved.path;
      const invalidReason = validateDirectory(targetPath);

      if (invalidReason) {
        return {ok: false, error: invalidReason};
      }

      const result = appContext.switchCwd(targetPath);

      if (result.ok && result.changed) {
        repaint();
      }

      return result;
    }
  };
}

function readDirectoryNames(absolutePath: string): string[] | null {
  try {
    return fs.readdirSync(absolutePath, {withFileTypes: true})
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort((left, right) => left.localeCompare(right));
  } catch {
    return null;
  }
}

function isExistingDirectory(absolutePath: string): boolean {
  try {
    return fs.statSync(absolutePath).isDirectory();
  } catch {
    return false;
  }
}

function isNodeErrorCode(error: unknown, code: string): boolean {
  return Boolean(error && typeof error === 'object' && 'code' in error && (error as {code?: unknown}).code === code);
}

export {
  createWorkspaceCommandPort,
  resolveWorkspacePath
};

export type {
  WorkspaceCommandPortOptions
};
