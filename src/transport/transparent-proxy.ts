import { createServer, connect, type Server, type Socket, type AddressInfo } from 'node:net';
import type { Logger } from 'pino';
import type { Direction } from '../config/schema.js';
import { ErrorCode, ProxyError } from '../core/errors.js';
import { newId } from '../core/ids.js';
import { MetricsRegistry, type MetricsSnapshot } from '../core/metrics.js';
import { ByteSession } from './byte-session.js';
import type { ShaperOptions } from './shaper.js';

export interface TransparentProxyOptions {
  listen: { host: string; port: number };
  upstream: { host: string; port: number };
  shaper?: ShaperOptions | undefined;
  direction?: 'both' | Direction | undefined;
  maxSessions?: number;
  logger: Logger;
}

export class TransparentProxy {
  private readonly options: TransparentProxyOptions;
  private readonly logger: Logger;
  private readonly metrics = new MetricsRegistry();
  private readonly sessions = new Map<string, ByteSession>();
  private server: Server | null = null;
  private started = false;

  constructor(options: TransparentProxyOptions) {
    this.options = options;
    this.logger = options.logger.child({ component: 'transparent' });
  }

  async start(): Promise<AddressInfo> {
    if (this.started) throw new Error('Transparent proxy already started');
    this.started = true;

    const server = createServer((socket) => this.handleConnection(socket));
    this.server = server;
    server.on('error', (error) => this.logger.error({ err: error }, 'transparent listener error'));

    await new Promise<void>((resolve, reject) => {
      const onError = (error: Error): void => {
        this.started = false;
        reject(
          new ProxyError(ErrorCode.UpstreamConnect, `Cannot listen on ${this.options.listen.host}:${this.options.listen.port}`, {
            cause: error,
          }),
        );
      };
      server.once('error', onError);
      server.listen(this.options.listen.port, this.options.listen.host, () => {
        server.off('error', onError);
        resolve();
      });
    });

    const address = server.address();
    if (!address || typeof address === 'string') {
      throw new Error('Transparent listener did not expose a TCP address');
    }
    this.logger.info({ address }, 'transparent proxy listening');
    return address;
  }

  address(): AddressInfo | null {
    const address = this.server?.address();
    return address && typeof address !== 'string' ? address : null;
  }

  metricsSnapshot(): MetricsSnapshot {
    return this.metrics.snapshot();
  }

  async stop(): Promise<void> {
    for (const session of [...this.sessions.values()]) session.close('proxy_shutdown');
    this.sessions.clear();

    const server = this.server;
    this.server = null;
    this.started = false;
    if (!server) return;

    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  }

  private handleConnection(downstream: Socket): void {
    if (this.sessions.size >= (this.options.maxSessions ?? 8)) {
      this.logger.warn('transparent session rejected: max sessions reached');
      downstream.destroy();
      return;
    }

    const upstream = connect({
      host: this.options.upstream.host,
      port: this.options.upstream.port,
    });

    const session = new ByteSession({
      id: newId(),
      downstream,
      upstream,
      shaper: this.options.shaper,
      direction: this.options.direction,
      logger: this.logger,
      metrics: this.metrics,
      onClose: (closed) => this.sessions.delete(closed.id),
    });
    this.sessions.set(session.id, session);
    session.start();
  }
}

export function createTransparentProxy(options: TransparentProxyOptions): TransparentProxy {
  return new TransparentProxy(options);
}
