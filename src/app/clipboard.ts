import {spawn} from 'node:child_process';
import {platform} from 'node:os';

import type {ClipboardWriteResult} from '../types/command';

type ClipboardCommand = {
  args: string[];
  command: string;
};

type ClipboardWriteOptions = {
  writeSequence?: (sequence: string) => boolean; // 终端通道出口；缺省视为终端不可用。
};

/**
 * OSC 52 序列的保守长度上限。
 *
 * 整条序列要 base64，各终端与 tmux 的上限差异很大且超限时通常静默截断；
 * 超限宁可不发也不截断，避免用户粘到残缺内容。
 */
const MAX_OSC52_SEQUENCE_BYTES = 100_000;
const OSC52_CHANNEL = 'c';

/**
 * 把文本编码成 OSC 52 写入序列：`ESC ] 52 ; c ; <base64> ST`。
 *
 * 终端在**它自己所在机器**上写剪贴板，因此该序列能穿透 SSH 与容器；
 * 不支持的终端会按规范忽略未知 OSC，无需探测。
 */
function encodeOsc52Copy(text: string): string {
  return `\x1b]52;${OSC52_CHANNEL};${Buffer.from(text, 'utf8').toString('base64')}\x1b\\`;
}

/**
 * 把文本写入剪贴板：命令优先，失败后改用终端 OSC 52。
 *
 * 命令通道有退出码可确认，OSC 52 只能确认序列已发出，因此顺序不可颠倒。
 * 不做终端能力探测或写后读回：主流终端禁止读剪贴板，回读在远端还会读到本地内容。
 *
 * @returns 成功与否的结构化结果；两条通道都不可用时返回可展示的失败原因。
 */
async function writeClipboardText(text: string, options: ClipboardWriteOptions = {}): Promise<ClipboardWriteResult> {
  const failures: string[] = [];

  for (const command of getClipboardCommands(platform())) {
    const result = await runClipboardCommand(command, text);

    if (result.ok) {
      return result;
    }

    failures.push(result.error);
  }

  const commandError = failures.length > 0
    ? `未找到可用的剪贴板命令：${failures.join('；')}`
    : '未找到可用的剪贴板命令';
  const terminalResult = writeByTerminal(text, options.writeSequence);

  if (terminalResult.ok) {
    return terminalResult;
  }

  return {ok: false, error: `${commandError}；${terminalResult.error}`};
}

/** 走终端通道：先检查上限，再由调用方提供的写入口真正写序列。 */
function writeByTerminal(text: string, writeSequence?: (sequence: string) => boolean): ClipboardWriteResult {
  const sequence = encodeOsc52Copy(text);
  const bytes = Buffer.byteLength(sequence, 'utf8');

  if (bytes > MAX_OSC52_SEQUENCE_BYTES) {
    return {ok: false, error: `内容过长（约 ${bytes} 字节），超过终端剪贴板上限 ${MAX_OSC52_SEQUENCE_BYTES} 字节`};
  }

  if (!writeSequence || !writeSequence(sequence)) {
    return {ok: false, error: '无法通过终端写入剪贴板'};
  }

  return {ok: true};
}

function getClipboardCommands(osPlatform: NodeJS.Platform): ClipboardCommand[] {
  if (osPlatform === 'darwin') {
    return [{command: 'pbcopy', args: []}];
  }

  if (osPlatform === 'win32') {
    return [{command: 'clip', args: []}];
  }

  return [
    {command: 'wl-copy', args: []},
    {command: 'xclip', args: ['-selection', 'clipboard']},
    {command: 'xsel', args: ['--clipboard', '--input']}
  ];
}

function runClipboardCommand({command, args}: ClipboardCommand, text: string): Promise<ClipboardWriteResult> {
  return new Promise((resolve) => {
    const child = spawn(command, args, {stdio: ['pipe', 'ignore', 'pipe']});
    const stderr: Buffer[] = [];
    let settled = false;

    child.stderr?.on('data', (chunk: Buffer) => {
      stderr.push(chunk);
    });

    child.on('error', (error) => {
      if (settled) {
        return;
      }

      settled = true;
      resolve({ok: false, error: `${command}: ${error.message}`});
    });

    child.on('close', (code) => {
      if (settled) {
        return;
      }

      settled = true;

      if (code === 0) {
        resolve({ok: true});
        return;
      }

      const message = Buffer.concat(stderr).toString('utf8').trim();
      resolve({ok: false, error: `${command}: ${message || `退出码 ${code}`}`});
    });

    child.stdin.end(text);
  });
}

export {MAX_OSC52_SEQUENCE_BYTES, encodeOsc52Copy, getClipboardCommands, runClipboardCommand, writeClipboardText};

export type {ClipboardCommand, ClipboardWriteOptions};
