import { ErrorCode, ProxyError } from '../core/errors.js';
import type { JournalContents } from './reader.js';
import {
  JOURNAL_SCHEMA,
  JOURNAL_SCHEMA_VERSION,
  type JournalAudit,
  type JournalForward,
  type JournalHeader,
  type JournalPacket,
  type JournalRecord,
} from './schema.js';

export const SESSION_CONTRACT = 'suite.session/1' as const;
export const PACKET_CONTRACT = 'suite.packet/1' as const;
export const MARKER_CONTRACT = 'suite.marker/1' as const;
export const FOOTER_CONTRACT = 'suite.footer/1' as const;

export type JsonValue =
  | null
  | boolean
  | number
  | string
  | JsonValue[]
  | { [key: string]: JsonValue };

export type SuiteDirection = 'c2s' | 's2c';
export type SuiteProtocolState = 'handshake' | 'status' | 'login' | 'configuration' | 'play';
export type SuiteStream = 'observed' | 'effective' | 'synthetic';
export type SuiteOrigin = 'client' | 'server' | 'rule' | 'mutator' | 'replay' | 'synthetic';
export type SuiteMarkerKind =
  | 'marker'
  | 'session'
  | 'audit'
  | 'mutation'
  | 'annotation'
  | 'drop'
  | 'error'
  | 'metrics';

export interface SuiteSessionHeader {
  v: typeof SESSION_CONTRACT;
  sessionId: string;
  startedAt: string;
  timeUnit: 'ms';
  minecraftVersion: string;
  protocolVersion: number | null;
  generator: { name: string; version: string };
  direction: 'both' | SuiteDirection;
  recording: 'all' | 'containers' | 'custom';
  connection?: { remote?: string; local?: string; username?: string };
  redaction?: { level: 'none' | 'default' | 'strict'; fields: string[] };
  rotation?: { sequence: number; previousFile?: string };
  notes?: string;
}

export interface SuitePacketRecord {
  v: typeof PACKET_CONTRACT;
  seq: number;
  /** Milliseconds since the session started. */
  t: number;
  wall?: string;
  dir: SuiteDirection;
  state: SuiteProtocolState;
  name: string;
  id?: number;
  payload: JsonValue;
  bytes?: number;
  stream: SuiteStream;
  origin: SuiteOrigin;
  sourceSeq?: number;
  raw?: string;
  rawComplete?: boolean;
  replayable: boolean;
  truncated?: boolean;
  redacted?: string[];
  annotations?: Record<string, JsonValue>;
}

export interface SuiteMarkerRecord {
  v: typeof MARKER_CONTRACT;
  seq: number;
  t: number;
  wall?: string;
  kind: SuiteMarkerKind;
  label: string;
  data: JsonValue;
}

export interface SuiteFooterRecord {
  v: typeof FOOTER_CONTRACT;
  endedAt: string;
  reason: string;
  counts: Record<string, number>;
  sha256?: string;
}

export type SuiteRecord = SuitePacketRecord | SuiteMarkerRecord | SuiteFooterRecord;

export interface SuiteJournal {
  header: SuiteSessionHeader;
  records: SuiteRecord[];
}

export interface SuiteRecordContext {
  /** Sequence used when a canonical footer has no seq of its own. */
  footerSeq?: number;
  /** Timestamp used when a canonical footer has no t of its own. */
  footerT?: number;
}

const PROTOCOL_STATES = new Set<SuiteProtocolState>([
  'handshake',
  'status',
  'login',
  'configuration',
  'play',
]);

const ORIGINS = new Set<SuiteOrigin>([
  'client',
  'server',
  'rule',
  'mutator',
  'replay',
  'synthetic',
]);

