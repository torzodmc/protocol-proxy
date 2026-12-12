import { TypedEmitter } from '../core/typed-emitter.js';
import { createWindowAdapter, normalizeClick, type WindowPacketAdapter } from './version-adapter.js';
import {
  cloneItem,
  isEmptyItem,
  itemIdentity,
  type AuditReport,
  type AuditStats,
  type ClickOrigin,
  type Divergence,
  type GhostItem,
  type ItemStack,
  type NormalizedClick,
  type PendingClick,
  type ResyncCause,
  type ResyncEvent,
  type WindowAuditEvents,
  type WindowState,
} from './types.js';

export interface WindowAuditOptions {
  version: string;
  pendingClickTimeoutMs?: number;
  ackWindowMs?: number;
  ghostDetection?: boolean;
  history?: number;
  now?: () => number;
}

function emptyWindow(windowId: number, at: number): WindowState {
  return {
    windowId,
    type: 'player',
    title: null,
    slotCount: 46,
    authoritativeSlots: Array(46).fill(null),
    visibleSlots: Array(46).fill(null),
    forwardedSlots: Array(46).fill(null),
    authoritativeCursor: null,
    visibleCursor: null,
    forwardedCursor: null,
    stateId: null,
    revision: 0,
    serverConfirmedRevision: 0,
    openedAt: at,
  };
}

export class WindowAudit extends TypedEmitter<WindowAuditEvents> {
  readonly adapter: WindowPacketAdapter;
  private readonly now: () => number;
  private readonly ackWindowMs: number;
  private readonly pendingClickTimeoutMs: number;
  private readonly ghostDetection: boolean;
  private readonly history: number;
  private readonly windows = new Map<number, WindowState>();
  private readonly pending = new Map<string, PendingClick>();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly ghosts = new Map<string, GhostItem>();
  private readonly divergences = new Map<string, Divergence>();
  private readonly resyncEvents: ResyncEvent[] = [];
  private readonly stats: AuditStats = {
    windowsOpened: 0,
    clicksSent: 0,
    confirmed: 0,
    corrected: 0,
    unacknowledged: 0,
    rejected: 0,
    timedOutLegacy: 0,
    duplicatesForwarded: 0,
    resyncs: 0,
    ghostsDetected: 0,
    divergencesSuspected: 0,
  };
  private readonly resyncsByCause: Record<string, number> = {};
  private clickCounter = 0;
  private currentWindowId = 0;
  private lastActivityAt = 0;

  constructor(options: WindowAuditOptions) {
    super();
    this.adapter = createWindowAdapter(options.version);
    this.now = options.now ?? (() => Date.now());
    this.ackWindowMs = options.ackWindowMs ?? 1000;
    this.pendingClickTimeoutMs = options.pendingClickTimeoutMs ?? 5000;
    this.ghostDetection = options.ghostDetection ?? true;
    this.history = options.history ?? 32;
    this.windows.set(0, emptyWindow(0, this.now()));
    this.emit('audit:ready');
  }

  handleServerPacket(name: string, data: unknown): void {
    this.lastActivityAt = this.now();
    if (this.adapter.openWindowPackets.includes(name)) return this.openWindow(data);
    if (this.adapter.closeWindowPackets.includes(name)) return this.closeWindow(Number((data as any)?.windowId ?? 0), 'server_close');

    switch (name) {
      case 'window_items':
      case 'set_content':
        return this.fullWindowUpdate(data, name === 'window_items' ? 'window_items' : 'set_content');
      case 'set_slot':
        return this.partialSlotUpdate(data);
      case 'set_cursor_item':
        return this.cursorUpdate(data);
      case 'set_player_inventory':
        return this.playerInventoryUpdate(data);
      case 'transaction':
      case 'confirm_transaction':
        return this.legacyTransaction(data);
      case 'held_item_slot':
        return;
      case 'respawn':
      case 'login':
        return this.reset(name);
      default:
        return;
    }
  }

  handleClientPacket(name: string, data: unknown, origin: ClickOrigin = 'client'): PendingClick | undefined {
    this.lastActivityAt = this.now();
    if (name !== 'window_click') return undefined;
    return this.registerClick(normalizeClick(data), origin);
  }

  handleForwarded(direction: 'c2s' | 's2c', name: string, data: unknown, origin: ClickOrigin): void {
    if (direction !== 'c2s' || name !== 'window_click' || origin === 'client') return;
    this.handleClientPacket(name, data, origin);
  }

