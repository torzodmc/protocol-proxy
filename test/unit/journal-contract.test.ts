import { describe, expect, it } from 'vitest';
import { ErrorCode } from '../../src/core/errors.js';
import type { JournalContents } from '../../src/journal/reader.js';
import { JOURNAL_SCHEMA, JOURNAL_SCHEMA_VERSION } from '../../src/journal/schema.js';
import type {
  JournalAudit,
  JournalFooter,
  JournalForward,
  JournalHeader,
  JournalMarker,
  JournalPacket,
  JournalRecord,
} from '../../src/journal/schema.js';
import {
  FOOTER_CONTRACT,
  MARKER_CONTRACT,
  PACKET_CONTRACT,
  SESSION_CONTRACT,
  fromSuiteJournal,
  fromSuitePacket,
  isSuitePacketRecord,
  toCanonicalJson,
  toJournalValue,
  toSuiteJournal,
  toSuiteRecord,
  type SuitePacketRecord,
} from '../../src/journal/contract.js';

const header: JournalHeader = {
  type: 'header',
  schema: JOURNAL_SCHEMA,
  schemaVersion: JOURNAL_SCHEMA_VERSION,
  createdAt: '2026-12-13T12:00:00.000Z',
  sessionId: '01TEST',
  proxyVersion: '0.1.0',
  mode: 'protocol',
  minecraftVersion: '1.21.4',
  protocolVersion: 769,
  part: 1,
  continuationOf: null,
  downstream: {
    username: 'AuditBot',
    uuid: '00000000-0000-0000-0000-000000000000',
    remote: '127.0.0.1:50231',
    onlineMode: false,
  },
  upstream: { host: '127.0.0.1', port: 25565, username: 'ProxyBot', auth: 'offline' },
  capture: { inbound: true, forwards: true, audit: true, redact: true },
  rules: { files: [] },
  labels: { env: 'lab' },
};

function contents(records: JournalRecord[]): JournalContents {
  return { header, records: [header, ...records], warnings: [] };
}

