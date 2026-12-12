import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { ErrorCode, ProxyError } from '../core/errors.js';
import { JOURNAL_SCHEMA, JOURNAL_SCHEMA_VERSION, type JournalHeader, type JournalRecord } from './schema.js';

export interface JournalContents {
  header: JournalHeader;
  records: JournalRecord[];
  warnings: string[];
}

export function readJournal(path: string): JournalContents {
  let buffer: Buffer;
  try {
    buffer = readFileSync(path);
  } catch (error) {
    throw new ProxyError(ErrorCode.ReplayInvalid, `Cannot read journal: ${path}`, { cause: error });
  }
  if (path.endsWith('.gz')) buffer = gunzipSync(buffer);

  const lines = buffer.toString('utf8').split('\n');
  const records: JournalRecord[] = [];
  const warnings: string[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]?.trim();
    if (!line) continue;
    try {
      records.push(JSON.parse(line) as JournalRecord);
    } catch {
      if (index === lines.length - 1 || index === lines.length - 2) {
        warnings.push(`Ignored partial journal line ${index + 1}`);
      } else {
        throw new ProxyError(ErrorCode.ReplayInvalid, `Invalid journal JSON on line ${index + 1}`, {
          details: { path, line: index + 1 },
        });
      }
    }
  }

  const header = records[0];
  if (!header || header.type !== 'header') {
    throw new ProxyError(ErrorCode.ReplayInvalid, `Journal has no header: ${path}`);
  }
  if (header.schema !== JOURNAL_SCHEMA || header.schemaVersion > JOURNAL_SCHEMA_VERSION) {
    throw new ProxyError(ErrorCode.ReplayInvalid, `Unsupported journal schema: ${String(header.schema)} v${String(header.schemaVersion)}`);
  }
  return { header, records, warnings };
}
