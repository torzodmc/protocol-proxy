import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ErrorCode, ProxyError } from '../core/errors.js';
import type { ProxyConfig } from '../config/schema.js';
import type { PluginManager } from './manager.js';
import type { ProxyPlugin } from './types.js';

export async function loadPlugins(config: ProxyConfig, manager: PluginManager, cwd = process.cwd()): Promise<void> {
  for (const entry of config.plugins) {
    const pluginPath = typeof entry === 'string' ? entry : entry.path;
    const absolute = resolve(cwd, pluginPath);
    let module: unknown;
    try {
      module = await import(pathToFileURL(absolute).href);
    } catch (error) {
      throw new ProxyError(ErrorCode.PluginLoad, `Cannot load plugin: ${absolute}`, { cause: error });
    }
    const plugin = (module as { default?: ProxyPlugin; plugin?: ProxyPlugin }).default ??
      (module as { plugin?: ProxyPlugin }).plugin;
    if (!plugin || typeof plugin.name !== 'string') {
      throw new ProxyError(ErrorCode.PluginLoad, `Plugin has no default export with a name: ${absolute}`);
    }
    await manager.register(plugin);
  }
}
