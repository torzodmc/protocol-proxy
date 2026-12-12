import type { Logger } from 'pino';
import type { Direction, ProxyConfig } from '../config/schema.js';
import type { ProtocolSession } from '../proxy/session.js';

export interface PacketHookContext {
  session: ProtocolSession;
  direction: Direction;
  packet: { name: string; data: unknown };
  origin: 'network' | 'rule' | 'mutator' | 'replay';
}

export interface PacketDecision {
  action: 'continue' | 'drop' | 'replace';
  data?: unknown;
}

export type PacketHook = (context: PacketHookContext) => void | PacketDecision;

export interface PluginAPI {
  onPacket: (handler: PacketHook, options?: { priority?: number; direction?: Direction }) => () => void;
  onSessionStart: (handler: (session: ProtocolSession) => void) => () => void;
  onSessionEnd: (handler: (session: ProtocolSession, reason: string) => void) => () => void;
  logger: Logger;
  config: Readonly<ProxyConfig>;
}

export interface ProxyPlugin {
  name: string;
  version?: string;
  setup?: (api: PluginAPI) => void | Promise<void>;
  teardown?: () => void | Promise<void>;
}

export interface PacketHookRegistration {
  handler: PacketHook;
  priority: number;
  direction?: Direction | undefined;
}
