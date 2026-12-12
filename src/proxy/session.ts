import mc, { type Client, type ServerClient } from 'minecraft-protocol';
import type { Logger } from 'pino';
import { ErrorCode, ProxyError, errorMessage } from '../core/errors.js';
import { newId } from '../core/ids.js';
import { createMonotonicClock, type MonotonicClock } from '../core/time.js';
import type { ProxyConfig, Direction } from '../config/schema.js';
import { FILTERED_C2S, FILTERED_S2C, type PacketEmission, type PacketMeta } from './packets.js';
import { PacketScheduler } from './scheduler.js';
import type { JournalWriter } from '../journal/writer.js';
import type { RuleEngine } from '../rules/engine.js';
import { WindowAudit } from '../audit/window-audit.js';
import { WindowMutator } from '../mutator/window-mutator.js';
import type { ClickOrigin } from '../audit/types.js';
import type { PluginManager } from '../plugins/manager.js';
import type { MetricsRegistry } from '../core/metrics.js';

export type SessionState =
  | 'downstream_login'
  | 'upstream_connecting'
  | 'playing'
  | 'reconfiguring'
  | 'closing'
  | 'closed';

export interface SessionHooks {
  onInbound?: ((session: ProtocolSession, packet: {
    seq: number;
    direction: Direction;
    meta: PacketMeta;
    data: unknown;
  }) => void) | undefined;
  onForward?: ((session: ProtocolSession, emission: PacketEmission, direction: Direction) => void) | undefined;
  onClose?: ((session: ProtocolSession, reason: string) => void) | undefined;
}

type ClientWithInternalEnd = Client & { _end?: (reason?: string) => void };

export class ProtocolSession {
  readonly id = newId();
  readonly clock: MonotonicClock = createMonotonicClock();
  readonly audit: WindowAudit | null;
  readonly mutator: WindowMutator | null;
  state: SessionState = 'downstream_login';
  upstream: Client | null = null;

