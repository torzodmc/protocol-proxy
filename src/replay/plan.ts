import picomatch from 'picomatch';
import type { Direction } from '../config/schema.js';
import { decodeJournalValue } from '../journal/codec.js';
import { ErrorCode, ProxyError } from '../core/errors.js';
import type { JournalContents } from '../journal/reader.js';
import type { JournalForward, JournalPacket } from '../journal/schema.js';

export interface ReplayStep {
  seq: number;
  t: number;
  name: string;
  data: unknown;
  redacted: boolean;
  forward: JournalForward;
}

export interface ReplayPlan {
  direction: Direction;
  steps: ReplayStep[];
  skipped: number;
  warnings: string[];
}

export interface ReplayPlanOptions {
  direction: Direction;
  packets?: string[] | undefined;
  from?: number | undefined;
  to?: number | undefined;
  skipRedacted?: boolean | undefined;
}

export function buildReplayPlan(journal: JournalContents, options: ReplayPlanOptions): ReplayPlan {
  const packetsBySeq = new Map<number, JournalPacket>();
  for (const record of journal.records) {
    if (record.type === 'packet') packetsBySeq.set(record.seq, record);
  }

  const forwards = journal.records.filter(
    (record): record is JournalForward => record.type === 'forward' && record.dir === options.direction,
  );
  const source = forwards.length > 0
    ? forwards
    : journal.records.filter(
        (record): record is JournalPacket => record.type === 'packet' && record.dir === options.direction,
      );

  const steps: ReplayStep[] = [];
  const warnings: string[] = [];
  let skipped = 0;

  for (const record of source) {
    const seq = record.seq;
    const t = record.t;
    if (options.from !== undefined && t < options.from) continue;
    if (options.to !== undefined && t > options.to) continue;
    if (options.packets && options.packets.length > 0 && !picomatch.isMatch(record.name, options.packets)) continue;
    if (record.name === 'keep_alive') {
      skipped += 1;
      continue;
    }
    if (options.skipRedacted !== false && record.redacted) {
      skipped += 1;
      continue;
    }

    let data = record.data;
    if (record.type === 'forward' && (data === null || data === undefined) && record.from !== undefined) {
      const original = packetsBySeq.get(record.from);
      if (!original) {
        skipped += 1;
        warnings.push(`Missing source packet ${record.from} for forward ${record.seq}`);
        continue;
      }
      data = original.data;
    }

    const forward: JournalForward = record.type === 'forward'
      ? record
      : {
          type: 'forward',
          seq: record.seq,
          t: record.t,
          dir: record.dir,
          state: record.state,
          name: record.name,
          emissionId: `em-${record.seq}`,
          data: record.data,
          origin: 'network',
          ruleTrace: [],
          redacted: record.redacted,
        };

    steps.push({
      seq,
      t,
      name: record.name,
      data: decodeJournalValue(data),
      redacted: record.redacted,
      forward,
    });
  }

  return { direction: options.direction, steps, skipped, warnings };
}

export function assertReplayVersion(journal: JournalContents, version?: string): string {
  const expected = journal.header.minecraftVersion;
  if (version && version !== expected) {
    throw new ProxyError(ErrorCode.VersionMismatch, `Journal is ${expected}, requested ${version}`, {
      details: { journalVersion: expected, requestedVersion: version },
    });
  }
  return expected;
}
