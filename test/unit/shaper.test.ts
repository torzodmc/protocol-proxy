import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DirectionShaper, mulberry32 } from '../../src/transport/shaper.js';

describe('DirectionShaper', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('delivers unshaped chunks immediately', () => {
    const delivered: Buffer[] = [];
    const shaper = new DirectionShaper({}, (chunk) => {
      delivered.push(chunk);
      return true;
    });
    expect(shaper.enqueue(Buffer.from('abc'))).toBe(true);
    expect(delivered.map((chunk) => chunk.toString())).toEqual(['abc']);
  });

  it('applies latency while preserving order', () => {
    const delivered: string[] = [];
    const shaper = new DirectionShaper({ latencyMs: 50 }, (chunk) => {
      delivered.push(chunk.toString());
      return true;
    });
    shaper.enqueue(Buffer.from('a'));
    shaper.enqueue(Buffer.from('b'));
    vi.advanceTimersByTime(49);
    expect(delivered).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(delivered).toEqual(['a', 'b']);
  });

  it('spaces chunks for the bandwidth cap', () => {
    const deliveredAt: number[] = [];
    const shaper = new DirectionShaper({ bandwidthKbps: 1000 }, (chunk) => {
      deliveredAt.push(Date.now());
      expect(chunk.length).toBe(1000);
      return true;
    });
    shaper.enqueue(Buffer.alloc(1000));
    shaper.enqueue(Buffer.alloc(1000));
    vi.advanceTimersByTime(0);
    expect(deliveredAt).toEqual([0]);
    vi.advanceTimersByTime(8);
    expect(deliveredAt).toEqual([0, 8]);
  });

  it('pauses on backpressure and resumes on drain', () => {
    const delivered: string[] = [];
    let accept = false;
    const shaper = new DirectionShaper({}, (chunk) => {
      delivered.push(chunk.toString());
      return accept;
    });
    shaper.enqueue(Buffer.from('a'));
    shaper.enqueue(Buffer.from('b'));
    expect(delivered).toEqual(['a']);
    expect(shaper.isPaused).toBe(true);
    accept = true;
    shaper.resume();
    expect(delivered).toEqual(['a', 'b']);
  });

  it('drops queued work when closed', () => {
    const shaper = new DirectionShaper({ latencyMs: 100 }, () => true);
    shaper.enqueue(Buffer.alloc(10));
    shaper.close();
    vi.advanceTimersByTime(1000);
    expect(shaper.pendingBytes).toBe(0);
    expect(shaper.enqueue(Buffer.alloc(1))).toBe(false);
  });

  it('uses a deterministic PRNG', () => {
    const a = mulberry32(123);
    const b = mulberry32(123);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
  });
});