  getWindow(windowId: number): WindowState | undefined {
    return this.windows.get(windowId);
  }

  getCurrentWindow(): WindowState | undefined {
    return this.windows.get(this.currentWindowId) ?? this.windows.get(0);
  }

  getVisibleSlots(windowId = this.currentWindowId): readonly ItemStack[] {
    return this.requireWindow(windowId).visibleSlots;
  }

  getForwardedSlots(windowId = this.currentWindowId): readonly ItemStack[] {
    return this.requireWindow(windowId).forwardedSlots;
  }

  getAuthoritativeSlots(windowId = this.currentWindowId): readonly ItemStack[] {
    return this.requireWindow(windowId).authoritativeSlots;
  }

  getCursor(windowId = this.currentWindowId): ItemStack {
    return this.requireWindow(windowId).visibleCursor;
  }

  getPendingClicks(): readonly PendingClick[] {
    return [...this.pending.values()];
  }

  getGhostItems(): readonly GhostItem[] {
    return [...this.ghosts.values()];
  }

  getDivergences(): readonly Divergence[] {
    return [...this.divergences.values()];
  }

  getResyncs(limit = this.history): readonly ResyncEvent[] {
    return this.resyncEvents.slice(-limit);
  }

  getStats(): AuditStats {
    return { ...this.stats };
  }

  getReport(): AuditReport {
    return {
      version: this.adapter.version,
      ...this.getStats(),
      resyncsByCause: { ...this.resyncsByCause },
      ghostsActive: this.ghosts.size,
      pending: this.pending.size,
      lastActivityAt: this.lastActivityAt,
    };
  }

  reset(reason: string): void {
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    this.pending.clear();
    this.windows.clear();
    this.ghosts.clear();
    this.divergences.clear();
    this.windows.set(0, emptyWindow(0, this.now()));
    this.currentWindowId = 0;
    this.markResync(0, reason === 'respawn' ? 'respawn' : reason === 'login' ? 'join' : 'manual', true, []);
  }

  dispose(): void {
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    this.pending.clear();
    this.removeAllListeners();
  }

  private requireWindow(windowId: number): WindowState {
    let window = this.windows.get(windowId);
    if (!window) {
      window = emptyWindow(windowId, this.now());
      this.windows.set(windowId, window);
    }
    return window;
  }

  private openWindow(data: unknown): void {
    const packet = (data ?? {}) as Record<string, unknown>;
    const windowId = Number(packet.windowId ?? 0);
    const window = this.requireWindow(windowId);
    window.type = String(packet.inventoryType ?? packet.windowType ?? 'unknown');
    window.title = packet.windowTitle ?? packet.title ?? null;
    window.openedAt = this.now();
    this.currentWindowId = windowId;
    this.stats.windowsOpened += 1;
    this.markResync(windowId, 'window_open', true, []);
    this.emit('window:open', { windowId, type: window.type, title: window.title, slots: window.slotCount });
  }

  private closeWindow(windowId: number, reason: string): void {
    for (const click of this.pending.values()) {
      if (click.windowId === windowId) this.rejectClick(click, 'window_closed');
    }
    this.windows.delete(windowId);
    if (this.currentWindowId === windowId) this.currentWindowId = 0;
    this.markResync(windowId, 'window_close', true, []);
    this.emit('window:close', { windowId, reason });
  }

  private registerClick(click: NormalizedClick, origin: ClickOrigin): PendingClick {
    const window = this.requireWindow(click.windowId);
    const pending: PendingClick = {
      ...click,
      clickId: `clk-${++this.clickCounter}`,
      origin,
      sentAt: this.now(),
      status: 'pending',
    };
    this.pending.set(pending.clickId, pending);
    this.stats.clicksSent += 1;
    if (origin === 'raw_duplicate') this.stats.duplicatesForwarded += 1;
    this.applyPrediction(window, pending, origin === 'client');

    const timeout = this.adapter.supportsTransactions ? this.pendingClickTimeoutMs : this.ackWindowMs;
    this.timers.set(
      pending.clickId,
      setTimeout(() => {
        if (!this.pending.has(pending.clickId)) return;
        if (this.adapter.supportsTransactions) this.rejectClick(pending, 'timeout');
        else this.unacknowledgeClick(pending);
      }, timeout),
    );
    this.emit('click:pending', pending);
    return pending;
  }