function contractError(message: string, details?: Record<string, unknown>): ProxyError {
  return new ProxyError(
    ErrorCode.ContractInvalid,
    `suite/1: ${message}`,
    details === undefined ? {} : { details },
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function undefinedTag(value: unknown): boolean {
  return isRecord(value) && Object.keys(value).length === 1 && value.$undefined === true;
}

/**
 * Convert a journal-coded value into canonical JSON.
 *
 * The journal codec uses `$buffer`; the suite uses `$b64`. `$bigint` and
 * `$date` are shared. `$undefined` becomes `null` inside arrays and is omitted
 * from objects, matching the canonical encoder.
 */
export function toCanonicalJson(value: unknown, seen = new WeakSet<object>()): JsonValue {
  if (value === undefined) return null;
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw contractError('payload contains a non-finite number');
    return value;
  }
  if (typeof value === 'bigint') return { $bigint: value.toString() };
  if (typeof value === 'function' || typeof value === 'symbol') {
    throw contractError(`payload contains a ${typeof value}`);
  }
  if (value instanceof Date) return { $date: value.toISOString() };
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
    return { $b64: Buffer.from(value).toString('base64') };
  }
  if (Array.isArray(value)) {
    return value.map((entry) => (undefinedTag(entry) ? null : toCanonicalJson(entry, seen)));
  }

  const object = value as Record<string, unknown>;
  if (seen.has(object)) throw contractError('payload contains a cycle');
  seen.add(object);

  const keys = Object.keys(object);
  if (keys.length === 1) {
    if (typeof object.$buffer === 'string') return { $b64: object.$buffer };
    if (typeof object.$bigint === 'string') return { $bigint: object.$bigint };
    if (typeof object.$date === 'string') return { $date: object.$date };
    if (object.$undefined === true) return null;
  }

  const output: Record<string, JsonValue> = {};
  for (const [key, entry] of Object.entries(object)) {
    if (entry === undefined || undefinedTag(entry)) continue;
    output[key] = toCanonicalJson(entry, seen);
  }
  seen.delete(object);
  return output;
}

/**
 * Convert canonical JSON into journal-coded values.
 *
 * This is the inverse of `toCanonicalJson` for the tags the journal codec
 * understands. Canonical payloads without raw bytes are decoded and re-encoded
 * by the proxy transport, not replayed byte-for-byte.
 */
export function toJournalValue(value: JsonValue, seen = new WeakSet<object>()): unknown {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw contractError('payload contains a non-finite number');
    return value;
  }
  if (Array.isArray(value)) return value.map((entry) => toJournalValue(entry, seen));

  const object = value as Record<string, JsonValue>;
  if (seen.has(object)) throw contractError('payload contains a cycle');
  seen.add(object);

  const keys = Object.keys(object);
  if (keys.length === 1) {
    if (typeof object.$b64 === 'string') return { $buffer: object.$b64 };
    if (typeof object.$bigint === 'string') return { $bigint: object.$bigint };
    if (typeof object.$date === 'string') return { $date: object.$date };
  }

  const output: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(object)) {
    output[key] = toJournalValue(entry, seen);
  }
  seen.delete(object);
  return output;
}

function canonicalState(state: string, seq: number): SuiteProtocolState {
  const normalized = state === 'handshaking' ? 'handshake' : state;
  if (!PROTOCOL_STATES.has(normalized as SuiteProtocolState)) {
    throw contractError(`unknown protocol state "${state}"`, { seq, state });
  }
  return normalized as SuiteProtocolState;
}

function journalState(state: SuiteProtocolState): string {
  return state === 'handshake' ? 'handshaking' : state;
}

function canonicalOrigin(origin: string, dir: SuiteDirection, seq: number): SuiteOrigin {
  if (origin === 'network') return dir === 'c2s' ? 'client' : 'server';
  if (ORIGINS.has(origin as SuiteOrigin)) return origin as SuiteOrigin;
  throw contractError(`unknown forward origin "${origin}"`, { seq, origin });
}

function journalOrigin(origin: SuiteOrigin): string {
  if (origin === 'client' || origin === 'server') return 'network';
  return origin;
}

