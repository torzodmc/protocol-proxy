import { inspectJournal } from '../../journal/inspect.js';
import { readJournal } from '../../journal/reader.js';
import { printJson } from '../ui.js';

export function runJournalInspect(file: string, options: { summary?: boolean; timeline?: boolean; json?: boolean }): void {
  if (options.timeline) {
    const { records } = readJournal(file);
    for (const record of records) {
      if (options.json) process.stdout.write(`${JSON.stringify(record)}\n`);
      else process.stdout.write(`${record.type} ${'t' in record ? record.t : ''} ${JSON.stringify(record)}\n`);
    }
    return;
  }

  const summary = inspectJournal(file);
  if (options.json) {
    printJson(summary);
    return;
  }
  process.stdout.write(`Session: ${summary.sessionId}\n`);
  process.stdout.write(`Minecraft: ${summary.minecraftVersion} (protocol ${summary.protocolVersion})\n`);
  process.stdout.write(`Created: ${summary.createdAt}\n`);
  process.stdout.write(`Duration: ${summary.durationMs}ms\n`);
  process.stdout.write(`Records: ${summary.records}\n`);
  process.stdout.write(`Close reason: ${summary.closeReason ?? 'not closed'}\n`);
  process.stdout.write(`Packets: ${JSON.stringify(summary.packets)}\n`);
  process.stdout.write(`Forwards: ${JSON.stringify(summary.forwards)}\n`);
  process.stdout.write(`Markers: ${JSON.stringify(summary.markers)}\n`);
  for (const warning of summary.warnings) process.stdout.write(`warning: ${warning}\n`);
}
