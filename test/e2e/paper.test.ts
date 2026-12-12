import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import mc, { type Client } from 'minecraft-protocol';
import { once } from 'node:events';
import { createLogger } from '../../src/core/logger.js';
import { defaultConfig } from '../../src/config/schema.js';
import { createProxy, type ProxyHandle } from '../../src/factory.js';
import { readJournal } from '../../src/journal/reader.js';
import { buildReplayPlan } from '../../src/replay/plan.js';
import { replayC2S } from '../../src/replay/replay.js';

const PAPER_PORT = Number(process.env.PAPER_PORT ?? 25_565);
const logger = createLogger({ level: 'silent', format: 'json' });

describe('Paper 1.21.11 acceptance', () => {
  let proxy: ProxyHandle | undefined;
  let client: Client | undefined;

  afterEach(async () => {
    if (client && !client.ended) client.end('test_done');
    await proxy?.stop();
  });

  it('forwards vanilla-protocol traffic, records, applies delay + duplicate-click, and replays', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pp-paper-e2e-'));
    const rulesPath = join(dir, 'rules.yml');
    writeFileSync(
      rulesPath,
      `schemaVersion: 1
rules:
  - id: delay-brand
    match: { direction: c2s, packet: custom_payload }
    actions: [{ type: delay, ms: 100 }]
  - id: duplicate-click
    match:
      direction: c2s
      packet: window_click
      click: { mode: 0, button: 0 }
    actions: [{ type: duplicate, count: 1, gapMs: 5 }]
`,
    );

    const config = defaultConfig();
    config.proxy.listen.port = 0;
    config.proxy.upstream.port = PAPER_PORT;
    config.journal.enabled = true;
    config.journal.dir = dir;
    config.rules.files = [rulesPath];
    config.rules.watch = false;

    proxy = await createProxy({ config, logger });
    const address = await proxy.start();
    client = mc.createClient({
      host: '127.0.0.1',
      port: address.port,
      version: '1.21.11',
      username: 'PaperBot',
      auth: 'offline',
      keepAlive: true,
      hideErrors: true,
    });
    client.on('error', () => undefined);
    await once(client, 'login');

    const brand = Buffer.concat([Buffer.from([9]), Buffer.from('paper-e2e')]);
    client.write('custom_payload', { channel: 'minecraft:brand', data: brand });
    await new Promise<void>((resolve) => setTimeout(resolve, 300));
    client.write('window_click', {
      windowId: 0,
      stateId: 0,
      slot: 36,
      mouseButton: 0,
      mode: 0,
      changedSlots: [],
      cursorItem: null,
    });
    await new Promise<void>((resolve) => setTimeout(resolve, 500));
    client.end('paper_e2e_done');
    await new Promise<void>((resolve) => setTimeout(resolve, 300));
    await proxy.stop();
    proxy = undefined;

    const journalFile = readdirSync(dir).find((file) => file.endsWith('.jsonl'));
    expect(journalFile).toBeDefined();
    const journal = readJournal(join(dir, journalFile!));
    const forwards = journal.records.filter((record) => record.type === 'forward');
    expect(forwards.filter((record) => record.name === 'custom_payload')).toHaveLength(1);
    expect(forwards.filter((record) => record.name === 'window_click')).toHaveLength(2);

    const inboundBrand = journal.records.find((record) => record.type === 'packet' && record.name === 'custom_payload');
    const forwardedBrand = forwards.find((record) => record.name === 'custom_payload');
    if (!inboundBrand || !forwardedBrand || !('t' in inboundBrand) || !('t' in forwardedBrand)) {
      throw new Error('Missing brand timing records');
    }
    expect(Number(forwardedBrand.t) - Number(inboundBrand.t)).toBeGreaterThanOrEqual(70);

    const plan = buildReplayPlan(journal, { direction: 'c2s' });
    const report = await replayC2S({
      journal,
      plan,
      logger,
      target: { host: '127.0.0.1', port: PAPER_PORT },
      timing: false,
    });
    expect(report.failed).toBe(0);
    expect(report.sent).toBeGreaterThanOrEqual(3);
  });
});