function redactedFields(value: unknown, prefix = ''): string[] {
  if (Array.isArray(value)) {
    return value.flatMap((entry, index) => redactedFields(entry, `${prefix}[${index}]`));
  }
  if (!isRecord(value)) return [];
  if (value.$redacted === true) return prefix.length > 0 ? [prefix] : ['*'];

  return Object.entries(value).flatMap(([key, entry]) =>
    redactedFields(entry, prefix.length > 0 ? `${prefix}.${key}` : key),
  );
}

export function toSuiteHeader(header: JournalHeader): SuiteSessionHeader {
  const connection: { remote?: string; local?: string; username?: string } = {};
  if (typeof header.downstream.username === 'string') connection.username = header.downstream.username;
  if (typeof header.downstream.remote === 'string') connection.remote = header.downstream.remote;

  const session: SuiteSessionHeader = {
    v: SESSION_CONTRACT,
    sessionId: header.sessionId,
    startedAt: header.createdAt,
    timeUnit: 'ms',
    minecraftVersion: header.minecraftVersion,
    protocolVersion: Number.isFinite(header.protocolVersion) ? header.protocolVersion : null,
    generator: { name: 'protocol-proxy', version: header.proxyVersion },
    direction: 'both',
    recording:
      header.capture.inbound === false || header.capture.forwards === false ? 'custom' : 'all',
    redaction: {
      level: header.capture.redact === false ? 'none' : 'default',
      fields: [],
    },
    rotation: { sequence: header.part },
    notes: `protocol-proxy mode=${header.mode}`,
  };

  if (Object.keys(connection).length > 0) session.connection = connection;
  if (header.continuationOf !== null) session.rotation = { sequence: header.part, previousFile: header.continuationOf };
  return session;
}

function forwardAnnotations(record: JournalForward): Record<string, JsonValue> {
  const annotations: Record<string, JsonValue> = { emissionId: record.emissionId };
  if (record.copyIndex !== undefined) annotations.copyIndex = record.copyIndex;
  if (record.ruleTrace.length > 0) {
    annotations.ruleTrace = toCanonicalJson(record.ruleTrace);
  }
  return annotations;
}

function packetToSuite(
  record: JournalPacket | JournalForward,
  packetsBySeq: ReadonlyMap<number, JournalPacket>,
): SuitePacketRecord {
  const observed = record.type === 'packet';
  let payload = record.data;
  if (!observed && (payload === null || payload === undefined) && record.from !== undefined) {
    const source = packetsBySeq.get(record.from);
    if (!source) {
      throw contractError(`forward ${record.seq} references missing source packet ${record.from}`, {
        seq: record.seq,
        sourceSeq: record.from,
      });
    }
    payload = source.data;
  }

  const packet: SuitePacketRecord = {
    v: PACKET_CONTRACT,
    seq: record.seq,
    t: record.t,
    dir: record.dir,
    state: canonicalState(record.state, record.seq),
    name: record.name,
    payload: toCanonicalJson(payload),
    stream: observed ? 'observed' : 'effective',
    origin: observed
      ? record.dir === 'c2s'
        ? 'client'
        : 'server'
      : canonicalOrigin(record.origin, record.dir, record.seq),
    replayable: false,
  };

  if (record.redacted) {
    const fields = redactedFields(payload);
    packet.redacted = fields.length > 0 ? fields : ['*'];
  }

  if (!observed) {
    if (record.from !== undefined) packet.sourceSeq = record.from;
    packet.annotations = forwardAnnotations(record);
  }
  return packet;
}

function auditData(record: JournalAudit): JsonValue {
  const data = toCanonicalJson(record.data);
  if (record.windowId === undefined) return data;
  if (isRecord(data)) {
    const output = { ...data };
    if (!('windowId' in output)) output.windowId = record.windowId;
    return output;
  }
  return { windowId: record.windowId, value: data };
}

function markerRecord(
  kind: SuiteMarkerKind,
  label: string,
  record: { seq: number; t: number },
  data: JsonValue,
): SuiteMarkerRecord {
  return {
    v: MARKER_CONTRACT,
    seq: record.seq,
    t: record.t,
    kind,
    label,
    data,
  };
}