  private readonly logger: Logger;
  private readonly scheduler: PacketScheduler;
  private readonly c2sBuffer: Array<{ meta: PacketMeta; data: unknown }> = [];
  private upstreamReady = false;
  private downstreamKickForwarded = false;
  private reconfigureQueue: Array<{ name: string; data: unknown }> = [];
  private sequence = 0;
  private journal: JournalWriter | null = null;
  private closePromise: Promise<void> | null = null;
  private attachedEngine: RuleEngine | null = null;
  private closeTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    readonly downstream: ServerClient,
    private readonly config: ProxyConfig,
    logger: Logger,
    private readonly hooks: SessionHooks = {},
    private readonly getEngine?: () => RuleEngine | null,
    private readonly plugins?: PluginManager,
    private readonly metrics?: MetricsRegistry,
  ) {
    this.logger = logger.child({ sessionId: this.id });
    this.scheduler = new PacketScheduler(config.proxy.limits.packetQueue, (direction, emission) =>
      this.writeEmission(direction, emission),
    );

    this.audit = config.audit.enabled
      ? new WindowAudit({
          version: config.proxy.minecraft.version,
          pendingClickTimeoutMs: config.audit.pendingClickTimeoutMs,
          ackWindowMs: config.audit.ackWindowMs,
          ghostDetection: config.audit.ghostDetection,
          history: config.audit.snapshotHistory,
        })
      : null;
    this.mutator = this.audit ? new WindowMutator({ version: config.proxy.minecraft.version, audit: this.audit }) : null;
    if (this.audit) {
      this.audit.on('click:pending', (event) => this.journal?.audit('click_pending', event));
      this.audit.on('click:confirmed', (event) => this.journal?.audit('click_confirmed', event));
      this.audit.on('click:corrected', (event) => this.journal?.audit('click_corrected', event));
      this.audit.on('click:unacknowledged', (event) => this.journal?.audit('click_unacknowledged', event));
      this.audit.on('click:rejected', (event) => this.journal?.audit('click_rejected', event));
      this.audit.on('inventory:resync', (event) => this.journal?.audit('inventory_resync', event));
      this.audit.on('ghost:detected', (event) => this.journal?.audit('ghost_detected', event));
      this.audit.on('inventory:divergence', (event) => this.journal?.audit('inventory_divergence', event));
    }

    downstream.on('packet', (data, meta) => this.handleDownstreamPacket(data, meta));
    downstream.once('end', (reason) => this.close(`downstream: ${reason || 'closed'}`));
    downstream.once('error', (error) => this.close(`downstream error: ${error.message}`));
  }

  attachJournal(journal: JournalWriter): void {
    this.journal = journal;
    journal.start(() => this.clock.elapsed());
    journal.marker('downstream_login', { username: this.downstream.username });
  }

  async waitClosed(): Promise<void> {
    await this.closePromise;
  }

  connectUpstream(): void {
    if (this.state !== 'downstream_login') return;
    this.state = 'upstream_connecting';
    this.journal?.marker('upstream_connecting', this.config.proxy.upstream);
    const upstreamConfig = this.config.proxy.upstream;
    const auth = this.config.proxy.auth;

    const upstream = mc.createClient({
      host: upstreamConfig.host,
      port: upstreamConfig.port,
      version: this.config.proxy.minecraft.version,
      username: auth.username,
      auth: auth.upstream === 'microsoft' ? 'microsoft' : 'offline',
      profilesFolder: auth.profilesFolder,
      keepAlive: true,
      hideErrors: true,
      onMsaCode: (data) => {
        this.logger.warn({ verificationUri: data.verification_uri, userCode: data.user_code }, 'Microsoft authentication required');
      },
    });
    this.upstream = upstream;

    upstream.once('playerJoin', () => {
      if (this.state === 'closed') return;
      this.upstreamReady = true;
      this.state = 'playing';
      this.journal?.marker('upstream_play', {});
      this.logger.debug('upstream entered play state');
      for (const packet of this.c2sBuffer.splice(0)) {
        this.handlePacket('c2s', packet.meta, packet.data);
      }
    });
    upstream.on('packet', (data, meta) => this.handleUpstreamPacket(data, meta));
    upstream.once('end', (reason) => this.close(`upstream: ${reason || 'closed'}`));
    upstream.once('error', (error) => this.close(`upstream error: ${error.message}`));
  }

  close(reason: string): void {
    if (this.state === 'closed') return;
    this.state = 'closing';
    this.attachedEngine?.detachSession(this.id);
    if (this.closeTimer) clearTimeout(this.closeTimer);
    this.scheduler.close();
    this.c2sBuffer.length = 0;
    this.reconfigureQueue = [];

    const upstream = this.upstream as ClientWithInternalEnd | null;
    if (upstream && !upstream.ended) upstream.end(reason);

    const downstream = this.downstream as ServerClient & { _end?: (reason?: string) => void };
    if (!downstream.ended) {
      if (this.downstreamKickForwarded && downstream._end) downstream._end(reason);
      else downstream.end(reason);
    }

    this.state = 'closed';
    this.logger.debug({ reason }, 'protocol session closed');
    const auditReport = this.audit?.getReport();
    this.audit?.dispose();
    this.closePromise = (async () => {
      await this.journal?.close(reason, { packets: this.sequence, audit: auditReport });
      this.hooks.onClose?.(this, reason);
    })();
  }

  private handleDownstreamPacket(data: unknown, meta: PacketMeta): void {
    if (this.state === 'closed') return;

    if (this.state === 'reconfiguring') {
      if (meta.name === 'configuration_acknowledged') {
        this.downstream.state = mc.states.CONFIGURATION;
        for (const packet of this.reconfigureQueue.splice(0)) {
          this.downstream.write(packet.name, packet.data);
        }
        return;
      }
      if (meta.name === 'finish_configuration') {
        this.downstream.state = mc.states.PLAY;
        this.state = 'playing';
        return;
      }
    }

    if (FILTERED_C2S.has(meta.name) || meta.state !== mc.states.PLAY) return;
    if (!this.upstreamReady) {
      if (this.c2sBuffer.length >= this.config.proxy.limits.packetQueue) {
        this.close('c2s_buffer_overflow');
        return;
      }
      this.c2sBuffer.push({ meta, data });
      return;
    }
    this.handlePacket('c2s', meta, data);
  }

  private handleUpstreamPacket(data: unknown, meta: PacketMeta): void {
    if (this.state === 'closed') return;

    if (meta.name === 'start_configuration') {
      this.state = 'reconfiguring';
      this.reconfigureQueue = [];
      this.downstream.write(meta.name, data);
      return;
    }

    if (this.state === 'reconfiguring') {
      if (meta.state === mc.states.CONFIGURATION) {
        this.reconfigureQueue.push({ name: meta.name, data });
      }
      return;
    }

    if (FILTERED_S2C.has(meta.name) || meta.state !== mc.states.PLAY) return;
    if (meta.name === 'transfer') {
      this.logger.warn('upstream transfer is unsupported; closing session');
      this.close('upstream transfer is unsupported by protocol-proxy');
      return;
    }
    this.handlePacket('s2c', meta, data);
  }

  private handlePacket(direction: Direction, meta: PacketMeta, data: unknown): void {
    const seq = ++this.sequence;
    this.hooks.onInbound?.(this, { seq, direction, meta, data });
    this.journal?.packet({ seq, direction, state: String(meta.state), name: meta.name, data });
    if (this.audit) {
      if (direction === 'c2s') this.audit.handleClientPacket(meta.name, data, 'client');
      else this.audit.handleServerPacket(meta.name, data);
    }
    let emissions: PacketEmission[];
    let packetData = data;
    if (this.plugins) {
      const decision = this.plugins.runPacketHooks({
        session: this,
        direction,
        packet: { name: meta.name, data: packetData },
        origin: 'network',
      });
      if (decision.action === 'drop') {
        this.metrics?.drop();
        this.journal?.marker('plugin_drop', { seq, packet: meta.name, direction });
        return;
      }
      if (decision.action === 'replace') packetData = decision.data;
    }
    this.metrics?.packet(direction);
    const engine = this.getEngine?.() ?? null;
    if (engine && this.attachedEngine !== engine) {
      this.attachedEngine?.detachSession(this.id);
      engine.attachSession(this.id, (target, delayedEmissions) => {
        try {
          this.scheduler.enqueue(target, delayedEmissions);
        } catch (error) {
          this.close(errorMessage(error));
        }
      });
      this.attachedEngine = engine;
    }

    try {
      if (engine) {
        const result = engine.apply({
          sessionId: this.id,
          seq,
          direction,
          name: meta.name,
          state: String(meta.state),
          version: this.config.proxy.minecraft.version,
          data: packetData,
          origin: 'network',
          audit: this.audit
            ? {
                pendingClicks: this.audit.getPendingClicks().length,
                ghostItems: this.audit.getGhostItems().length,
                currentWindow: this.audit.getCurrentWindow()?.windowId ?? 0,
              }
            : undefined,
          mutator: this.mutator
            ? {
                reissue: (click) => this.mutator!.reissue(click),
                resyncProbe: () => this.mutator!.resyncProbe(),
              }
            : undefined,
        });
        if (result.dropped) {
          this.metrics?.drop();
          this.journal?.marker('rule_drop', { seq, packet: meta.name, direction });
          return;
        }
        emissions = result.emissions;
        if (result.close) {
          const close = result.close;
          this.closeTimer = setTimeout(() => this.close(close.reason), close.delayMs);
        }
      } else {
        emissions = [{ name: meta.name, data: packetData, dueAt: Date.now(), origin: 'network', fromSeq: seq }];
      }
      this.scheduler.enqueue(direction, emissions);
    } catch (error) {
      this.close(errorMessage(error));
    }
  }

  private writeEmission(direction: Direction, emission: PacketEmission): void {
    if (this.state === 'closed') return;
    const target = emission.direction ?? direction;
    try {
      if (target === 'c2s') {
        if (!this.upstream || this.upstream.ended) return;
        this.upstream.write(emission.name, emission.data);
      } else {
        if (this.downstream.ended) return;
        this.downstream.write(emission.name, emission.data);
        if (emission.name === 'kick_disconnect') this.downstreamKickForwarded = true;
      }
      this.metrics?.forward();
      this.hooks.onForward?.(this, emission, target);
      this.journal?.forward({
        direction: target,
        name: emission.name,
        data: emission.data,
        fromSeq: emission.fromSeq,
        copyIndex: emission.copyIndex,
        origin: emission.origin,
        ruleTrace: emission.ruleTrace,
      });
      const clickOrigin: ClickOrigin =
        emission.origin === 'mutator' ? 'mutator' : emission.copyIndex ? 'raw_duplicate' : target === 'c2s' ? 'client' : 'rule';
      this.audit?.handleForwarded(target, emission.name, emission.data, clickOrigin);
    } catch (error) {
      throw new ProxyError(ErrorCode.PacketEncode, `Failed to forward ${emission.name}`, {
        cause: error,
        sessionId: this.id,
        details: { direction, packet: emission.name },
      });
    }
  }
}
