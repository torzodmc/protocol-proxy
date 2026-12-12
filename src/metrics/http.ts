import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Logger } from 'pino';
import type { MetricsRegistry } from '../core/metrics.js';
import { PROXY_VERSION } from '../core/version.js';

export interface MetricsServerOptions {
  host: string;
  port: number;
  path: string;
  registry: MetricsRegistry;
  logger: Logger;
}

function prometheus(registry: MetricsRegistry): string {
  const metrics = registry.snapshot();
  return `# HELP protocol_proxy_sessions_active Active proxy sessions
# TYPE protocol_proxy_sessions_active gauge
protocol_proxy_sessions_active ${metrics.activeSessions}
# HELP protocol_proxy_sessions_total Total proxy sessions
# TYPE protocol_proxy_sessions_total counter
protocol_proxy_sessions_total ${metrics.totalSessions}
# HELP protocol_proxy_packets_total Packets received by direction
# TYPE protocol_proxy_packets_total counter
protocol_proxy_packets_total{direction="c2s"} ${metrics.packetsC2S}
protocol_proxy_packets_total{direction="s2c"} ${metrics.packetsS2C}
# HELP protocol_proxy_bytes_total Bytes relayed by direction
# TYPE protocol_proxy_bytes_total counter
protocol_proxy_bytes_total{direction="c2s"} ${metrics.bytesC2S}
protocol_proxy_bytes_total{direction="s2c"} ${metrics.bytesS2C}
# HELP protocol_proxy_forwards_total Packets emitted after rules
# TYPE protocol_proxy_forwards_total counter
protocol_proxy_forwards_total ${metrics.forwards}
# HELP protocol_proxy_drops_total Packets dropped by rules
# TYPE protocol_proxy_drops_total counter
protocol_proxy_drops_total ${metrics.drops}
# HELP protocol_proxy_errors_total Proxy errors
# TYPE protocol_proxy_errors_total counter
protocol_proxy_errors_total ${metrics.errors}
`;
}

export class MetricsServer {
  private server: Server | null = null;

  constructor(private readonly options: MetricsServerOptions) {}

  async start(): Promise<AddressInfo> {
    const server = createServer((request, response) => {
      const path = request.url?.split('?')[0];
      if (path === this.options.path) {
        response.writeHead(200, { 'content-type': 'text/plain; version=0.0.4' });
        response.end(prometheus(this.options.registry));
      } else if (path === '/metrics.json') {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify(this.options.registry.snapshot()));
      } else if (path === '/healthz') {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ status: 'ok', version: PROXY_VERSION, sessions: this.options.registry.snapshot().activeSessions }));
      } else {
        response.writeHead(404).end();
      }
    });
    this.server = server;
    server.listen(this.options.port, this.options.host);
    await new Promise<void>((resolve, reject) => {
      server.once('listening', resolve);
      server.once('error', reject);
    });
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Metrics server has no TCP address');
    this.options.logger.info({ address }, 'metrics server listening');
    return address;
  }

  address(): AddressInfo | null {
    const address = this.server?.address();
    return address && typeof address !== 'string' ? address : null;
  }

  async stop(): Promise<void> {
    const server = this.server;
    this.server = null;
    if (!server) return;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}
