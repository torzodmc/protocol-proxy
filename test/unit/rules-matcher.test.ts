import { describe, expect, it } from 'vitest';
import { getPath, matchesRule, normalizeClick, testPredicate } from '../../src/rules/matcher.js';

describe('rule matcher', () => {
  it('reads nested field paths', () => {
    const data = { changedSlots: [{ item: { count: 3 } }] };
    expect(getPath(data, 'changedSlots[0].item.count')).toBe(3);
    expect(getPath(data, 'changedSlots[1].item')).toBeUndefined();
  });

  it('supports predicate operators', () => {
    expect(testPredicate(5, { gte: 4, lt: 6 })).toBe(true);
    expect(testPredicate('window_click', { startsWith: 'window_' })).toBe(true);
    expect(testPredicate('Bot123', { regex: '^Bot\\d+$' })).toBe(true);
    expect(testPredicate(undefined, { exists: false })).toBe(true);
    expect(testPredicate([1, 2], { contains: 2, length: 2 })).toBe(true);
  });

  it('matches direction, packet globs, and normalized clicks', () => {
    const match = {
      direction: 'c2s' as const,
      state: 'play' as const,
      packet: 'window_*',
      click: { button: 0, mode: 0 },
    };
    const context = {
      direction: 'c2s' as const,
      name: 'window_click',
      state: 'play',
      version: '1.21.11',
      data: { windowId: 0, stateId: 0, slot: 1, mouseButton: 0, mode: 0, changedSlots: [], cursorItem: null },
    };
    expect(matchesRule(match, context)).toBe(true);
    expect(matchesRule(match, { ...context, direction: 's2c' })).toBe(false);
    expect(normalizeClick(context.data).button).toBe(0);
  });
});