  private applyPrediction(window: WindowState, click: PendingClick, includeVisible: boolean): void {
    for (const change of click.changedSlots ?? []) {
      if (change.location < 0 || change.location >= window.slotCount) continue;
      window.forwardedSlots[change.location] = cloneItem(change.item);
      if (includeVisible) window.visibleSlots[change.location] = cloneItem(change.item);
    }
    if (click.cursorItem !== undefined) {
      window.forwardedCursor = cloneItem(click.cursorItem);
      if (includeVisible) window.visibleCursor = cloneItem(click.cursorItem);
    }
  }

  private fullWindowUpdate(data: unknown, cause: ResyncCause): void {
    const packet = (data ?? {}) as Record<string, unknown>;
    const windowId = Number(packet.windowId ?? 0);
    const window = this.requireWindow(windowId);
    const items = (packet.items ?? packet.slots ?? []) as ItemStack[];
    const hadSnapshot = window.revision > 0;
    window.slotCount = Math.max(items.length, window.slotCount);
    window.authoritativeSlots = items.map((item) => cloneItem(item));
    window.authoritativeCursor = cloneItem((packet.carriedItem ?? packet.cursorItem ?? null) as ItemStack);
    if (packet.stateId !== undefined) window.stateId = Number(packet.stateId);
    window.revision += 1;
    this.markResync(windowId, cause, true, items.map((_item, index) => index));
    this.resolvePending(windowId, true);
    if (hadSnapshot) this.analyzeGhosts(windowId);

    // A full server snapshot replaces every view. Ghosts detected above remain
    // in the report even though the client has now been corrected.
    window.visibleSlots = items.map((item) => cloneItem(item));
    window.forwardedSlots = items.map((item) => cloneItem(item));
    window.visibleCursor = cloneItem(window.authoritativeCursor);
    window.forwardedCursor = cloneItem(window.authoritativeCursor);
  }

  private partialSlotUpdate(data: unknown): void {
    const packet = (data ?? {}) as Record<string, unknown>;
    const windowId = Number(packet.windowId ?? 0);
    const slot = Number(packet.slot ?? -1);
    const window = this.requireWindow(windowId);
    if (slot >= 0 && slot < window.authoritativeSlots.length) {
      window.authoritativeSlots[slot] = cloneItem(packet.item as ItemStack);
    }
    if (packet.stateId !== undefined) window.stateId = Number(packet.stateId);
    window.revision += 1;
    this.markResync(windowId, 'set_slot', false, [slot]);
    this.resolvePending(windowId, false, slot);
    this.analyzeGhosts(windowId);
    if (slot >= 0 && slot < window.forwardedSlots.length) {
      window.forwardedSlots[slot] = cloneItem(packet.item as ItemStack);
    }
  }

  private cursorUpdate(data: unknown): void {
    const packet = (data ?? {}) as Record<string, unknown>;
    const window = this.getCurrentWindow() ?? this.requireWindow(0);
    window.authoritativeCursor = cloneItem(packet.contents as ItemStack);
    window.revision += 1;
    this.markResync(window.windowId, 'set_cursor_item', false, []);
    this.resolvePending(window.windowId, false, undefined, true);
    this.analyzeGhosts(window.windowId);
    window.forwardedCursor = cloneItem(packet.contents as ItemStack);
  }

  private playerInventoryUpdate(data: unknown): void {
    const packet = (data ?? {}) as Record<string, unknown>;
    const window = this.requireWindow(0);
    const slot = Number(packet.slotId ?? -1);
    if (slot >= 0 && slot < window.authoritativeSlots.length) {
      window.authoritativeSlots[slot] = cloneItem(packet.contents as ItemStack);
    }
    window.revision += 1;
    this.markResync(0, 'set_player_inventory', false, [slot]);
    this.resolvePending(0, false, slot);
    this.analyzeGhosts(0);
    if (slot >= 0 && slot < window.forwardedSlots.length) {
      window.forwardedSlots[slot] = cloneItem(packet.contents as ItemStack);
    }
  }

  private legacyTransaction(data: unknown): void {
    const packet = (data ?? {}) as Record<string, unknown>;
    const actionId = Number(packet.action ?? packet.actionId ?? -1);
    const accepted = packet.accepted !== false;
    for (const click of this.pending.values()) {
      if (click.actionId === actionId) {
        if (accepted) this.confirmClick(click, 'transaction');
        else this.rejectClick(click, 'transaction_rejected');
        return;
      }
    }
  }

