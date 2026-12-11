/**
 * fullscreen 后端的 `/effort`：全宽 effort surface + 预览/应用分离。
 *
 * 参数路径、配置错误和保存失败仍由共享 `EffortCommandHandler` 处理；这里只在无参数时
 * 打开 fullscreen 专属 surface，并补充轨道/标签的鼠标预览与 applied/selected 状态。
 */
import {INPUT_EVENTS} from '../../input/event-types';
import {clampIndex} from '../../render/footer/window';
import {
  EFFORT_DESCRIPTIONS,
  EFFORT_DISPLAY_LABELS,
  EffortCommandHandler,
  createEffortErrorSurface,
  createEffortSurface,
  parseEffortArgument
} from '../effort-command-handler';

import type {
  CommandEffortInfo,
  CommandHandler,
  CommandHost,
  CommandSession,
  EffortCommandOption,
  EffortCommandSurface
} from '../../types/command';
import type {InputEvent} from '../../types/input';
import type {FooterMouseTarget} from '../../types/render';

type FullscreenEffortData = {
  appliedIndex: number; // 已应用档位；只在打开时写入。
  modelLabel: string; // 标题使用的当前模型名。
  options: EffortCommandOption[]; // 档位顺序与 REASONING_EFFORTS 一致。
  selectedIndex: number; // 当前预览档位；方向键与鼠标只改它。
};

/** 将 fullscreen 内部状态投影为 command surface；渲染层不读取 handler 字段。 */
function createFullscreenEffortSurface(data: FullscreenEffortData): EffortCommandSurface {
  return {
    kind: 'effort',
    modelLabel: data.modelLabel,
    appliedIndex: data.appliedIndex,
    selectedIndex: data.selectedIndex,
    options: data.options
  };
}

/** 从共享 effort info 构造 fullscreen 状态；无档位时由调用方走配置错误 surface。 */
function createFullscreenEffortData(info: CommandEffortInfo): FullscreenEffortData {
  const appliedIndex = clampIndex(info.selectedIndex, info.efforts.length);
  return {
    appliedIndex,
    modelLabel: info.currentModelLabel,
    options: info.efforts.map((value) => ({
      value,
      label: EFFORT_DISPLAY_LABELS[value],
      description: EFFORT_DESCRIPTIONS[value]
    })),
    selectedIndex: appliedIndex
  };
}

/** 只移动预览档位；非法或相同下标不产生 session 更新。 */
function selectPreviewIndex(session: CommandSession<FullscreenEffortData>, index: number, host: CommandHost): void {
  const data = session.data;

  if (!data || !Number.isInteger(index) || index < 0 || index >= data.options.length || index === data.selectedIndex) {
    return;
  }

  const next = {...data, selectedIndex: index};
  host.session.update({
    data: next,
    surface: createFullscreenEffortSurface(next)
  });
}

/** 键盘方向键在首尾停住；越界输入由调用方先钳制。 */
function movePreview(session: CommandSession<FullscreenEffortData>, direction: number, host: CommandHost): void {
  const data = session.data;

  if (!data) {
    return;
  }

  const nextIndex = Math.min(Math.max(0, data.selectedIndex + direction), data.options.length - 1);
  selectPreviewIndex(session, nextIndex, host);
}

export class FullscreenEffortCommandHandler implements CommandHandler<FullscreenEffortData> {
  name = 'effort';
  description = '调整推理等级';
  private readonly base = new EffortCommandHandler();

  match(text: string): boolean {
    return this.base.match(text);
  }

  /**
   * 无参数打开 fullscreen effort surface；带参数和错误路径交给共享 handler，
   * 避免 `/effort high` 与保存失败 surface 出现第二套实现。
   */
  start(text: string, host: CommandHost): void {
    if (parseEffortArgument(text) !== null) {
      this.base.start(text, host);
      return;
    }

    const info = host.model.createEffortCommandInfo();

    if (!('efforts' in info) || info.efforts.length === 0) {
      host.session.open({
        commandName: 'effort',
        handler: this,
        surface: createEffortSurface(info),
        data: null
      });
      return;
    }

    const data = createFullscreenEffortData(info);
    host.session.open({
      commandName: 'effort',
      handler: this,
      surface: createFullscreenEffortSurface(data),
      data
    });
  }

  /**
   * Left/Right 只预览；Enter 才提交。错误 surface 保留原 data，用户可按 Esc 退出。
   */
  handleEvent(session: CommandSession<FullscreenEffortData>, event: InputEvent, host: CommandHost): void {
    const data = session.data;

    if (!data) {
      if (event.type === INPUT_EVENTS.ESCAPE) {
        host.session.close();
      }
      return;
    }

    if (event.type === INPUT_EVENTS.MOVE_LEFT) {
      movePreview(session, -1, host);
      return;
    }

    if (event.type === INPUT_EVENTS.MOVE_RIGHT) {
      movePreview(session, 1, host);
      return;
    }

    if (event.type === INPUT_EVENTS.SUBMIT) {
      const selected = data.options[data.selectedIndex];

      if (!selected) {
        return;
      }

      const result = host.model.selectEffort(selected.value);

      if (!result.ok) {
        host.session.update({
          surface: createEffortErrorSurface(result.error),
          data
        });
        return;
      }

      host.session.close();
      return;
    }

    if (event.type === INPUT_EVENTS.ESCAPE) {
      host.session.close();
    }
  }

  /**
   * 轨道/标签命中只移动预览；activate 与 hover 同义，提交仍只由 Enter 触发。
   */
  handlePointer(session: CommandSession<FullscreenEffortData>, target: FooterMouseTarget, _activate: boolean, host: CommandHost): void {
    if (target.kind !== 'command_effort_index') {
      return;
    }

    selectPreviewIndex(session, target.index, host);
  }
}
