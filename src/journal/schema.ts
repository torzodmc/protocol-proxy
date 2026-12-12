export const JOURNAL_SCHEMA = 'protocol-proxy/journal';
export const JOURNAL_SCHEMA_VERSION = 1;

export interface JournalHeader {
  type: 'header';
  schema: typeof JOURNAL_SCHEMA;
  schemaVersion: number;
  createdAt: string;
  sessionId: string;
  proxyVersion: string;
  mode: 'protocol' | 'transparent';
  minecraftVersion: string;
  protocolVersion: number;
  part: number;
  continuationOf: string | null;
  downstream: Record<string, unknown>;
  upstream: Record<string, unknown>;
  capture: Record<string, unknown>;
  rules: Record<string, unknown>;
  labels: Record<string, string>;
}

export interface JournalPacket {
  type: 'packet';
  seq: number;
  t: number;
  dir: 'c2s' | 's2c';
  state: string;
  name: string;
  data: unknown;
  redacted: boolean;
}

export interface JournalForward {
  type: 'forward';
  seq: number;
  t: number;
  dir: 'c2s' | 's2c';
  state: string;
  name: string;
  emissionId: string;
  from?: number | undefined;
  copyIndex?: number | undefined;
  data: unknown;
  origin: string;
  ruleTrace: Array<Record<string, unknown>>;
  redacted: boolean;
}

export interface JournalMarker {
  type: 'marker';
  seq: number;
  t: number;
  name: string;
  data: unknown;
}

export interface JournalAudit {
  type: 'audit';
  seq: number;
  t: number;
  event: string;
  windowId?: number | undefined;
  data: unknown;
}

export interface JournalFooter {
  type: 'footer';
  seq: number;
  t: number;
  endedAt: string;
  reason: string;
  counts: Record<string, unknown>;
  metrics: Record<string, unknown>;
}

export type JournalRecord = JournalHeader | JournalPacket | JournalForward | JournalMarker | JournalAudit | JournalFooter | {
  type: 'action' | 'metrics';
  [key: string]: unknown;
};
