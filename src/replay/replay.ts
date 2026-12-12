import mc, { type Client, type Server } from 'minecraft-protocol';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import type { Logger } from 'pino';
import { WindowAudit } from '../audit/window-audit.js';
import { WindowMutator } from '../mutator/window-mutator.js';
import type { Direction } from '../config/schema.js';
import { decodeJournalValue } from '../journal/codec.js';
import type { JournalContents } from '../journal/reader.js';
import type { JournalRecord } from '../journal/schema.js';
import type { ReplayPlan, ReplayStep } from './plan.js';

export interface ReplayReport {
  direction: Direction;
  sent: number;
  skipped: number;
  failed: number;
  durationMs: number;
  warnings: string[];
}

export interface ReplayOptions {
  journal: JournalContents;
  plan: ReplayPlan;
  logger: Logger;
  speed?: number | undefined;
  timing?: boolean | undefined;
  username?: string | undefined;
  remutateClicks?: boolean | undefined;
  strict?: boolean | undefined;
  onStep?: ((step: ReplayStep) => void) | undefined;
  onListening?: ((address: AddressInfo) => void) | undefined;
}

interface ReplayTracker {
  advance: (step: ReplayStep) => void;
  mutator: WindowMutator | null;
}

function createTracker(journal: JournalContents, version: string, enabled: boolean): ReplayTracker {
  if (!enabled) return { advance: () => undefined, mutator: null };
  const audit = new WindowAudit({ version });
  const mutator = new WindowMutator({ version, audit });
  const sorted = [...journal.records].sort((a, b) => {
    const seqA = 'seq' in a ? Number(a.seq) : 0;
    const seqB = 'seq' in b ? Number(b.seq) : 0;
    return seqA - seqB;
  });
  let index = 0;

  const process = (record: JournalRecord): void => {
    if (record.type === 'packet') {
      const data = decodeJournalValue(record.data);
      if (record.dir === 'c2s') audit.handleClientPacket(record.name, data, 'client');
      else audit.handleServerPacket(record.name, data);
    }
  };

  return {
    mutator,
    advance: (step: ReplayStep) => {
      while (index < sorted.length) {
        const record = sorted[index]!;
        const seq = 'seq' in record ? Number(record.seq) : 0;
        if (seq >= step.seq) break;
        process(record);
        index += 1;
      }
      const data = decodeJournalValue(step.forward.data);
      if (step.forward.dir === 'c2s') {
        audit.handleForwarded('c2s', step.name, data, step.forward.origin === 'mutator' ? 'mutator' : 'client');
      }
    },
  };
}

async function waitForPlayLogin(client: Client, timeoutMs = 10_000): Promise<void> {
  await Promise.race([
    once(client, 'login'),
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Timed out waiting for play login')), timeoutMs)),
  ]);
}

async function delayForStep(step: ReplayStep, startedAt: number, speed: number, timing: boolean): Promise<void> {
  if (!timing || speed === 0) return;
  const target = startedAt + step.t / speed;
  const delay = target - Date.now();
  if (delay > 0) await new Promise<void>((resolve) => setTimeout(resolve, delay));
}

export async function replayC2S(options: ReplayOptions & {
  target: { host: string; port: number };
}): Promise<ReplayReport> {
  const version = options.journal.header.minecraftVersion;
  const client = mc.createClient({
    host: options.target.host,
    port: options.target.port,
    version,
    username: options.username ?? options.journal.header.downstream.username as string ?? 'ReplayBot',
    auth: 'offline',
    keepAlive: true,
    hideErrors: true,
  });
  const tracker = createTracker(options.journal, version, options.remutateClicks === true);
  const startedAt = Date.now();
  const replayErrors: string[] = [];
  client.on('error', (error) => {
    replayErrors.push(error.message);
  });
  let sent = 0;
  let failed = 0;
  const warnings = [...options.plan.warnings];

  try {
    await waitForPlayLogin(client);
    for (const step of options.plan.steps) {
      await delayForStep(step, startedAt, options.speed ?? 1, options.timing !== false);
      tracker.advance(step);
      try {
        let data = step.data;
        if (options.remutateClicks && step.name === 'window_click' && tracker.mutator) {
          data = tracker.mutator.reissue(data)?.data ?? data;
        }
        client.write(step.name, data);
        sent += 1;
        options.onStep?.(step);
      } catch (error) {
        failed += 1;
        warnings.push(`Failed to send ${step.name} (seq ${step.seq}): ${error instanceof Error ? error.message : String(error)}`);
        if (options.strict) throw error;
      }
    }
  } finally {
    client.end('replay_complete');
  }

  return {
    direction: 'c2s',
    sent,
    skipped: options.plan.skipped,
    failed,
    durationMs: Date.now() - startedAt,
    warnings: [...warnings, ...replayErrors],
  };
}

export async function replayS2C(options: ReplayOptions & {
  listen: { host: string; port: number };
}): Promise<ReplayReport & { address: AddressInfo | null }> {
  const version = options.journal.header.minecraftVersion;
  const server = mc.createServer({
    version,
    host: options.listen.host,
    port: options.listen.port,
    'online-mode': false,
    keepAlive: true,
    hideErrors: true,
  });
  await once(server, 'listening');
  const address = (server as unknown as { socketServer: { address: () => AddressInfo } }).socketServer.address();
  options.onListening?.(address);
  const startedAt = Date.now();
  let sent = 0;
  let failed = 0;
  const warnings = [...options.plan.warnings];

  try {
    const [client] = (await once(server, 'playerJoin')) as [import('minecraft-protocol').ServerClient];
    for (const step of options.plan.steps) {
      await delayForStep(step, startedAt, options.speed ?? 1, options.timing !== false);
      try {
        client.write(step.name, step.data);
        sent += 1;
        options.onStep?.(step);
      } catch (error) {
        failed += 1;
        warnings.push(`Failed to send ${step.name} (seq ${step.seq}): ${error instanceof Error ? error.message : String(error)}`);
        if (options.strict) throw error;
      }
    }
    client.end('replay_complete');
  } finally {
    const socketServer = (server as unknown as { socketServer: { close: (callback: () => void) => void } }).socketServer;
    await new Promise<void>((resolve) => socketServer.close(() => resolve()));
  }

  return {
    direction: 's2c',
    sent,
    skipped: options.plan.skipped,
    failed,
    durationMs: Date.now() - startedAt,
    warnings,
    address,
  };
}

export async function createReplayListener(options: {
  version: string;
  listen: { host: string; port: number };
}): Promise<{ server: Server; address: AddressInfo }> {
  const server = mc.createServer({
    version: options.version,
    host: options.listen.host,
    port: options.listen.port,
    'online-mode': false,
    keepAlive: true,
    hideErrors: true,
  });
  await once(server, 'listening');
  const address = (server as unknown as { socketServer: { address: () => AddressInfo } }).socketServer.address();
  return { server, address };
}
