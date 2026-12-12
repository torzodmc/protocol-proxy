import type { AddressInfo } from 'node:net';
import type { Logger } from 'pino';
import type { ProxyConfig } from './config/schema.js';
import { createLogger } from './core/logger.js';
import type { MetricsSnapshot } from './core/metrics.js';
import { ProtocolProxy } from './proxy/protocol-proxy.js';
import type { SessionHooks } from './proxy/session.js';
import { TransparentProxy } from './transport/transparent-proxy.js';
import { PluginManager } from './plugins/manager.js';
import { loadPlugins } from './plugins/loader.js';
import type { ProxyPlugin } from './plugins/types.js';

export interface CreateProxyOptions {
  config: ProxyConfig;
  logger?: Logger | undefined;
  plugins?: ProxyPlugin[] | undefined;
  sessionHooks?: SessionHooks | undefined;
}

export interface ProxyHandle {
  readonly mode: ProxyConfig['proxy']['mode'];
  readonly plugins: PluginManager;
  start: () => Promise<AddressInfo>;
  stop: () => Promise<void>;
  address: () => AddressInfo | null;
  metricsAddress: () => AddressInfo | null;
  metricsSnapshot: () => MetricsSnapshot;
  reloadRules?: () => void;
}

export async function createProxy(options: CreateProxyOptions): Promise<ProxyHandle> {
  const config = options.config;
  const logger = options.logger ?? createLogger({ level: config.logging.level, format: config.logging.format });
  const plugins = new PluginManager(config, logger);
  for (const plugin of options.plugins ?? []) await plugins.register(plugin);
  await loadPlugins(config, plugins);

  if (config.proxy.mode === 'transparent') {
    const proxy = new TransparentProxy({
      listen: config.proxy.listen,
      upstream: config.proxy.upstream,
      direction: config.transparent.direction,
      maxSessions: config.proxy.limits.maxSessions,
      shaper: {
        latencyMs: config.transparent.latencyMs,
        jitterMs: config.transparent.jitterMs,
        bandwidthKbps: config.transparent.bandwidthKbps,
      },
      logger,
    });
    return {
      mode: 'transparent',
      plugins,
      start: () => proxy.start(),
      stop: async () => {
        await proxy.stop();
        await plugins.teardown();
      },
      address: () => proxy.address(),
      metricsAddress: () => null,
      metricsSnapshot: () => proxy.metricsSnapshot(),
    };
  }

  const proxy = new ProtocolProxy({ config, logger, plugins, sessionHooks: options.sessionHooks });
  return {
    mode: 'protocol',
    plugins,
    start: () => proxy.start(),
    stop: async () => {
      await proxy.stop();
      await plugins.teardown();
    },
    address: () => proxy.address(),
    metricsAddress: () => proxy.metricsAddress(),
    metricsSnapshot: () => proxy.metricsSnapshot(),
    reloadRules: () => proxy.reloadRules(),
  };
}
