import type { Socket } from 'node:net';
import type { Logger } from 'pino';
import type { Direction } from '../config/schema.js';
import type { MetricsRegistry } from '../core/metrics.js';
import { DirectionShaper, type ShaperOptions } from './shaper.js';

export interface ByteSessionOptions {
  id: string;
  downstream: Socket;
  upstream: Socket;
  shaper?: ShaperOptions | undefined;
  direction?: 'both' | Direction | undefined;
  logger: Logger;
  metrics: MetricsRegistry;
  onClose: (session: ByteSession, reason: string) => void;
}

export class ByteSession {
  readonly id: string;
  readonly startedAt = Date.now();
  bytesC2S = 0;
  bytesS2C = 0;

  private readonly downstream: Socket;
  private readonly upstream: Socket;
  private readonly logger: Logger;
  private readonly metrics: MetricsRegistry;
  private readonly onClose: ByteSessionOptions['onClose'];
  private readonly c2s: DirectionShaper;
  private readonly s2c: DirectionShaper;
  private closed = false;

  constructor(options: ByteSessionOptions) {
    this.id = options.id;
    this.downstream = options.downstream;
    this.upstream = options.upstream;
    this.logger = options.logger.child({ sessionId: this.id });
    this.metrics = options.metrics;
    this.onClose = options.onClose;

    const direction = options.direction ?? 'both';
    const c2sOptions = { ...options.shaper };
    const s2cOptions = { ...options.shaper };
    if (direction === 's2c') {
      c2sOptions.latencyMs = 0;
      c2sOptions.jitterMs = 0;
      c2sOptions.bandwidthKbps = 0;
    } else if (direction === 'c2s') {
      s2cOptions.latencyMs = 0;
      s2cOptions.jitterMs = 0;
      s2cOptions.bandwidthKbps = 0;
    }

    this.c2s = new DirectionShaper(c2sOptions, (chunk) => this.writeUpstream(chunk));
    this.s2c = new DirectionShaper(s2cOptions, (chunk) => this.writeDownstream(chunk));
  }

  start(): void {
    this.metrics.sessionStarted();
    this.logger.debug(
      { downstream: this.downstream.remoteAddress, upstream: this.upstream.remoteAddress },
      'transparent session started',
    );

    this.downstream.on('data', (chunk: Buffer) => this.handleData('c2s', chunk));
    this.upstream.on('data', (chunk: Buffer) => this.handleData('s2c', chunk));
    this.downstream.on('drain', () => this.handleDrain('s2c'));
    this.upstream.on('drain', () => this.handleDrain('c2s'));

    for (const socket of [this.downstream, this.upstream]) {
      socket.once('end', () => this.close('peer_end'));
      socket.once('close', () => this.close('peer_close'));
      socket.once('error', (error) => {
        this.metrics.error();
        this.close(`socket_error: ${error.message}`);
      });
    }
  }

  close(reason: string): void {
    if (this.closed) return;
    this.closed = true;
    this.c2s.close();
    this.s2c.close();
    this.downstream.destroy();
    this.upstream.destroy();
    this.metrics.sessionEnded();
    this.logger.debug({ reason, bytesC2S: this.bytesC2S, bytesS2C: this.bytesS2C }, 'transparent session closed');
    this.onClose(this, reason);
  }

  private handleData(direction: Direction, chunk: Buffer): void {
    if (this.closed) return;
    if (direction === 'c2s') this.bytesC2S += chunk.length;
    else this.bytesS2C += chunk.length;
    this.metrics.addBytes(direction, chunk.length);

    const accepted = direction === 'c2s' ? this.c2s.enqueue(chunk) : this.s2c.enqueue(chunk);
    if (!accepted) this.close('queue_overflow');
  }

  private writeUpstream(chunk: Buffer): boolean {
    if (this.closed) return false;
    const canContinue = this.upstream.write(chunk);
    if (!canContinue) this.downstream.pause();
    return canContinue;
  }

  private writeDownstream(chunk: Buffer): boolean {
    if (this.closed) return false;
    const canContinue = this.downstream.write(chunk);
    if (!canContinue) this.upstream.pause();
    return canContinue;
  }

  private handleDrain(direction: Direction): void {
    if (this.closed) return;
    if (direction === 'c2s') {
      this.downstream.resume();
      this.c2s.resume();
    } else {
      this.upstream.resume();
      this.s2c.resume();
    }
  }
}
