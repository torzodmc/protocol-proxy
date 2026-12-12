#!/usr/bin/env node
import { Command } from 'commander';
import { pathToFileURL } from 'node:url';
import { exitCodeForError } from './core/errors.js';
import { PROXY_VERSION } from './core/version.js';
import { runStart } from './cli/commands/start.js';
import { runVersions } from './cli/commands/versions.js';
import { runInit } from './cli/commands/init.js';
import { runDoctor } from './cli/commands/doctor.js';
import { runJournalInspect } from './cli/commands/journal.js';
import { runRulesValidate, runRulesTest } from './cli/commands/rules.js';
import { runReplay } from './cli/commands/replay.js';

export function createProgram(): Command {
  const program = new Command();
  program
    .name('protocol-proxy')
    .description('Record, replay, delay, and rewrite Minecraft Java packets.')
    .version(PROXY_VERSION);

  program
    .command('start')
    .description('Start the proxy')
    .option('-c, --config <file>', 'YAML/JSON config file')
    .option('--mode <mode>', 'protocol or transparent')
    .option('--listen <host:port>', 'listen endpoint')
    .option('--upstream <host:port>', 'upstream endpoint')
    .option('--version <version>', 'Minecraft version')
    .option('--rules <glob>', 'rules file/glob (repeatable)', (value, previous: string[] = []) => [...previous, value])
    .option('--journal <dir>', 'enable journaling to directory')
    .option('--no-journal', 'disable journaling')
    .option('--latency <ms>', 'transparent latency')
    .option('--jitter <ms>', 'transparent jitter')
    .option('--bandwidth <kbps>', 'transparent bandwidth cap')
    .option('--auth <mode>', 'offline, microsoft, or token')
    .option('--log-level <level>', 'log level')
    .option('--log-format <format>', 'auto, json, or pretty')
    .option('--json', 'machine-readable output')
    .action(runStart);

  program
    .command('versions')
    .description('List supported Minecraft versions')
    .option('--json', 'machine-readable output')
    .action(runVersions);

  program
    .command('init')
    .description('Write an example config and rule file')
    .option('--force', 'overwrite existing files')
    .action((options: { force?: boolean }) => {
      const files = runInit(options);
      for (const file of files) process.stdout.write(`wrote ${file}\n`);
    });

  program
    .command('doctor')
    .description('Check local environment and configuration')
    .option('-c, --config <file>', 'config file to validate')
    .option('--json', 'machine-readable output')
    .action(runDoctor);

  program
    .command('replay <journal>')
    .description('Replay a recorded journal')
    .option('--to <host:port>', 'upstream target for c2s replay')
    .option('--listen <host:port>', 'local listener for s2c replay')
    .option('--direction <direction>', 'c2s or s2c', 'c2s')
    .option('--speed <number>', 'timing multiplier')
    .option('--no-timing', 'ignore recorded timestamps')
    .option('--packet <glob>', 'packet name filter (repeatable)', (value, previous: string[] = []) => [...previous, value])
    .option('--from <seconds>', 'start time in seconds')
    .option('--to-time <seconds>', 'end time in seconds')
    .option('--username <name>', 'offline replay username')
    .option('--version <version>', 'override journal version (must match)')
    .option('--remutate-clicks', 'rebuild clicks through the window mutator')
    .option('--strict', 'abort on the first failed packet')
    .option('--dry-run', 'print the replay plan without connecting')
    .option('--json', 'machine-readable output')
    .action(runReplay);

  const journal = program.command('journal').description('Inspect recorded journals');
  journal
    .command('inspect <file>')
    .description('Summarize or dump a journal')
    .option('--summary', 'print summary (default)')
    .option('--timeline', 'print all records')
    .option('--json', 'machine-readable output')
    .action(runJournalInspect);

  const rules = program.command('rules').description('Validate and test packet rules');
  rules
    .command('validate <paths...>')
    .description('Validate rule files/globs')
    .option('--json', 'machine-readable output')
    .action(runRulesValidate);
  rules
    .command('test <paths...>')
    .description('Dry-run rules against a recorded journal')
    .requiredOption('--journal <file>', 'journal to test against')
    .option('--json', 'machine-readable output')
    .action(runRulesTest);

  return program;
}

export async function runCli(argv: string[] = process.argv): Promise<void> {
  await createProgram().parseAsync(argv);
}

const isEntrypoint =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntrypoint) {
  runCli().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`protocol-proxy: ${message}\n`);
    process.exitCode = exitCodeForError(error);
  });
}
