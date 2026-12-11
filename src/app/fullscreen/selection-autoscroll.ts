import type {TranscriptSelectionEdge} from '../../types/render';

/** 自动滚动节奏：50ms 一行约 20 行/秒，比滚轮的单步 3 行更适合持续拖动。 */
const AUTOSCROLL_INTERVAL_MS = 50;

type SelectionAutoscrollOptions = {
  scroll: (direction: 'up' | 'down') => boolean; // 滚动一行并重绘；返回 false 表示已到缓冲边界。
};

type SelectionAutoscroll = {
  pump: (edge: TranscriptSelectionEdge) => void; // 按当前越界意图起停；同方向重复调用不会重启计时。
  stop: () => void; // 释放计时器；释放左键、Esc 与退出都走这里。
};

/**
 * 拖拽边界的自动滚动。
 *
 * 只负责节奏：真正滚动仍由 renderer 经 coordinator 发布新帧。
 * 停止条件有三处——指针回到窗口内（`edge === null`）、滚到缓冲边界、外部显式 `stop`。
 * 因此即使终端丢失了 `up` 事件，最多滚到缓冲头/尾后自然停住，不会无限滚。
 */
function createSelectionAutoscroll(options: SelectionAutoscrollOptions): SelectionAutoscroll {
  let direction: 'up' | 'down' | null = null;
  let timer: NodeJS.Timeout | null = null;

  /** 滚一行；滚不动就视为终止条件，避免指针停在边界外时持续重绘。 */
  function tick(): void {
    if (direction === null) return;
    if (!options.scroll(direction)) stop();
  }

  function stop(): void {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    direction = null;
  }

  function pump(edge: TranscriptSelectionEdge): void {
    if (edge === null) {
      stop();
      return;
    }

    if (edge === direction) {
      return;
    }

    stop();
    direction = edge;
    timer = setInterval(tick, AUTOSCROLL_INTERVAL_MS);
  }

  return {pump, stop};
}

export {createSelectionAutoscroll};

export type {SelectionAutoscroll, SelectionAutoscrollOptions};
