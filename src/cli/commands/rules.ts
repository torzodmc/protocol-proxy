import { createLogger } from '../../core/logger.js';
import { RuleEngine } from '../../rules/engine.js';
import { loadRuleFiles } from '../../rules/load.js';
import { readJournal } from '../../journal/reader.js';
import { decodeJournalValue } from '../../journal/codec.js';
import { printJson } from '../ui.js';

export function runRulesValidate(paths: string[], options: { json?: boolean }): void {
  const loaded = loadRuleFiles(paths);
  if (options.json) {
    printJson({ valid: true, rules: loaded.rules.length, files: loaded.files });
  } else {
    process.stdout.write(`valid: ${loaded.rules.length} rules from ${loaded.files.length} files\n`);
    for (const rule of loaded.rules) process.stdout.write(`  ${rule.id} (priority ${rule.priority})\n`);
  }
}

export function runRulesTest(paths: string[], options: { journal: string; json?: boolean }): void {
  const loaded = loadRuleFiles(paths);
  const journal = readJournal(options.journal);
  const engine = new RuleEngine(loaded.rules, {
    version: journal.header.minecraftVersion,
    logger: createLogger({ level: 'silent', format: 'json' }),
  });

  let packets = 0;
  let dropped = 0;
  let emissions = 0;
  let closes = 0;
  const actions: Record<string, number> = {};

  for (const record of journal.records) {
    if (record.type !== 'packet') continue;
    packets += 1;
    const result = engine.apply({
      sessionId: journal.header.sessionId,
      seq: record.seq,
      direction: record.dir,
      name: record.name,
      state: record.state,
      version: journal.header.minecraftVersion,
      data: decodeJournalValue(record.data),
      origin: 'network',
    });
    if (result.dropped) dropped += 1;
    if (result.close) closes += 1;
    emissions += result.emissions.length;
    for (const emission of result.emissions) {
      for (const trace of emission.ruleTrace ?? []) {
        const action = String(trace.action);
        actions[action] = (actions[action] ?? 0) + 1;
      }
    }
  }

  const summary = { rules: loaded.rules.length, packets, dropped, emissions, closes, actions };
  if (options.json) printJson(summary);
  else process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
}