function markerTime(record: Record<string, unknown>): { seq: number; t: number } {
  const seq = record.seq;
  const t = record.t;
  if (!Number.isInteger(seq) || typeof t !== 'number' || !Number.isFinite(t)) {
    throw contractError('action/metrics record needs a numeric seq and t', { seq, t });
  }
  return { seq: seq as number, t };
}

function numericPath(value: unknown): Record<string, number> {
  const output: Record<string, number> = {};
  if (!isRecord(value)) return output;
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === 'number' && Number.isFinite(entry)) output[key] = entry;
  }
  return output;
}

function extraData(record: { [key: string]: unknown }): JsonValue {
  const output: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (key === 'type' || key === 'seq' || key === 't') continue;
    output[key] = value;
  }
  const keys = Object.keys(output);
  if (keys.length === 1 && keys[0] === 'data') return toCanonicalJson(output.data);
  return toCanonicalJson(output);
}

/**
 * Convert one protocol-proxy journal record into its suite/1 equivalent.
 *
 * Headers are returned separately by `toSuiteJournal`; passing a header here
 * yields `null`. Unknown record types are rejected instead of dropped.
 */
export function toSuiteRecord(
  record: JournalRecord,
  packetsBySeq: ReadonlyMap<number, JournalPacket> = new Map(),
): SuiteRecord | null {
  switch (record.type) {
    case 'packet':
    case 'forward':
      return packetToSuite(record, packetsBySeq);
    case 'audit':
      return markerRecord('audit', record.event, record, auditData(record));
    case 'marker':
      return markerRecord('marker', record.name, record, toCanonicalJson(record.data));
    case 'action':
      return markerRecord('annotation', 'action', markerTime(record), extraData(record));
    case 'metrics':
      return markerRecord('metrics', 'metrics', markerTime(record), extraData(record));
    case 'footer':
      return {
        v: FOOTER_CONTRACT,
        endedAt: record.endedAt,
        reason: record.reason,
        counts: { ...numericPath(record.metrics), ...numericPath(record.counts) },
      };
    case 'header':
      return null;
    default:
      throw contractError(`unknown journal record type "${(record as { type: string }).type}"`);
  }
}

/** Convert a full protocol-proxy journal into a suite/1 journal. */
export function toSuiteJournal(contents: JournalContents): SuiteJournal {
  const packetsBySeq = new Map<number, JournalPacket>();
  for (const record of contents.records) {
    if (record.type === 'packet') packetsBySeq.set(record.seq, record);
  }

  const records: SuiteRecord[] = [];
  for (const record of contents.records) {
    const converted = toSuiteRecord(record, packetsBySeq);
    if (converted !== null) records.push(converted);
  }
  return { header: toSuiteHeader(contents.header), records };
}

/** Rebuild a protocol-proxy journal header from a canonical suite header. */
export function fromSuiteHeader(header: SuiteSessionHeader): JournalHeader {
  const downstream: Record<string, unknown> = {};
  if (header.connection?.username !== undefined) downstream.username = header.connection.username;
  if (header.connection?.remote !== undefined) downstream.remote = header.connection.remote;

  return {
    type: 'header',
    schema: JOURNAL_SCHEMA,
    schemaVersion: JOURNAL_SCHEMA_VERSION,
    createdAt: header.startedAt,
    sessionId: header.sessionId,
    proxyVersion: header.generator.version,
    mode: 'protocol',
    minecraftVersion: header.minecraftVersion,
    protocolVersion: header.protocolVersion ?? 0,
    part: header.rotation?.sequence ?? 1,
    continuationOf: header.rotation?.previousFile ?? null,
    downstream,
    upstream: {},
    capture: {
      inbound: true,
      forwards: true,
      audit: true,
      redact: header.redaction?.level !== 'none',
    },
    rules: { files: [] },
    labels: {},
  };
}

/**
 * Convert a canonical packet into a journal packet.
 *
 * `observed` records become `packet`; `effective` records become `forward`.
 * Synthetic records are rejected because the proxy replay path has no honest
 * seq or wire source for them.
 */
