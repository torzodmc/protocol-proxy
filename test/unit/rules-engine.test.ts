import { describe, expect, it, vi } from 'vitest';
import { createLogger } from '../../src/core/logger.js';
import { RuleEngine, type EnginePacketContext } from '../../src/rules/engine.js';
import type { Rule } from '../../src/rules/schema.js';

function context(overrides: Partial<EnginePacketContext> = {}): EnginePacketContext {
  return {
    sessionId: 'session-1',
    seq: 1,
    direction: 'c2s',
    name: 'window_click',
    state: 'play',
    version: '1.21.11',
    data: { windowId: 0, stateId: 7, slot: 36, mouseButton: 0, mode: 0, changedSlots: [], cursorItem: null },
    origin: 'network',
    ...overrides,
  };
}

function rule(id: string, actions: Rule['actions'], packet = 'window_click'): Rule {
  return {
    id,
    enabled: true,
    priority: 100,
    continue: true,
    match: { direction: 'c2s', state: 'play', packet },
    actions,
  };
}

function engine(rules: Rule[]): RuleEngine {
  return new RuleEngine(rules, {
    version: '1.21.11',
    logger: createLogger({ level: 'silent', format: 'json' }),
  });
}

describe('RuleEngine', () => {
  it('delays packets', () => {
    const before = Date.now();
    const result = engine([rule('delay', [{ type: 'delay', ms: 120 }])]).apply(context());
    expect(result.emissions).toHaveLength(1);
    expect(result.emissions[0]!.dueAt).toBeGreaterThanOrEqual(before + 110);
  });

  it('drops packets', () => {
    const result = engine([rule('drop', [{ type: 'drop' }])]).apply(context());
    expect(result.dropped).toBe(true);
    expect(result.emissions).toHaveLength(0);
  });

  it('duplicates packets without changing the original fields', () => {
    const result = engine([rule('duplicate', [{ type: 'duplicate', count: 1, gapMs: 5, mode: 'raw' }])]).apply(context());
    expect(result.emissions).toHaveLength(2);
    expect(result.emissions[1]?.copyIndex).toBe(1);
    expect(result.emissions[1]?.data).toEqual(result.emissions[0]?.data);
    expect((result.emissions[1]?.data as any).stateId).toBe(7);
  });

  it('replaces fields and marks the payload as transformed', () => {
    const result = engine([rule('replace', [{ type: 'replace', set: { slot: 10 } }])]).apply(context());
    expect((result.emissions[0]?.data as any).slot).toBe(10);
    expect(result.emissions[0]?.fromSeq).toBeUndefined();
  });

  it('injects packets before and after', () => {
    const result = engine([
      rule('inject', [
        { type: 'inject', packet: 'custom_payload', data: { channel: 'x', data: null }, at: 'before', delayMs: 0 },
      ]),
    ]).apply(context());
    expect(result.emissions[0]?.name).toBe('custom_payload');
    expect(result.emissions[1]?.name).toBe('window_click');
  });

  it('returns disconnect decisions', () => {
    const result = engine([rule('disconnect', [{ type: 'disconnect', reason: 'test', delayMs: 0 }])]).apply(context());
    expect(result.close?.reason).toBe('test');
  });

  it('reorders a completed buffer in reverse', () => {
    const rules = [rule('reorder', [{ type: 'reorder', size: 3, windowMs: 0, strategy: 'reverse' }])];
    const instance = engine(rules);
    expect(instance.apply(context({ seq: 1 })).emissions).toHaveLength(0);
    expect(instance.apply(context({ seq: 2 })).emissions).toHaveLength(0);
    const result = instance.apply(context({ seq: 3 }));
    expect(result.emissions.map((emission) => emission.fromSeq)).toEqual([3, 2, 1]);
  });

  it('flushes reorder buffers after the time window', () => {
    vi.useFakeTimers();
    const instance = engine([rule('reorder', [{ type: 'reorder', size: 3, windowMs: 50, strategy: 'reverse' }])]);
    const emitted: unknown[] = [];
    instance.attachSession('session-1', (_direction, emissions) => emitted.push(...emissions));
    instance.apply(context({ seq: 1 }));
    vi.advanceTimersByTime(51);
    expect(emitted).toHaveLength(1);
    vi.useRealTimers();
  });
});