describe('suite/1 journal adapter', () => {
  it('maps the header to a canonical session', () => {
    const journal = toSuiteJournal(contents([]));

    expect(journal.header).toEqual({
      v: SESSION_CONTRACT,
      sessionId: '01TEST',
      startedAt: '2026-12-13T12:00:00.000Z',
      timeUnit: 'ms',
      minecraftVersion: '1.21.4',
      protocolVersion: 769,
      generator: { name: 'protocol-proxy', version: '0.1.0' },
      direction: 'both',
      recording: 'all',
      connection: { remote: '127.0.0.1:50231', username: 'AuditBot' },
      redaction: { level: 'default', fields: [] },
      rotation: { sequence: 1 },
      notes: 'protocol-proxy mode=protocol',
    });
  });

  it('reports custom recording when capture is narrowed', () => {
    const journal = toSuiteJournal({
      ...contents([]),
      header: { ...header, capture: { ...header.capture, inbound: false } },
    });
    expect(journal.header.recording).toBe('custom');
    expect(journal.header.redaction?.level).toBe('default');
  });

  it('converts observed packets, codec tags, and redaction paths', () => {
    const record: JournalPacket = {
      type: 'packet',
      seq: 41,
      t: 1250.5,
      dir: 's2c',
      state: 'play',
      name: 'open_window',
      data: {
        windowId: 2,
        token: { $buffer: 'AQID' },
        big: { $bigint: '9007199254740993' },
        when: { $date: '2026-12-13T12:00:01.250Z' },
        gone: { $undefined: true },
        list: [{ $undefined: true }, 1],
        message: { $redacted: true, bytes: 5 },
      },
      redacted: true,
    };

    const packet = toSuiteRecord(record) as SuitePacketRecord;
    expect(packet).toMatchObject({
      v: PACKET_CONTRACT,
      seq: 41,
      t: 1250.5,
      dir: 's2c',
      state: 'play',
      name: 'open_window',
      stream: 'observed',
      origin: 'server',
      replayable: false,
      redacted: ['message'],
    });
    expect(packet.payload).toEqual({
      windowId: 2,
      token: { $b64: 'AQID' },
      big: { $bigint: '9007199254740993' },
      when: { $date: '2026-12-13T12:00:01.250Z' },
      list: [null, 1],
      message: { $redacted: true, bytes: 5 },
    });
  });

  it('resolves effective forwards against their observed source', () => {
    const source: JournalPacket = {
      type: 'packet',
      seq: 10,
      t: 100,
      dir: 'c2s',
      state: 'play',
      name: 'window_click',
      data: { windowId: 0, slot: 36, mode: 0, mouseButton: 0 },
      redacted: false,
    };
    const forward: JournalForward = {
      type: 'forward',
      seq: 11,
      t: 101,
      dir: 'c2s',
      state: 'play',
      name: 'window_click',
      emissionId: 'em-11',
      from: 10,
      data: null,
      origin: 'network',
      ruleTrace: [{ rule: 'inspect' }],
      redacted: false,
    };

    const packet = toSuiteRecord(forward, new Map([[10, source]])) as SuitePacketRecord;
    expect(packet).toMatchObject({
      seq: 11,
      dir: 'c2s',
      stream: 'effective',
      origin: 'client',
      sourceSeq: 10,
      replayable: false,
      annotations: { emissionId: 'em-11', ruleTrace: [{ rule: 'inspect' }] },
    });
    expect(packet.payload).toEqual({ windowId: 0, slot: 36, mode: 0, mouseButton: 0 });

    const rule = toSuiteRecord({ ...forward, origin: 'rule' }, new Map([[10, source]])) as SuitePacketRecord;
    expect(rule.origin).toBe('rule');
    const mutator = toSuiteRecord(
      { ...forward, origin: 'mutator', dir: 's2c' } as JournalForward,
      new Map([[10, source]]),
    ) as SuitePacketRecord;
    expect(mutator.origin).toBe('mutator');
    expect(mutator.dir).toBe('s2c');
  });

  it('rejects states, origins, and missing sources instead of guessing', () => {
    const failure = (): unknown => {
      try {
        toSuiteRecord({
          type: 'packet',
          seq: 1,
          t: 0,
          dir: 'c2s',
          state: 'weird',
          name: 'x',
          data: {},
          redacted: false,
        });
      } catch (error) {
        return error;
      }
      return null;
    };
    expect(failure()).toMatchObject({ code: ErrorCode.ContractInvalid });

    expect(() =>
      toSuiteRecord({
        type: 'forward',
        seq: 2,
        t: 0,
        dir: 'c2s',
        state: 'play',
        name: 'x',
        emissionId: 'em-2',
        data: {},
        origin: 'mystery',
        ruleTrace: [],
        redacted: false,
      }),
    ).toThrow(/unknown forward origin/);

    expect(() =>
      toSuiteRecord({
        type: 'forward',
        seq: 3,
        t: 0,
        dir: 'c2s',
        state: 'play',
        name: 'x',
        emissionId: 'em-3',
        from: 99,
        data: null,
        origin: 'network',
        ruleTrace: [],
        redacted: false,
      }),
    ).toThrow(/missing source packet 99/);

    expect(() =>
      fromSuitePacket({
        v: PACKET_CONTRACT,
        seq: 4,
        t: 0,
        dir: 'c2s',
        state: 'play',
        name: 'x',
        payload: {},
        stream: 'synthetic',
        origin: 'synthetic',
        replayable: false,
      }),
    ).toThrow(/synthetic/);
  });

  it('maps audits, markers, annotations, metrics, and footers', () => {
    const audit: JournalAudit = {
      type: 'audit',
      seq: 44,
      t: 1285,
      event: 'resync',
      windowId: 2,
      data: { cause: 'window_items' },
    };
    const marker: JournalMarker = {
      type: 'marker',
      seq: 45,
      t: 1290,
      name: 'session_start',
      data: { label: 'lab' },
    };
    const action = { type: 'action' as const, seq: 46, t: 1295, rule: 'inspect' };
    const metrics = { type: 'metrics' as const, seq: 47, t: 1300, packets: 10 };
    const footer: JournalFooter = {
      type: 'footer',
      seq: 48,
      t: 1310,
      endedAt: '2026-12-13T12:00:11.310Z',
      reason: 'downstream: closed',
      counts: { records: 7 },
      metrics: { durationMs: 1234, note: 'ignored' },
    };

    expect(toSuiteRecord(audit)).toMatchObject({
      v: MARKER_CONTRACT,
      kind: 'audit',
      label: 'resync',
      data: { cause: 'window_items', windowId: 2 },
    });
    expect(toSuiteRecord(marker)).toMatchObject({ kind: 'marker', label: 'session_start' });
    expect(toSuiteRecord(action)).toMatchObject({
      kind: 'annotation',
      label: 'action',
      data: { rule: 'inspect' },
    });
    expect(toSuiteRecord(metrics)).toMatchObject({
      kind: 'metrics',
      label: 'metrics',
      data: { packets: 10 },
    });
    expect(toSuiteRecord(footer)).toEqual({
      v: FOOTER_CONTRACT,
      endedAt: '2026-12-13T12:00:11.310Z',
      reason: 'downstream: closed',
      counts: { durationMs: 1234, records: 7 },
    });
  });

  it('round-trips a journal through suite/1 and back', () => {
    const records: JournalRecord[] = [
      {
        type: 'packet',
        seq: 10,
        t: 100,
        dir: 'c2s',
        state: 'play',
        name: 'window_click',
        data: { windowId: 0, slot: 36, token: { $buffer: 'AQID' } },
        redacted: false,
      },
      {
        type: 'forward',
        seq: 11,
        t: 101,
        dir: 'c2s',
        state: 'play',
        name: 'window_click',
        emissionId: 'em-11',
        from: 10,
        data: null,
        origin: 'network',
        ruleTrace: [],
        redacted: false,
      },
      { type: 'audit', seq: 12, t: 110, event: 'resync', windowId: 2, data: { cause: 'x' } },
      { type: 'marker', seq: 13, t: 120, name: 'session_start', data: {} },
      { type: 'action', seq: 14, t: 130, rule: 'inspect' },
      { type: 'metrics', seq: 15, t: 140, packets: 3 },
      {
        type: 'footer',
        seq: 16,
        t: 150,
        endedAt: '2026-12-13T12:00:00.150Z',
        reason: 'closed',
        counts: { records: 8 },
        metrics: { durationMs: 150 },
      },
    ];

    const first = toSuiteJournal(contents(records));
    const rebuilt = fromSuiteJournal(first);
    const second = toSuiteJournal(rebuilt);

    expect(second.header).toEqual(first.header);
    expect(second.records).toEqual(first.records);
  });

  it('rebuilds a replay-ready journal from canonical records', () => {
    const canonical = {
      header: {
        v: SESSION_CONTRACT,
        sessionId: '01TEST',
        startedAt: '2026-12-13T12:00:00.000Z',
        timeUnit: 'ms' as const,
        minecraftVersion: '1.21.4',
        protocolVersion: 769,
        generator: { name: 'packet-journal', version: '0.1.0' },
        direction: 'both' as const,
        recording: 'all' as const,
        connection: { username: 'AuditBot', remote: '127.0.0.1:50231' },
      },
      records: [
        {
          v: PACKET_CONTRACT,
          seq: 5,
          t: 10,
          dir: 'c2s' as const,
          state: 'play' as const,
          name: 'window_click',
          payload: { windowId: 0, token: { $b64: 'AQID' } },
          stream: 'observed' as const,
          origin: 'client' as const,
          replayable: false,
        },
        {
          v: PACKET_CONTRACT,
          seq: 6,
          t: 20,
          dir: 'c2s' as const,
          state: 'play' as const,
          name: 'window_click',
          payload: { windowId: 0 },
          stream: 'effective' as const,
          origin: 'rule' as const,
          sourceSeq: 5,
          replayable: false,
        },
        {
          v: MARKER_CONTRACT,
          seq: 7,
          t: 30,
          kind: 'audit' as const,
          label: 'resync',
          data: { windowId: 2 },
        },
        {
          v: FOOTER_CONTRACT,
          endedAt: '2026-12-13T12:00:00.040Z',
          reason: 'closed',
          counts: { records: 4 },
        },
      ],
    };

    const journal = fromSuiteJournal(canonical);
    expect(journal.header).toMatchObject({
      type: 'header',
      createdAt: '2026-12-13T12:00:00.000Z',
      proxyVersion: '0.1.0',
      minecraftVersion: '1.21.4',
      protocolVersion: 769,
      downstream: { username: 'AuditBot', remote: '127.0.0.1:50231' },
    });
    expect(journal.records[1]).toMatchObject({
      type: 'packet',
      dir: 'c2s',
      state: 'play',
      data: { windowId: 0, token: { $buffer: 'AQID' } },
      redacted: false,
    });
    expect(journal.records[2]).toMatchObject({
      type: 'forward',
      origin: 'rule',
      from: 5,
      data: { windowId: 0 },
    });
    expect(journal.records[3]).toMatchObject({ type: 'audit', event: 'resync' });
    expect(journal.records[4]).toMatchObject({ type: 'footer', seq: 8, t: 30 });

    expect(toJournalValue({ $b64: 'AQID' })).toEqual({ $buffer: 'AQID' });
    expect(toCanonicalJson({ $buffer: 'AQID' })).toEqual({ $b64: 'AQID' });

    const packet = canonical.records[0];
    expect(isSuitePacketRecord(packet)).toBe(true);
    expect(isSuitePacketRecord({ ...packet, state: 'weird' })).toBe(false);
  });
});