export function fromSuitePacket(record: SuitePacketRecord): JournalPacket | JournalForward {
  if (record.stream === 'synthetic') {
    throw contractError('synthetic packets are not replayed by protocol-proxy', {
      seq: record.seq,
    });
  }

  const data = toJournalValue(record.payload);
  const state = journalState(record.state);
  const redacted = (record.redacted?.length ?? 0) > 0;

  if (record.stream === 'effective') {
    const forward: JournalForward = {
      type: 'forward',
      seq: record.seq,
      t: record.t,
      dir: record.dir,
      state,
      name: record.name,
      emissionId: `em-${record.seq}`,
      data,
      origin: journalOrigin(record.origin),
      ruleTrace: [],
      redacted,
    };
    if (record.sourceSeq !== undefined) forward.from = record.sourceSeq;
    return forward;
  }

  return {
    type: 'packet',
    seq: record.seq,
    t: record.t,
    dir: record.dir,
    state,
    name: record.name,
    data,
    redacted,
  };
}

/** Convert one canonical suite record back into a protocol-proxy journal record. */
export function fromSuiteRecord(record: SuiteRecord, context: SuiteRecordContext = {}): JournalRecord {
  switch (record.v) {
    case PACKET_CONTRACT:
      return fromSuitePacket(record);
    case MARKER_CONTRACT: {
      const data = toJournalValue(record.data);
      if (record.kind === 'audit') {
        return { type: 'audit', seq: record.seq, t: record.t, event: record.label, data };
      }
      if (record.kind === 'metrics') {
        return { type: 'metrics', seq: record.seq, t: record.t, data };
      }
      if (record.kind === 'annotation') {
        return { type: 'action', seq: record.seq, t: record.t, data };
      }
      return { type: 'marker', seq: record.seq, t: record.t, name: record.label, data };
    }
    case FOOTER_CONTRACT:
      return {
        type: 'footer',
        seq: context.footerSeq ?? 0,
        t: context.footerT ?? 0,
        endedAt: record.endedAt,
        reason: record.reason,
        counts: { ...record.counts },
        metrics: {},
      };
  }
}

/**
 * Rebuild a replay-ready journal from canonical records.
 *
 * The returned shape matches `readJournal`, so existing replay plans and the
 * CLI can consume a canonical export without a second code path.
 */
export function fromSuiteJournal(journal: SuiteJournal): JournalContents {
  const header = fromSuiteHeader(journal.header);
  const records: JournalRecord[] = [header];
  let maxSeq = 0;
  let lastT = 0;

  for (const record of journal.records) {
    if (record.v === PACKET_CONTRACT || record.v === MARKER_CONTRACT) {
      maxSeq = Math.max(maxSeq, record.seq);
      lastT = Math.max(lastT, record.t);
    }
    records.push(fromSuiteRecord(record, { footerSeq: maxSeq + 1, footerT: lastT }));
  }

  return { header, records, warnings: [] };
}

/** True when a value has a usable suite/1 packet envelope. */
export function isSuitePacketRecord(value: unknown): value is SuitePacketRecord {
  if (!isRecord(value)) return false;
  if (value.v !== PACKET_CONTRACT) return false;
  if (!Number.isInteger(value.seq) || (value.seq as number) < 0) return false;
  if (typeof value.t !== 'number' || !Number.isFinite(value.t) || value.t < 0) return false;
  if (value.dir !== 'c2s' && value.dir !== 's2c') return false;
  if (!PROTOCOL_STATES.has(value.state as SuiteProtocolState)) return false;
  if (typeof value.name !== 'string' || value.name.length === 0) return false;
  if (!('payload' in value)) return false;
  if (value.stream !== 'observed' && value.stream !== 'effective' && value.stream !== 'synthetic') {
    return false;
  }
  return ORIGINS.has(value.origin as SuiteOrigin) && typeof value.replayable === 'boolean';
}
