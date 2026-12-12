import { createLogger } from '../../core/logger.js';
import { loadConfig } from '../../config/load.js';
import { createTransparentProxy } from '../../transport/transparent-proxy.js';
import { createProxy } from '../../factory.js';
import { parseEndpoint, printJson } from '../ui.js';

export interface StartCommandOptions {
  config?: string;
  mode?: 'protocol' | 'transparent';
  listen?: string;
  upstream?: string;
  version?: string;
  rules?: string[];
  journal?: string | boolean;
  latency?: string;
  jitter?: string;
  bandwidth?: string;
  auth?: 'offline' | 'microsoft' | 'token';
  logLevel?: string;
  logFormat?: 'auto' | 'json' | 'pretty';
  json?: boolean;
}

function buildOverrides(options: StartCommandOptions): Record<string, unknown> {
  const overrides: Record<string, unknown> = {};
  const proxy: Record<string, unknown> = {};
  const transparent: Record<string, unknown> = {};
  const journal: Record<string, unknown> = {};
  const logging: Record<string, unknown> = {};

  if (options.mode) proxy.mode = options.mode;
  if (options.listen) proxy.listen = parseEndpoint(options.listen);
  if (options.upstream) proxy.upstream = parseEndpoint(options.upstream);
  if (options.version) proxy.minecraft = { version: options.version };
  if (options.auth) proxy.auth = { upstream: options.auth };
  if (options.rules) overrides.rules = { files: options.rules };
  if (typeof options.journal === 'string') {
    journal.enabled = true;
    journal.dir = options.journal;
  } else if (options.journal === false) {
    journal.enabled = false;
  }
  if (options.latency !== undefined) transparent.latencyMs = Number(options.latency);
  if (options.jitter !== undefined) transparent.jitterMs = Number(options.jitter);
  if (options.bandwidth !== undefined) transparent.bandwidthKbps = Number(options.bandwidth);
  if (options.logLevel) logging.level = options.logLevel;
  if (options.logFormat) logging.format = options.logFormat;

  if (Object.keys(proxy).length > 0) overrides.proxy = proxy;
  if (Object.keys(transparent).length > 0) overrides.transparent = transparent;
  if (Object.keys(journal).length > 0) overrides.journal = journal;
  if (Object.keys(logging).length > 0) overrides.logging = logging;
  return overrides;
}

export async function runStart(options: StartCommandOptions): Promise<void> {
  const config = loadConfig({
    configPath: options.config,
    overrides: buildOverrides(options),
  });
  const logger = createLogger({ level: config.logging.level, format: config.logging.format });

  const summary = {
    mode: config.proxy.mode,
    listen: config.proxy.listen,
    upstream: config.proxy.upstream,
    minecraftVersion: config.proxy.minecraft.version,
    auth: config.proxy.auth.upstream,
    rules: config.rules.files,
    journal: config.journal.enabled ? config.journal.dir : false,
  };

  if (config.proxy.mode === 'transparent') {
    const proxy = createTransparentProxy({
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
    const address = await proxy.start();
    if (options.json) printJson({ status: 'listening', mode: 'transparent', address, config: summary });
    else logger.info({ address }, 'transparent proxy ready');

    const shutdown = async (): Promise<void> => {
      await proxy.stop();
      process.exit(0);
    };
    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
    return;
  }

  const proxy = await createProxy({ config, logger });
  const address = await proxy.start();
  if (options.json) printJson({ status: 'listening', mode: config.proxy.mode, address, config: summary });
  else logger.info({ address, mode: config.proxy.mode }, 'protocol proxy ready');

  const shutdown = async (): Promise<void> => {
    await proxy.stop();
    process.exit(0);
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}
