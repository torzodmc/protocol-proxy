import { describe, expect, it, vi } from 'vitest';
import { WindowAudit } from '../../src/audit/window-audit.js';

const STONE = { itemId: 1, itemCount: 16, addedComponentCount: 0, removedComponentCount: 0, components: [], removeComponents: [] };
const HASHED_STONE = { itemId: 1, itemCount: 16, components: [], removeComponents: [] };

function emptySlots(count = 46): Array<{ itemCount: number }> {
  return Array.from({ length: count }, () => ({ itemCount: 0 }));
}

function clickPrediction() {
  return {
    windowId: 0,
    stateId: 0,
    slot: 36,
    mouseButton: 0,
    mode: 0,
    changedSlots: [{ location: 36, item: null }],
    cursorItem: HASHED_STONE,
  };
}

describe('WindowAudit on 1.21.11', () => {
  it('detects the modern schema shape', () => {
    const audit = new WindowAudit({ version: '1.21.11' });
    expect(audit.adapter.supportsActionId).toBe(false);
    expect(audit.adapter.supportsStateId).toBe(true);
    expect(audit.adapter.supportsChangedSlots).toBe(true);
    expect(audit.adapter.supportsTransactions).toBe(false);
    expect(audit.adapter.buttonField).toBe('mouseButton');
    audit.dispose();
  });

  it('confirms a click when authoritative state matches its prediction', () => {
    const audit = new WindowAudit({ version: '1.21.11' });
    const items = emptySlots();
    items[36] = STONE;
    audit.handleServerPacket('window_items', { windowId: 0, stateId: 0, items, carriedItem: { itemCount: 0 } });
    audit.handleClientPacket('window_click', clickPrediction());

    const confirmed = emptySlots();
    audit.handleServerPacket('window_items', { windowId: 0, stateId: 1, items: confirmed, carriedItem: STONE });
    expect(audit.getStats().confirmed).toBe(1);
    expect(audit.getStats().corrected).toBe(0);
    expect(audit.getPendingClicks()).toHaveLength(0);
    audit.dispose();
  });

  it('classifies corrections and detects ghost items', () => {
    const audit = new WindowAudit({ version: '1.21.11' });
    audit.handleServerPacket('window_items', { windowId: 0, stateId: 0, items: emptySlots(), carriedItem: { itemCount: 0 } });
    audit.handleClientPacket('window_click', {
      windowId: 0,
      stateId: 0,
      slot: 36,
      mouseButton: 0,
      mode: 0,
      changedSlots: [{ location: 36, item: HASHED_STONE }],
      cursorItem: null,
    });

    audit.handleServerPacket('set_slot', { windowId: 0, stateId: 1, slot: 36, item: { itemCount: 0 } });
    expect(audit.getStats().corrected).toBe(1);
    expect(audit.getStats().rejected).toBe(0);
    expect(audit.getGhostItems()).toHaveLength(1);
    expect(audit.getGhostItems()[0]?.slot).toBe(36);
    audit.dispose();
  });

  it('marks silent modern clicks unacknowledged, not rejected', () => {
    vi.useFakeTimers();
    const audit = new WindowAudit({ version: '1.21.11', ackWindowMs: 1000 });
    audit.handleServerPacket('window_items', { windowId: 0, stateId: 0, items: emptySlots(), carriedItem: { itemCount: 0 } });
    audit.handleClientPacket('window_click', {
      windowId: 0,
      stateId: 0,
      slot: 36,
      mouseButton: 0,
      mode: 0,
      changedSlots: [],
      cursorItem: null,
    });
    vi.advanceTimersByTime(1001);
    expect(audit.getStats().unacknowledged).toBe(1);
    expect(audit.getStats().rejected).toBe(0);
    audit.dispose();
    vi.useRealTimers();
  });
});
