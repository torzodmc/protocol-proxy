import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { createLogger } from '../../src/core/logger.js';
import { defaultConfig } from '../../src/config/schema.js';
import { ProtocolProxy } from '../../src/proxy/protocol-proxy.js';
import { readJournal } from '../../src/journal/reader.js';
import { buildReplayPlan } from '../../src/replay/plan.js';
import { replayC2S, replayS2C } from '../../src/replay/replay.js';
import { createFixtureUpstream } from '../helpers/fixture-upstream.js';
import { createFixtureClient, waitFor } from '../helpers/fixture-client.js';

const logger = createLogger({ level: 'silent', format: 'json' });
const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function recordSession(): Promise<string> {
  const upstream = await createFixtureUpstream('1.21.11', { withStone: true });
  const dir = mkdtempSync(join(tmpdir(), 'pp-replay-'));
  const config = defaultConfig();
  config.proxy.listen.port = 0;
  config.proxy.upstream.port = upstream.address.port;
  config.journal.enabled = true;
  config.journal.dir = dir;
  const proxy = new ProtocolProxy({ config, logger });
  const address = await proxy.start();
  const fixture = await createFixtureClient({ port: address.port });

  fixture.client.write('custom_payload', { channel: 'minecraft:brand', data: Buffer.from('replay-me') });
  fixture.client.write('window_click', {
    windowId: 0,
    stateId: 0,
    slot: 36,
    mouseButton: 0,
    mode: 0,
    changedSlots: [],
    cursorItem: null,
  });
  await waitFor(() => upstream.packets.some((packet) => packet.name === 'window_click'));
  fixture.client.end('record_done');
  await waitFor(() => proxy.sessionCount === 0);
  await proxy.stop();
  await upstream.close();

  const file = readdirSync(dir).find((name) => name.endsWith('.jsonl'));
  if (!file) throw new Error('No journal recorded');
  return join(dir, file);
}

describe('journal replay', () => {
  it('replays c2s forwards to a fresh upstream', async () => {
    const path = await recordSession();
    const upstream = await createFixtureUpstream();
    cleanups.push(() => upstream.close());
    const journal = readJournal(path);
    const plan = buildReplayPlan(journal, { direction: 'c2s' });
    const report = await replayC2S({
      journal,
      plan,
      logger,
      target: { host: '127.0.0.1', port: upstream.address.port },
      timing: false,
    });

    expect(report.failed).toBe(0);
    await waitFor(() => upstream.packets.some((packet) => packet.name === 'custom_payload'));
    await waitFor(() => upstream.packets.some((packet) => packet.name === 'window_click'));
    expect(upstream.packets.some((packet) => packet.name === 'custom_payload')).toBe(true);
    expect(upstream.packets.some((packet) => packet.name === 'window_click')).toBe(true);
  });

  it('replays s2c forwards to a connected client', async () => {
    const path = await recordSession();
    const journal = readJournal(path);
    const plan = buildReplayPlan(journal, { direction: 's2c' });
    let resolveAddress: ((address: AddressInfo) => void) | undefined;
    const addressPromise = new Promise<AddressInfo>((resolve) => {
      resolveAddress = resolve;
    });

    const replayPromise = replayS2C({
      journal,
      plan,
      logger,
      listen: { host: '127.0.0.1', port: 0 },
      timing: false,
      onListening: (address) => resolveAddress?.(address),
    });
    const address = await addressPromise;
    const fixture = await createFixtureClient({ port: address.port });
    cleanups.push(() => fixture.client.end('test_done'));
    const report = await replayPromise;

    expect(report.failed).toBe(0);
    expect(fixture.packets.some((packet) => packet.name === 'login')).toBe(true);
    expect(fixture.packets.some((packet) => packet.name === 'window_items')).toBe(true);
  });
});
