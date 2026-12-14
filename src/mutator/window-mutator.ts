import { ErrorCode, ProxyError } from '../core/errors.js';
import type { WindowAudit } from '../audit/window-audit.js';
import { cloneItem, isEmptyItem, type ItemStack, type NormalizedClick } from '../audit/types.js';

export interface ClickOptions {
  windowId?: number;
  slot: number;
  button?: number;
  mode?: number;
  stateId?: number;
  actionId?: number;
  prediction?: 'auto' | 'none';
  force?: boolean;
}

export interface PacketEnvelope {
  name: string;
  data: Record<string, unknown>;
}

export interface ClickPrediction {
  changedSlots: Array<{ location: number; item: ItemStack }>;
  cursorItem: ItemStack;
}

export interface ValidationResult {
  valid: boolean;
  errors: string[];
}

function countOf(item: ItemStack | undefined): number {
  if (isEmptyItem(item)) return 0;
  return Number((item as Record<string, unknown>).itemCount ?? (item as Record<string, unknown>).count ?? 0);
}

function itemIdOf(item: ItemStack | undefined): unknown {
  if (isEmptyItem(item)) return undefined;
  return (item as Record<string, unknown>).itemId ?? (item as Record<string, unknown>).id;
}

function withCount(item: ItemStack, count: number): ItemStack {
  if (count <= 0 || isEmptyItem(item)) return null;
  const source = item as Record<string, unknown>;
  if ('itemCount' in source || !('count' in source)) return { ...source, itemCount: count };
  return { ...source, count };
}

/**
 * True when the item carries any component patch. The wire shape differs by
 * source (counts, arrays, or decoded objects), so check all of them: an empty
 * `components: []` is a plain item, but a populated patch cannot be represented
 * by the empty hash arrays this version emits.
 */
function hasComponentPatch(item: ItemStack): boolean {
  if (isEmptyItem(item)) return false;
  const source = item as Record<string, unknown>;
  if (Number(source.addedComponentCount ?? 0) > 0) return true;
  if (Number(source.removedComponentCount ?? 0) > 0) return true;
  for (const key of ['components', 'removeComponents'] as const) {
    const value = source[key];
    if (Array.isArray(value) && value.length > 0) return true;
    if (typeof value === 'string' && value.length > 0) return true;
    if (
      value !== null &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      Object.keys(value).length > 0
    ) {
      return true;
    }
  }
  return false;
}

function toHashedSlot(item: ItemStack): ItemStack {
  if (isEmptyItem(item)) return null;
  const itemId = itemIdOf(item);
  const count = countOf(item);
  if (hasComponentPatch(item)) {
    throw new ProxyError(
      ErrorCode.MutatorInvalid,
      `Component hashing is unavailable for item ${String(itemId)}; refusing to send empty component hashes`,
    );
  }
  return {
    itemId,
    itemCount: count,
    components: [],
    removeComponents: [],
  };
}

/**
 * @deprecated Legacy click builder, retained for existing rules and
 * `--remutate-clicks`. The suite path builds clicks in `packet-mutator`; this
 * class is not used by canonical journal export or suite replay.
 */
export class WindowMutator {
  private readonly audit: WindowAudit;
  private nextActionId = 1;

  constructor(options: { version: string; audit: WindowAudit }) {
    this.audit = options.audit;
  }

  get version(): string {
    return this.audit.adapter.version;
  }

  validate(options: ClickOptions): ValidationResult {
    const errors: string[] = [];
    const windowId = options.windowId ?? this.audit.getCurrentWindow()?.windowId ?? 0;
    const window = this.audit.getWindow(windowId);
    if (!window) errors.push(`window ${windowId} is not open`);
    if (!Number.isInteger(options.slot)) errors.push('slot must be an integer');
    if (window && (options.slot < 0 || options.slot >= window.slotCount)) {
      errors.push(`slot ${options.slot} is outside window ${windowId}`);
    }
    const mode = options.mode ?? 0;
    if (![0, 4, 6].includes(mode) && options.prediction !== 'none') {
      errors.push(`click mode ${mode} is not supported for prediction in v0.1`);
    }
    if (window && window.stateId === null && this.audit.adapter.supportsStateId && !options.force) {
      errors.push('stateId is not known yet');
    }
    return { valid: errors.length === 0, errors };
  }

