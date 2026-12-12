import type { Logger } from 'pino';
import type { ProxyConfig } from '../config/schema.js';
import type { ProtocolSession } from '../proxy/session.js';
import { errorMessage } from '../core/errors.js';
import type { PacketDecision, PacketHookContext, PacketHookRegistration, PluginAPI, ProxyPlugin } from './types.js';

export class PluginManager {
  private readonly hooks: PacketHookRegistration[] = [];
  private readonly startHooks = new Set<(session: ProtocolSession) => void>();
  private readonly endHooks = new Set<(session: ProtocolSession, reason: string) => void>();
  private readonly plugins: ProxyPlugin[] = [];

  constructor(
    private readonly config: ProxyConfig,
    private readonly logger: Logger,
  ) {}

  async register(plugin: ProxyPlugin): Promise<void> {
    const api: PluginAPI = {
      onPacket: (handler, options = {}) => {
        const registration: PacketHookRegistration = {
          handler,
          priority: options.priority ?? 100,
          direction: options.direction,
        };
        this.hooks.push(registration);
        this.hooks.sort((a, b) => a.priority - b.priority);
        return () => {
          const index = this.hooks.indexOf(registration);
          if (index >= 0) this.hooks.splice(index, 1);
        };
      },
      onSessionStart: (handler) => {
        this.startHooks.add(handler);
        return () => this.startHooks.delete(handler);
      },
      onSessionEnd: (handler) => {
        this.endHooks.add(handler);
        return () => this.endHooks.delete(handler);
      },
      logger: this.logger.child({ plugin: plugin.name }),
      config: this.config,
    };

    await plugin.setup?.(api);
    this.plugins.push(plugin);
    this.logger.debug({ plugin: plugin.name }, 'plugin registered');
  }

  async teardown(): Promise<void> {
    for (const plugin of this.plugins.reverse()) await plugin.teardown?.();
    this.plugins.length = 0;
    this.hooks.length = 0;
    this.startHooks.clear();
    this.endHooks.clear();
  }

  sessionStart(session: ProtocolSession): void {
    for (const hook of this.startHooks) {
      try {
        hook(session);
      } catch (error) {
        this.logger.warn({ error: errorMessage(error) }, 'session-start plugin hook failed');
      }
    }
  }

  sessionEnd(session: ProtocolSession, reason: string): void {
    for (const hook of this.endHooks) {
      try {
        hook(session, reason);
      } catch (error) {
        this.logger.warn({ error: errorMessage(error) }, 'session-end plugin hook failed');
      }
    }
  }

  runPacketHooks(context: PacketHookContext): PacketDecision {
    let decision: PacketDecision = { action: 'continue' };
    for (const registration of this.hooks) {
      if (registration.direction && registration.direction !== context.direction) continue;
      try {
        const result = registration.handler(context);
        if (result && typeof result === 'object' && 'then' in result) {
          this.logger.warn('async packet hooks are not supported in v0.1; result ignored');
          continue;
        }
        if (result?.action === 'drop') return { action: 'drop' };
        if (result?.action === 'replace') {
          context.packet.data = result.data;
          decision = { action: 'replace', data: result.data };
        }
      } catch (error) {
        this.logger.warn({ error: errorMessage(error) }, 'packet plugin hook failed');
      }
    }
    return decision;
  }

  get hookCount(): number {
    return this.hooks.length;
  }
}
