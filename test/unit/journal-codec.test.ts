import { describe, expect, it } from 'vitest';
import { decodeJournalValue, encodeJournalValue } from '../../src/journal/codec.js';
import { redactPacketData } from '../../src/journal/redact.js';

describe('journal codec', () => {
  it('round-trips buffers, bigints, dates, and undefined values', () => {
    const value = {
      payload: Buffer.from([1, 2, 3]),
      id: 123n,
      when: new Date('2026-01-01T00:00:00.000Z'),
      list: [undefined, 'x'],
    };
    const decoded = decodeJournalValue(encodeJournalValue(value)) as typeof value;
    expect(decoded.payload).toEqual(value.payload);
    expect(decoded.id).toBe(value.id);
    expect(decoded.when).toEqual(value.when);
    expect(decoded.list).toEqual(value.list);
  });

  it('rejects unknown codec tags', () => {
    expect(() => decodeJournalValue({ $evil: true })).toThrow('Unknown journal codec tag');
  });
});

describe('journal redaction', () => {
  it('redacts chat text while preserving packet structure', () => {
    const result = redactPacketData('chat_message', { message: 'secret', position: 0 });
    expect(result.redacted).toBe(true);
    expect(result.data).toMatchObject({ position: 0 });
    expect((result.data as any).message.$redacted).toBe(true);
  });

  it('leaves ordinary inventory data intact', () => {
    const result = redactPacketData('window_click', { windowId: 0, slot: 4 });
    expect(result).toEqual({ data: { windowId: 0, slot: 4 }, redacted: false });
  });
});
