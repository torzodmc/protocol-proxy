export { ErrorCode, ProxyError, isProxyError, exitCodeForError } from './core/errors.js';
export { createLogger, sessionLogger } from './core/logger.js';
export { PROXY_VERSION } from './core/version.js';
export { loadConfig, deepMerge } from './config/load.js';
export { proxyConfigSchema, defaultConfig } from './config/schema.js';
export type { ProxyConfig, ProxyMode, Direction, AuthMode } from './config/schema.js';
export {
  DEFAULT_MINECRAFT_VERSION,
  getMinecraftData,
  getVersionInfo,
  versionFromProtocol,
  listSupportedVersions,
  assertSupportedVersion,
} from './protocol/versions.js';
export type { MinecraftVersionInfo } from './protocol/versions.js';
