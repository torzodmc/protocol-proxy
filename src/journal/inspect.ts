import { readJournal } from './reader.js';

export interface JournalSummary {
  sessionId: string;
  minecraftVersion: string;
  protocolVersion: number;
  createdAt: string;
  durationMs: number;
  records: number;
  packets: Record<string, number>;
  forwards: Record<string, number>;
  markers: Record<string, number>;
  auditEvents: Record<string, number>;
  closeReason: string | null;
  warnings: string[];
}

export function inspectJournal(path: string): JournalSummary {
  const { header, records, warnings } = readJournal(path);
  const packets: Record<string, number> = {};
  const forwards: Record<string, number> = {};
  const markers: Record<string, number> = {};
  const auditEvents: Record<string, number> = {};
  let closeReason: string | null = null;
  let lastT = 0;

  for (const record of records) {
    if ('t' in record && typeof record.t === 'number') lastT = Math.max(lastT, record.t);
    if (record.type === 'packet') {
      const key = `${record.dir}:${record.name}`;
      packets[key] = (packets[key] ?? 0) + 1;
    } else if (record.type === 'forward') {
      const key = `${record.dir}:${record.name}`;
      forwards[key] = (forwards[key] ?? 0) + 1;
    } else if (record.type === 'marker') {
      markers[record.name] = (markers[record.name] ?? 0) + 1;
    } else if (record.type === 'audit') {
      auditEvents[record.event] = (auditEvents[record.event] ?? 0) + 1;
    } else if (record.type === 'footer') {
      closeReason = record.reason;
    }
  }

  return {
    sessionId: header.sessionId,
    minecraftVersion: header.minecraftVersion,
    protocolVersion: header.protocolVersion,
    createdAt: header.createdAt,
    durationMs: lastT,
    records: records.length,
    packets,
    forwards,
    markers,
    auditEvents,
    closeReason,
    warnings,
  };
}