  simulate(options: ClickOptions): ClickPrediction {
    const windowId = options.windowId ?? this.audit.getCurrentWindow()?.windowId ?? 0;
    const window = this.audit.getWindow(windowId);
    if (!window) throw new ProxyError(ErrorCode.MutatorInvalid, `Window ${windowId} is not open`);
    if (!this.audit.adapter.supportsChangedSlots) {
      throw new ProxyError(ErrorCode.MutatorInvalid, `Version ${this.version} has no changedSlots prediction`);
    }

    const slots = window.forwardedSlots.map((item) => cloneItem(item));
    const cursor = cloneItem(window.forwardedCursor);
    const slotIndex = options.slot;
    const slotItem = slots[slotIndex] ?? null;
    const button = options.button ?? 0;
    const mode = options.mode ?? 0;
    const changed = new Map<number, ItemStack>();
    let nextCursor = cursor;

    const setSlot = (item: ItemStack): void => {
      slots[slotIndex] = item;
      changed.set(slotIndex, item);
    };

    if (mode === 0 && button === 0) {
      setSlot(cursor);
      nextCursor = slotItem;
    } else if (mode === 0 && button === 1) {
      if (isEmptyItem(cursor) && !isEmptyItem(slotItem)) {
        const count = countOf(slotItem);
        const pickedUp = Math.ceil(count / 2);
        nextCursor = withCount(slotItem, pickedUp);
        setSlot(withCount(slotItem, count - pickedUp));
      } else if (!isEmptyItem(cursor) && isEmptyItem(slotItem)) {
        setSlot(withCount(cursor, 1));
        nextCursor = withCount(cursor, countOf(cursor) - 1);
      } else if (!isEmptyItem(cursor) && itemIdOf(cursor) === itemIdOf(slotItem)) {
        if (countOf(slotItem) < 64) {
          setSlot(withCount(slotItem, countOf(slotItem) + 1));
          nextCursor = withCount(cursor, countOf(cursor) - 1);
        }
      }
    } else if (mode === 4) {
      if (button === 1) setSlot(null);
      else setSlot(withCount(slotItem, countOf(slotItem) - 1));
    } else if (mode === 6) {
      if (!isEmptyItem(cursor)) {
        let remaining = 64 - countOf(cursor);
        const cursorId = itemIdOf(cursor);
        for (let index = 0; index < slots.length && remaining > 0; index += 1) {
          const candidate = slots[index] ?? null;
          if (itemIdOf(candidate) !== cursorId) continue;
          const move = Math.min(countOf(candidate), remaining);
          if (move <= 0) continue;
          const updated = withCount(candidate, countOf(candidate) - move);
          slots[index] = updated;
          changed.set(index, updated);
          nextCursor = withCount(cursor, countOf(nextCursor) + move);
          remaining -= move;
        }
      }
    } else {
      throw new ProxyError(ErrorCode.MutatorInvalid, `Click mode ${mode} is not supported for simulation`);
    }

    const changedSlots = [...changed.entries()].map(([location, item]) => ({ location, item: toHashedSlot(item) }));
    return { changedSlots, cursorItem: toHashedSlot(nextCursor) };
  }

  buildClick(options: ClickOptions): PacketEnvelope {
    const validation = this.validate(options);
    if (!validation.valid && !options.force) {
      throw new ProxyError(ErrorCode.MutatorInvalid, validation.errors.join('; '), {
        details: { errors: validation.errors },
      });
    }

    const windowId = options.windowId ?? this.audit.getCurrentWindow()?.windowId ?? 0;
    const window = this.audit.getWindow(windowId);
    const adapter = this.audit.adapter;
    const prediction = options.prediction === 'none'
      ? { changedSlots: [], cursorItem: null }
      : this.simulate(options);

    const data: Record<string, unknown> = {
      windowId,
      slot: options.slot,
      mode: options.mode ?? 0,
      [adapter.buttonField]: options.button ?? 0,
    };
    if (adapter.supportsStateId) data.stateId = options.stateId ?? window?.stateId ?? 0;
    if (adapter.supportsActionId) data.action = options.actionId ?? this.nextActionId++;
    if (adapter.supportsChangedSlots) data.changedSlots = prediction.changedSlots;
    if (adapter.supportsCursorItem) data.cursorItem = prediction.cursorItem;
    return { name: 'window_click', data };
  }

  async click(options: ClickOptions, send: (envelope: PacketEnvelope) => Promise<void> | void): Promise<PacketEnvelope> {
    const envelope = this.buildClick(options);
    await send(envelope);
    return envelope;
  }

  reissue(data: unknown): PacketEnvelope | null {
    try {
      const click = data as NormalizedClick;
      return this.buildClick({
        windowId: Number(click.windowId ?? 0),
        slot: Number(click.slot),
        button: Number(click.button ?? 0),
        mode: Number(click.mode ?? 0),
      });
    } catch {
      return null;
    }
  }

  resyncProbe(): PacketEnvelope | null {
    if (!this.audit.adapter.supportsStateId) return null;
    const windowId = this.audit.getCurrentWindow()?.windowId ?? 0;
    return {
      name: 'window_click',
      data: {
        windowId,
        stateId: -1,
        slot: -999,
        [this.audit.adapter.buttonField]: 2,
        mode: 5,
        changedSlots: [],
        cursorItem: null,
      },
    };
  }
}
