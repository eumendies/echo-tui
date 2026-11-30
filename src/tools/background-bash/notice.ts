import {sanitizeTerminalText} from '../../terminal/control-chars';
import {capUtf8Text} from '../tool-handler-utils';

import type {BackgroundTaskView} from '../../types/background-task';
import type {TransientNotice} from '../../types/notice';

/**
 * 把后台任务终态投影为瞬时通知；命令是用户识别任务的依据，终态决定等级与说明。
 */
function createBackgroundTaskNotice(view: BackgroundTaskView): TransientNotice {
  const command = formatCommandSummary(view.command);

  if (view.state === 'exited') {
    const succeeded = view.exitCode === 0;
    return {
      level: succeeded ? 'success' : 'warning',
      text: `${succeeded ? '后台任务完成' : '后台任务结束'} · ${command}`,
      detail: `exit ${view.exitCode === null ? 'unknown' : view.exitCode} · 用 /tasks 查看`
    };
  }

  if (view.state === 'stopped') {
    const userStopped = view.reason === 'user_stop';
    return {
      level: userStopped ? 'info' : 'warning',
      text: `后台任务已停止 · ${command}`,
      detail: `${view.reason ? formatStopReason(view.reason) : '已停止'} · 用 /tasks 查看`
    };
  }

  if (view.state === 'failed') {
    return {
      level: 'error',
      text: `后台任务失败 · ${command}`,
      detail: `${view.reason ? formatStopReason(view.reason) : '执行失败'} · 用 /tasks 查看`
    };
  }

  return {
    level: 'warning',
    text: `后台任务结束 · ${command}`,
    detail: `状态 ${view.state} · 用 /tasks 查看`
  };
}

/** 命令可能含换行或控制字符，通知只展示压成单行后的有界摘要。 */
function formatCommandSummary(command: string): string {
  const summary = capUtf8Text(sanitizeTerminalText(command).replace(/\s+/gu, ' ').trim() || '(未知命令)', 160);
  return `${summary.text}${summary.truncated ? '…' : ''}`;
}

function formatStopReason(reason: string): string {
  switch (reason) {
    case 'user_stop':
      return '用户停止';
    case 'timeout':
      return '超时';
    case 'output_limit':
      return '日志上限';
    case 'session_cleanup':
      return '会话清理';
    case 'app_exit':
      return '退出清理';
    case 'cleanup_timeout':
      return '未能确认停止';
    case 'runtime_error':
      return '运行时故障';
    default:
      return sanitizeTerminalText(reason).replace(/\s+/gu, ' ').trim() || '原因未知';
  }
}

export {
  createBackgroundTaskNotice
};
