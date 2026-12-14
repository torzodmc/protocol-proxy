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
export { TransparentProxy, createTransparentProxy } from './transport/transparent-proxy.js';
export type { TransparentProxyOptions } from './transport/transparent-proxy.js';
export { DirectionShaper, mulberry32 } from './transport/shaper.js';
export type { ShaperOptions } from './transport/shaper.js';
export { MetricsRegistry } from './core/metrics.js';
export type { MetricsSnapshot } from './core/metrics.js';
export { ProtocolProxy, createProtocolProxy } from './proxy/protocol-proxy.js';
export type { ProtocolProxyOptions } from './proxy/protocol-proxy.js';
export { ProtocolSession } from './proxy/session.js';
export { JournalWriter } from './journal/writer.js';
export { readJournal } from './journal/reader.js';
export { inspectJournal } from './journal/inspect.js';
export { encodeJournalValue, decodeJournalValue } from './journal/codec.js';
export {
  FOOTER_CONTRACT,
  MARKER_CONTRACT,
  PACKET_CONTRACT,
  SESSION_CONTRACT,
  fromSuiteHeader,
  fromSuiteJournal,
  fromSuitePacket,
  fromSuiteRecord,
  isSuitePacketRecord,
  toCanonicalJson,
  toJournalValue,
  toSuiteHeader,
  toSuiteJournal,
  toSuiteRecord,
} from './journal/contract.js';
export type {
  JsonValue,
  SuiteDirection,
  SuiteFooterRecord,
  SuiteJournal,
  SuiteMarkerKind,
  SuiteMarkerRecord,
  SuiteOrigin,
  SuitePacketRecord,
  SuiteProtocolState,
  SuiteRecord,
  SuiteRecordContext,
  SuiteSessionHeader,
  SuiteStream,
} from './journal/contract.js';
export { JOURNAL_SCHEMA, JOURNAL_SCHEMA_VERSION } from './journal/schema.js';
export { RuleEngine } from './rules/engine.js';
export type { EnginePacketContext, EngineResult } from './rules/engine.js';
export { loadRuleFiles } from './rules/load.js';
export { RulesWatcher } from './rules/watcher.js';
export { matchesRule, matchesWhere, getPath, normalizeClick } from './rules/matcher.js';
export { ruleFileSchema, ruleSchema, ruleActionSchema } from './rules/schema.js';
export type { Rule, RuleMatch, RuleAction } from './rules/schema.js';
export { WindowAudit } from './audit/window-audit.js';
export { createWindowAdapter, normalizeClick as normalizeWindowClick } from './audit/version-adapter.js';
export { WindowMutator } from './mutator/window-mutator.js';
export type { ClickOptions, PacketEnvelope, ClickPrediction } from './mutator/window-mutator.js';
export type { WindowState, PendingClick, GhostItem, AuditReport, NormalizedClick } from './audit/types.js';
export { buildReplayPlan, assertReplayVersion } from './replay/plan.js';
export { replayC2S, replayS2C } from './replay/replay.js';
export type { ReplayReport, ReplayOptions } from './replay/replay.js';
export { createProxy } from './factory.js';
export type { CreateProxyOptions, ProxyHandle } from './factory.js';
export { PluginManager } from './plugins/manager.js';
export { loadPlugins } from './plugins/loader.js';
export type { ProxyPlugin, PluginAPI, PacketHook, PacketDecision } from './plugins/types.js';
export { MetricsServer } from './metrics/http.js';
