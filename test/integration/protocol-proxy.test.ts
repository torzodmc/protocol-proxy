import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLogger } from '../../src/core/logger.js';
import { readJournal } from '../../src/journal/reader.js';
import { inspectJournal } from '../../src/journal/inspect.js';
import { defaultConfig } from '../../src/config/schema.js';
import { ProtocolProxy } from '../../src/proxy/protocol-proxy.js';
import { createFixtureUpstream, type FixtureUpstream } from '../helpers/fixture-upstream.js';
import { createFixtureClient, waitFor } from '../helpers/fixture-client.js';
import type { Client } from 'minecraft-protocol';

describe('protocol-aware proxy', () => {
  let upstream: FixtureUpstream;
  let proxy: ProtocolProxy;
  let client: Client | undefined;

  beforeEach(async () => {
    upstream = await createFixtureUpstream();
    const config = defaultConfig();
    config.proxy.listen.port = 0;
    config.proxy.upstream.port = upstream.address.port;
    proxy = new ProtocolProxy({ config, logger: createLogger({ level: 'silent', format: 'json' }) });
    await proxy.start();
  });

  afterEach(async () => {
    if (client && !client.ended) client.end('test_done');
    await proxy.stop();
    await upstream.close();
  });

  it('forwards play login and regular packets in both directions', async () => {
    const address = proxy.address();
    expect(address).not.toBeNull();
    const fixture = await createFixtureClient({ port: address!.port });
    client = fixture.client;

    expect(fixture.packets.some((packet) => packet.name === 'login')).toBe(true);
    await waitFor(() => fixture.packets.some((packet) => packet.name === 'position'));

    client.write('custom_payload', { channel: 'minecraft:brand', data: Buffer.from('fixture') });
    await waitFor(() => upstream.packets.some((packet) => packet.name === 'custom_payload'));

    const forwarded = upstream.packets.find((packet) => packet.name === 'custom_payload');
    expect(forwarded?.data.channel).toBe('minecraft:brand');
    expect(forwarded?.data.data.toString()).toBe('fixture');
    expect(proxy.sessionCount).toBe(1);
  });

  it('records a valid journal with inbound, forward, and footer records', async () => {
    await proxy.stop();
    const dir = mkdtempSync(join(tmpdir(), 'pp-journal-'));
    const config = defaultConfig();
    config.proxy.listen.port = 0;
    config.proxy.upstream.port = upstream.address.port;
    config.journal.enabled = true;
    config.journal.dir = dir;
    proxy = new ProtocolProxy({ config, logger: createLogger({ level: 'silent', format: 'json' }) });
    const address = await proxy.start();

    const fixture = await createFixtureClient({ port: address.port });
    client = fixture.client;
    client.write('custom_payload', { channel: 'minecraft:brand', data: Buffer.from('record-me') });
    await waitFor(() => upstream.packets.some((packet) => packet.name === 'custom_payload'));
    client.end('test_done');
    await waitFor(() => proxy.sessionCount === 0);
    await proxy.stop();

    const files = readdirSync(dir).filter((file) => file.endsWith('.jsonl'));
    expect(files).toHaveLength(1);
    const path = join(dir, files[0]!);
    const journal = readJournal(path);
    expect(journal.header.minecraftVersion).toBe('1.21.11');
    expect(journal.records.some((record) => record.type === 'packet' && record.name === 'custom_payload')).toBe(true);
    expect(journal.records.some((record) => record.type === 'forward' && record.name === 'custom_payload')).toBe(true);
    expect(journal.records.at(-1)?.type).toBe('footer');

    const summary = inspectJournal(path);
    expect(summary.closeReason).toContain('downstream');
    expect(summary.packets['c2s:custom_payload']).toBe(1);
  });
});
