import mc, { type Server, type ServerClient } from 'minecraft-protocol';
import type { AddressInfo } from 'node:net';
import type { Logger } from 'pino';
import type { ProxyConfig } from '../config/schema.js';
import { errorMessage } from '../core/errors.js';
import { ProtocolSession, type SessionHooks } from './session.js';
import { JournalWriter } from '../journal/writer.js';
import { getVersionInfo } from '../protocol/versions.js';
import { RuleEngine } from '../rules/engine.js';
import { loadRuleFiles } from '../rules/load.js';
import { RulesWatcher } from '../rules/watcher.js';
import type { Rule } from '../rules/schema.js';
import type { PluginManager } from '../plugins/manager.js';
import { MetricsRegistry, type MetricsSnapshot } from '../core/metrics.js';
import { MetricsServer } from '../metrics/http.js';

export interface ProtocolProxyOptions {
  config: ProxyConfig;
  logger: Logger;
  sessionHooks?: SessionHooks | undefined;
  plugins?: PluginManager | undefined;
}

export class ProtocolProxy {
  private readonly config: ProxyConfig;
  private readonly logger: Logger;
  private readonly sessionHooks: SessionHooks | undefined;
  private readonly plugins: PluginManager | undefined;
  private server: Server | null = null;
  private readonly sessions = new Map<ServerClient, ProtocolSession>();
  private engine: RuleEngine | null = null;
  private rulesWatcher: RulesWatcher | null = null;
  private readonly metrics = new MetricsRegistry();
  private metricsServer: MetricsServer | null = null;

  constructor(options: ProtocolProxyOptions) {
    this.config = options.config;
    this.logger = options.logger.child({ component: 'protocol' });
    this.sessionHooks = options.sessionHooks;
    this.plugins = options.plugins;
  }

  async start(): Promise<AddressInfo> {
    if (this.server) throw new Error('Protocol proxy already started');
    this.reloadRules();
    const listen = this.config.proxy.listen;
    const server = mc.createServer({
      version: this.config.proxy.minecraft.version,
      host: listen.host,
      port: listen.port,
      motd: listen.motd,
      maxPlayers: listen.maxPlayers,
      'online-mode': listen.onlineMode,
      keepAlive: true,
      hideErrors: true,
      errorHandler: (client, error) => {
        this.logger.warn({ err: error }, 'downstream client error');
        client.end(errorMessage(error));
      },
    });
    this.server = server;

    server.on('login', (client) => this.handleLogin(client));
    server.on('playerJoin', (client) => {
      this.sessions.get(client)?.connectUpstream();
    });
    server.on('error', (error) => this.logger.error({ err: error }, 'protocol listener error'));

    await new Promise<void>((resolve, reject) => {
      server.once('listening', resolve);
      server.once('error', reject);
    });

    const address = this.address();
    if (!address) throw new Error('Protocol listener did not expose an address');
    this.logger.info({ address }, 'protocol proxy listening');

    if (this.config.rules.watch && this.config.rules.files.length > 0) {
      this.rulesWatcher = new RulesWatcher({
        patterns: this.config.rules.files,
        debounceMs: this.config.rules.debounceMs,
        logger: this.logger,
        onReload: (rules) => {
          this.engine = this.createEngine(rules);
        },
      });
      this.rulesWatcher.start();
    }

    if (this.config.metrics.enabled) {
      this.metricsServer = new MetricsServer({
        host: this.config.metrics.host,
        port: this.config.metrics.port,
        path: this.config.metrics.path,
        registry: this.metrics,
        logger: this.logger,
      });
      await this.metricsServer.start();
    }
    return address;
  }

  metricsSnapshot(): MetricsSnapshot {
    return this.metrics.snapshot();
  }

  metricsAddress(): AddressInfo | null {
    return this.metricsServer?.address() ?? null;
  }

  reloadRules(): void {
    const loaded = loadRuleFiles(this.config.rules.files);
    this.engine = this.createEngine(loaded.rules);
    this.logger.info({ rules: loaded.rules.length, files: loaded.files }, 'rules loaded');
  }

  private createEngine(rules: Rule[]): RuleEngine {
    return new RuleEngine(rules, {
      version: this.config.proxy.minecraft.version,
      maxDelayMs: this.config.proxy.limits.maxDelayMs,
      maxDuplicates: this.config.proxy.limits.maxDuplicates,
      allowUnsafeDuplicates: this.config.proxy.limits.allowUnsafeDuplicates,
      logger: this.logger,
    });
  }

  address(): AddressInfo | null {
    const socketServer = (this.server as unknown as { socketServer?: { address?: () => AddressInfo | string | null } } | null)
      ?.socketServer;
    const address = socketServer?.address?.();
    return address && typeof address !== 'string' ? address : null;
  }

  get sessionCount(): number {
    return this.sessions.size;
  }

  async stop(): Promise<void> {
    await this.metricsServer?.stop();
    this.metricsServer = null;
    this.rulesWatcher?.close();
    this.rulesWatcher = null;
    const sessions = [...this.sessions.values()];
    for (const session of sessions) session.close('proxy_shutdown');
    await Promise.all(sessions.map((session) => session.waitClosed()));
    this.sessions.clear();
    const server = this.server;
    this.server = null;
    if (!server) return;

    await new Promise<void>((resolve) => {
      const socketServer = (server as unknown as { socketServer: { close: (callback: () => void) => void } }).socketServer;
      socketServer.close(() => resolve());
    });
  }

  private handleLogin(client: ServerClient): void {
    if (this.sessions.size >= this.config.proxy.limits.maxSessions) {
      client.end('protocol-proxy: maximum sessions reached');
      return;
    }
    const session = new ProtocolSession(
      client,
      this.config,
      this.logger,
      {
        ...this.sessionHooks,
        onClose: (closed, reason) => {
          this.sessions.delete(client);
          this.metrics.sessionEnded();
          this.plugins?.sessionEnd(closed, reason);
          this.sessionHooks?.onClose?.(closed, reason);
        },
      },
      () => this.engine,
      this.plugins,
      this.metrics,
    );
    this.metrics.sessionStarted();
    this.plugins?.sessionStart(session);
    this.sessions.set(client, session);
    this.logger.debug({ username: client.username }, 'downstream login');

    if (this.config.journal.enabled) {
      try {
        const version = getVersionInfo(this.config.proxy.minecraft.version);
        session.attachJournal(
          new JournalWriter({
            config: this.config.journal,
            sessionId: session.id,
            minecraftVersion: version.version,
            protocolVersion: version.protocolVersion,
            downstream: {
              username: client.username,
              uuid: client.uuid,
              remote: `${client.socket.remoteAddress ?? 'unknown'}:${client.socket.remotePort ?? 0}`,
              onlineMode: this.config.proxy.listen.onlineMode,
            },
            upstream: {
              ...this.config.proxy.upstream,
              username: this.config.proxy.auth.username,
              auth: this.config.proxy.auth.upstream,
            },
            labels: this.config.labels,
            logger: this.logger,
          }),
        );
      } catch (error) {
        this.logger.error({ err: error }, 'failed to start session journal');
      }
    }
  }
}

export function createProtocolProxy(options: ProtocolProxyOptions): ProtocolProxy {
  return new ProtocolProxy(options);
}
