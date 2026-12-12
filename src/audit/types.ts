import type { TypedEmitter, EventMap } from '../core/typed-emitter.js';

export type ItemStack = Record<string, unknown> | null;
export type ClickOrigin = 'client' | 'raw_duplicate' | 'mutator' | 'replay' | 'rule';

export type ResyncCause =
  | 'window_items'
  | 'set_content'
  | 'set_slot'
  | 'set_cursor_item'
  | 'set_player_inventory'
  | 'window_open'
  | 'window_close'
  | 'transaction_rejected'
  | 'state_id_mismatch'
  | 'prediction_mismatch'
  | 'dimension_change'
  | 'respawn'
  | 'join'
  | 'held_item_slot'
  | 'manual'
  | 'timeout_legacy'
  | 'disconnect'
  | 'unknown';

export interface WindowState {
  windowId: number;
  type: string;
  title: unknown;
  slotCount: number;
  authoritativeSlots: ItemStack[];
  visibleSlots: ItemStack[];
  forwardedSlots: ItemStack[];
  authoritativeCursor: ItemStack;
  visibleCursor: ItemStack;
  forwardedCursor: ItemStack;
  stateId: number | null;
  revision: number;
  serverConfirmedRevision: number;
  openedAt: number;
}

export interface NormalizedClick {
  windowId: number;
  slot: number;
  button: number;
  mode: number;
  actionId?: number | undefined;
  stateId?: number | undefined;
  changedSlots?: Array<{ location: number; item: ItemStack }> | undefined;
  cursorItem?: ItemStack | undefined;
}

export interface PendingClick extends NormalizedClick {
  clickId: string;
  origin: ClickOrigin;
  sentAt: number;
  status: 'pending' | 'confirmed' | 'corrected' | 'unacknowledged' | 'rejected';
}

export interface GhostItem {
  windowId: number;
  slot: number;
  visible: ItemStack;
  authoritative: ItemStack;
  detectedAt: number;
}

export interface Divergence {
  windowId: number;
  slot: number;
  visible: ItemStack;
  forwarded: ItemStack;
  authoritative: ItemStack;
  reason: string;
}

export interface ResyncEvent {
  windowId: number;
  cause: ResyncCause;
  full: boolean;
  revisionBefore: number;
  revisionAfter: number;
  changedSlots: number[];
  at: number;
}

export interface AuditStats {
  windowsOpened: number;
  clicksSent: number;
  confirmed: number;
  corrected: number;
  unacknowledged: number;
  rejected: number;
  timedOutLegacy: number;
  duplicatesForwarded: number;
  resyncs: number;
  ghostsDetected: number;
  divergencesSuspected: number;
}

export interface AuditReport extends AuditStats {
  version: string;
  resyncsByCause: Record<string, number>;
  ghostsActive: number;
  pending: number;
  lastActivityAt: number;
}

export interface WindowAuditEvents extends EventMap {
  'window:open': (event: { windowId: number; type: string; title: unknown; slots: number }) => void;
  'window:close': (event: { windowId: number; reason: string }) => void;
  'window:slots': (event: { windowId: number; cause: ResyncCause; changedSlots: number[] }) => void;
  'click:pending': (event: PendingClick) => void;
  'click:confirmed': (event: PendingClick & { latencyMs: number; source: string }) => void;
  'click:corrected': (event: PendingClick & { reason: string }) => void;
  'click:unacknowledged': (event: PendingClick) => void;
  'click:rejected': (event: PendingClick & { reason: string }) => void;
  'inventory:resync': (event: ResyncEvent) => void;
  'inventory:divergence': (event: Divergence) => void;
  'ghost:detected': (event: GhostItem) => void;
  'ghost:cleared': (event: GhostItem) => void;
  'audit:ready': () => void;
  error: (error: Error) => void;
}

export type AuditEmitter = TypedEmitter<WindowAuditEvents>;

export function isEmptyItem(item: ItemStack | undefined): boolean {
  if (item === null || item === undefined) return true;
  const count = item.itemCount ?? item.count;
  return count === 0;
}

export function itemIdentity(item: ItemStack | undefined): string {
  if (isEmptyItem(item)) return 'empty';
  const value = item as Record<string, unknown>;
  return `${String(value.itemId ?? value.id ?? '?')}:${String(value.itemCount ?? value.count ?? '?')}`;
}

export function cloneItem(item: ItemStack | undefined): ItemStack {
  if (item === null || item === undefined) return null;
  return JSON.parse(JSON.stringify(item)) as Record<string, unknown>;
}
