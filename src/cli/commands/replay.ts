import { readJournal } from '../../journal/reader.js';
import { buildReplayPlan, assertReplayVersion } from '../../replay/plan.js';
import { replayC2S, replayS2C } from '../../replay/replay.js';
import { createLogger } from '../../core/logger.js';
import { ErrorCode, ProxyError } from '../../core/errors.js';
import { parseEndpoint, printJson } from '../ui.js';

export interface ReplayCommandOptions {
  to?: string;
  listen?: string;
  direction?: 'c2s' | 's2c';
  speed?: string;
  timing?: boolean;
  packet?: string[];
  from?: string;
  toTime?: string;
  username?: string;
  version?: string;
  dryRun?: boolean;
  json?: boolean;
  remutateClicks?: boolean;
  strict?: boolean;
}

export async function runReplay(file: string, options: ReplayCommandOptions): Promise<void> {
  const journal = readJournal(file);
  const version = assertReplayVersion(journal, options.version);
  const direction = options.direction ?? 'c2s';
  const plan = buildReplayPlan(journal, {
    direction,
    packets: options.packet,
    from: options.from === undefined ? undefined : Number(options.from) * 1000,
    to: options.toTime === undefined ? undefined : Number(options.toTime) * 1000,
  });

  if (options.dryRun) {
    printJson({
      version,
      direction,
      steps: plan.steps.map((step) => ({ seq: step.seq, t: step.t, name: step.name })),
      skipped: plan.skipped,
      warnings: plan.warnings,
    });
    return;
  }

  const common = {
    journal,
    plan,
    logger: createLogger({ level: 'silent', format: 'json' }),
    speed: options.speed === undefined ? 1 : Number(options.speed),
    timing: options.timing !== false,
    username: options.username,
    remutateClicks: options.remutateClicks,
    strict: options.strict,
  };

  let report;
  if (direction === 'c2s') {
    if (!options.to) throw new ProxyError(ErrorCode.ReplayInvalid, 'c2s replay requires --to host:port');
    report = await replayC2S({ ...common, target: parseEndpoint(options.to) });
  } else {
    if (!options.listen) throw new ProxyError(ErrorCode.ReplayInvalid, 's2c replay requires --listen host:port');
    report = await replayS2C({ ...common, listen: parseEndpoint(options.listen) });
  }

  printJson(report);
  if (report.failed > 0) process.exitCode = 5;
}
