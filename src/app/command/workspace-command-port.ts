// 工作目录受控端口：路径解析与目录校验留在这里，handler 只处理用户可见文案。

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import type {CommandHostApp} from '../../types/command';
import type {AppContext} from '../state/app-context';

type WorkspaceCommandPortOptions = {
  appContext: Pick<AppContext, 'getCurrentCwd' | 'switchCwd'>; // 目录读取与切换事务的唯一来源。
  repaint: () => void; // 整屏重建：banner 目录段与历史排版都按新目录重算。
};

/**
 * 创建工作目录端口；`switchTo` 成功且确实发生切换时由端口负责整屏重建。
 */
function createWorkspaceCommandPort(options: WorkspaceCommandPortOptions): CommandHostApp['workspace'] {
  const {appContext, repaint} = options;

  /** 把用户输入解析成绝对路径：只展开开头的 home 简写，其余按当前目录解析。 */
  function resolveTarget(target: string): {path: string} | {error: string} {
    const raw = target.trim();

    if (raw === '~' || raw.startsWith('~/')) {
      return {path: path.resolve(os.homedir(), raw.slice(2))};
    }

    // `~user` 是 shell 特性，这里不支持；当成字面量只会让用户看到"目录不存在：<cwd>/~user"。
    if (raw.startsWith('~')) {
      return {error: `只支持 ~/ 形式的 home 简写：${raw}`};
    }

    return {path: path.resolve(appContext.getCurrentCwd(), raw)};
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

  return {
    getCurrent() {
      return appContext.getCurrentCwd();
    },
    switchTo(target: string) {
      const resolved = resolveTarget(target);

      if ('error' in resolved) {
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

function isNodeErrorCode(error: unknown, code: string): boolean {
  return Boolean(error && typeof error === 'object' && 'code' in error && (error as {code?: unknown}).code === code);
}

export {
  createWorkspaceCommandPort
};

export type {
  WorkspaceCommandPortOptions
};
