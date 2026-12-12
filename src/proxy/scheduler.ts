import { ErrorCode, ProxyError } from '../core/errors.js';
import type { Direction } from '../config/schema.js';
import type { PacketEmission } from './packets.js';

export type EmissionWriter = (direction: Direction, emission: PacketEmission) => void;

/** Per-direction ordered scheduler. A delayed packet blocks later packets in that direction. */
export class PacketScheduler {
  private readonly queues: Record<Direction, PacketEmission[]> = { c2s: [], s2c: [] };
  private readonly timers: Record<Direction, ReturnType<typeof setTimeout> | null> = {
    c2s: null,
    s2c: null,
  };
  private closed = false;

  constructor(
    private readonly maxQueue: number,
    private readonly writer: EmissionWriter,
    private readonly now: () => number = () => Date.now(),
  ) {}

  enqueue(direction: Direction, emissions: PacketEmission[]): void {
    if (this.closed) return;
    const queue = this.queues[direction];
    if (queue.length + emissions.length > this.maxQueue) {
      throw new ProxyError(ErrorCode.QueueOverflow, `Packet queue exceeded ${this.maxQueue}`, {
        details: { direction, queue: queue.length },
      });
    }
    queue.push(...emissions);
    this.pump(direction);
  }

  pending(direction?: Direction): number {
    return direction ? this.queues[direction].length : this.queues.c2s.length + this.queues.s2c.length;
  }

  close(): void {
    this.closed = true;
    for (const direction of ['c2s', 's2c'] as const) {
      this.queues[direction] = [];
      const timer = this.timers[direction];
      if (timer) clearTimeout(timer);
      this.timers[direction] = null;
    }
  }

  private pump(direction: Direction): void {
    if (this.closed || this.timers[direction]) return;
    const queue = this.queues[direction];

    while (queue.length > 0) {
      const next = queue[0];
      if (!next) return;
      const delay = Math.max(0, next.dueAt - this.now());
      if (delay > 0) {
        this.timers[direction] = setTimeout(() => {
          this.timers[direction] = null;
          this.pump(direction);
        }, delay);
        return;
      }
      queue.shift();
      this.writer(direction, next);
      if (this.closed) return;
    }
  }
}