  private resolvePending(windowId: number, full: boolean, slot?: number, cursor = false): void {
    for (const click of [...this.pending.values()]) {
      if (click.windowId !== windowId) continue;
      const touched = full || cursor || (click.changedSlots ?? []).some((change) => change.location === slot);
      if (!touched) continue;
      if (this.predictionMatches(click)) this.confirmClick(click, full ? 'window_items' : 'broadcast');
      else this.correctClick(click, full ? 'state_id_mismatch' : 'prediction_mismatch');
    }
  }

  private predictionMatches(click: PendingClick): boolean {
    const window = this.requireWindow(click.windowId);
    for (const change of click.changedSlots ?? []) {
      const actual = window.authoritativeSlots[change.location];
      if (itemIdentity(actual) !== itemIdentity(change.item)) return false;
    }
    if (click.cursorItem !== undefined && itemIdentity(window.authoritativeCursor) !== itemIdentity(click.cursorItem)) {
      return false;
    }
    return true;
  }

  private confirmClick(click: PendingClick, source: string): void {
    this.finishClick(click);
    click.status = 'confirmed';
    this.stats.confirmed += 1;
    this.emit('click:confirmed', { ...click, latencyMs: this.now() - click.sentAt, source });
  }

  private correctClick(click: PendingClick, reason: string): void {
    this.finishClick(click);
    click.status = 'corrected';
    this.stats.corrected += 1;
    this.emit('click:corrected', { ...click, reason });
  }

  private unacknowledgeClick(click: PendingClick): void {
    this.finishClick(click);
    click.status = 'unacknowledged';
    this.stats.unacknowledged += 1;
    this.emit('click:unacknowledged', click);
  }

  private rejectClick(click: PendingClick, reason: string): void {
    this.finishClick(click);
    click.status = 'rejected';
    this.stats.rejected += 1;
    if (reason === 'timeout') this.stats.timedOutLegacy += 1;
    this.emit('click:rejected', { ...click, reason });
    this.markResync(click.windowId, reason === 'transaction_rejected' ? 'transaction_rejected' : 'timeout_legacy', false, []);
  }

  private finishClick(click: PendingClick): void {
    this.pending.delete(click.clickId);
    const timer = this.timers.get(click.clickId);
    if (timer) clearTimeout(timer);
    this.timers.delete(click.clickId);
  }

  private analyzeGhosts(windowId: number): void {
    if (!this.ghostDetection) return;
    const window = this.requireWindow(windowId);
    const count = Math.max(window.visibleSlots.length, window.authoritativeSlots.length);
    for (let slot = 0; slot < count; slot += 1) {
      const key = `${windowId}:${slot}`;
      const visible = window.visibleSlots[slot] ?? null;
      const forwarded = window.forwardedSlots[slot] ?? null;
      const authoritative = window.authoritativeSlots[slot] ?? null;
      const differs = itemIdentity(visible) !== itemIdentity(authoritative);

      if (differs && !isEmptyItem(visible)) {
        if (!this.ghosts.has(key)) {
          const ghost: GhostItem = { windowId, slot, visible, authoritative, detectedAt: this.now() };
          this.ghosts.set(key, ghost);
          this.stats.ghostsDetected += 1;
          this.emit('ghost:detected', ghost);
        }
      } else if (this.ghosts.has(key)) {
        const ghost = this.ghosts.get(key)!;
        this.ghosts.delete(key);
        this.emit('ghost:cleared', ghost);
      }

      if (differs && itemIdentity(forwarded) !== itemIdentity(visible) && !this.divergences.has(key)) {
        const divergence: Divergence = {
          windowId,
          slot,
          visible,
          forwarded,
          authoritative,
          reason: 'downstream_divergence_suspected',
        };
        this.divergences.set(key, divergence);
        this.stats.divergencesSuspected += 1;
        this.emit('inventory:divergence', divergence);
      }
    }
  }

  private markResync(windowId: number, cause: ResyncCause, full: boolean, changedSlots: number[]): void {
    const window = this.requireWindow(windowId);
    const event: ResyncEvent = {
      windowId,
      cause,
      full,
      revisionBefore: window.revision - 1,
      revisionAfter: window.revision,
      changedSlots,
      at: this.now(),
    };
    this.resyncEvents.push(event);
    if (this.resyncEvents.length > this.history) this.resyncEvents.shift();
    this.stats.resyncs += 1;
    this.resyncsByCause[cause] = (this.resyncsByCause[cause] ?? 0) + 1;
    this.emit('inventory:resync', event);
    this.emit('window:slots', { windowId, cause, changedSlots });
  }
}
