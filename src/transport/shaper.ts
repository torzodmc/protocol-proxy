export interface ShaperOptions {
  latencyMs?: number;
  jitterMs?: number;
  bandwidthKbps?: number;
  maxQueueBytes?: number;
  seed?: number;
  now?: () => number;
}

interface QueuedChunk {
  chunk: Buffer;
  dueAt: number;
  sequence: number;
}

export type ChunkDelivery = (chunk: Buffer) => boolean;

export function mulberry32(seed: number): () => number {
  let value = seed >>> 0;
  return () => {
    value += 0x6d2b79f5;
    let result = value;
    result = Math.imul(result ^ (result >>> 15), result | 1);
    result ^= result + Math.imul(result ^ (result >>> 7), result | 61);
    return ((result ^ (result >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Ordered byte shaper for one TCP direction. Delivery stops when the destination
 * applies backpressure and resumes when the caller calls resume().
 */
export class DirectionShaper {
  private readonly latencyMs: number;
  private readonly jitterMs: number;
  private readonly bandwidthKbps: number;
  private readonly maxQueueBytes: number;
  private readonly now: () => number;
  private readonly random: () => number;
  private readonly deliver: ChunkDelivery;
  private queue: QueuedChunk[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private timerDueAt = Number.POSITIVE_INFINITY;
  private paused = false;
  private closed = false;
  private sequence = 0;
  private lastDueAt = 0;
  private nextFreeAt = 0;
  private queuedBytes = 0;

  constructor(options: ShaperOptions, deliver: ChunkDelivery) {
    this.latencyMs = options.latencyMs ?? 0;
    this.jitterMs = options.jitterMs ?? 0;
    this.bandwidthKbps = options.bandwidthKbps ?? 0;
    this.maxQueueBytes = options.maxQueueBytes ?? 8 * 1024 * 1024;
    this.now = options.now ?? (() => Date.now());
    this.random = mulberry32(options.seed ?? Math.floor(Math.random() * 0xffffffff));
    this.deliver = deliver;
  }

  get pendingBytes(): number {
    return this.queuedBytes;
  }

  get pendingChunks(): number {
    return this.queue.length;
  }

  get isPaused(): boolean {
    return this.paused;
  }

  enqueue(chunk: Buffer): boolean {
    if (this.closed || this.queuedBytes + chunk.length > this.maxQueueBytes) return false;

    const now = this.now();
    const jitter = this.jitterMs > 0 ? Math.floor(this.random() * (this.jitterMs + 1)) : 0;
    let dueAt = Math.max(now + this.latencyMs + jitter, this.lastDueAt);

    if (this.bandwidthKbps > 0) {
      dueAt = Math.max(dueAt, this.nextFreeAt);
      this.nextFreeAt = dueAt + (chunk.length * 8) / this.bandwidthKbps;
    }

    this.lastDueAt = dueAt;
    this.queue.push({ chunk, dueAt, sequence: this.sequence++ });
    this.queuedBytes += chunk.length;
    this.pump();
    return true;
  }

  resume(): void {
    if (this.closed) return;
    this.paused = false;
    this.pump();
  }

  close(): void {
    this.closed = true;
    this.queue = [];
    this.queuedBytes = 0;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private pump(): void {
    if (this.closed || this.paused) return;

    const next = this.queue[0];
    if (!next) return;

    const delay = Math.max(0, next.dueAt - this.now());
    if (delay === 0) {
      this.deliverDue();
      return;
    }

    if (this.timer && this.timerDueAt <= next.dueAt) return;
    if (this.timer) clearTimeout(this.timer);
    this.timerDueAt = next.dueAt;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.timerDueAt = Number.POSITIVE_INFINITY;
      this.deliverDue();
    }, delay);
  }

  private deliverDue(): void {
    while (!this.closed && !this.paused) {
      const next = this.queue[0];
      if (!next || next.dueAt > this.now()) break;
      this.queue.shift();
      this.queuedBytes -= next.chunk.length;
      if (!this.deliver(next.chunk)) {
        this.paused = true;
        break;
      }
    }
    this.pump();
  }
}
