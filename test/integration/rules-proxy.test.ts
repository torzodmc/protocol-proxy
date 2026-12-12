import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Client } from 'minecraft-protocol';
import { createLogger } from '../../src/core/logger.js';
import { defaultConfig } from '../../src/config/schema.js';
import { ProtocolProxy } from '../../src/proxy/protocol-proxy.js';
import { createFixtureUpstream, type FixtureUpstream } from '../helpers/fixture-upstream.js';
import { createFixtureClient, waitFor } from '../helpers/fixture-client.js';

const DELAY_AND_DUPLICATE = `schemaVersion: 1
rules:
  - id: delay-brand
    match:
      direction: c2s
      packet: custom_payload
      where:
        channel: minecraft:brand
    actions:
      - type: delay
        ms: 100
  - id: duplicate-click
    match:
      direction: c2s
      packet: window_click
      click:
        mode: 0
        button: 0
    actions:
      - type: duplicate
        count: 1
        gapMs: 5
`;

describe('rules through a live protocol proxy', () => {
  let upstream: FixtureUpstream;
  let proxy: ProtocolProxy;
  let client: Client | undefined;
  let dir: string;

  beforeEach(async () => {
    upstream = await createFixtureUpstream('1.21.11', { withStone: true });
    dir = mkdtempSync(join(tmpdir(), 'pp-rules-'));
  });

  afterEach(async () => {
    if (client && !client.ended) client.end('test_done');
    if (proxy) await proxy.stop();
    await upstream.close();
  });

  async function startProxy(rules: string, watch = false): Promise<number> {
    writeFileSync(join(dir, 'rules.yml'), rules);
    const config = defaultConfig();
    config.proxy.listen.port = 0;
    config.proxy.upstream.port = upstream.address.port;
    config.rules.files = [join(dir, 'rules.yml')];
    config.rules.watch = watch;
    config.rules.debounceMs = 25;
    proxy = new ProtocolProxy({ config, logger: createLogger({ level: 'silent', format: 'json' }) });
    return (await proxy.start()).port;
  }

  it('applies delay and duplicate-click while forwarding other traffic unchanged', async () => {
    const port = await startProxy(DELAY_AND_DUPLICATE);
    const fixture = await createFixtureClient({ port });
    client = fixture.client;

    const startedAt = Date.now();
    client.write('custom_payload', { channel: 'minecraft:brand', data: Buffer.from('delay-me') });
    await waitFor(() => upstream.packets.some((packet) => packet.name === 'custom_payload'));
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(70);

    client.write('window_click', {
      windowId: 0,
      stateId: 0,
      slot: 36,
      mouseButton: 0,
      mode: 0,
      changedSlots: [],
      cursorItem: null,
    });
    await waitFor(() => upstream.packets.filter((packet) => packet.name === 'window_click').length === 2);
    const clicks = upstream.packets.filter((packet) => packet.name === 'window_click');
    expect(clicks[0]?.data).toEqual(clicks[1]?.data);
    expect(upstream.packets.filter((packet) => packet.name === 'custom_payload')).toHaveLength(1);
  });

  it('reissues a mutated duplicate with rebuilt predictions', async () => {
    const port = await startProxy(`schemaVersion: 1
rules:
  - id: mutate-click
    match:
      direction: c2s
      packet: window_click
      click: { mode: 0, button: 0 }
    actions:
      - type: duplicate
        count: 1
        mode: mutate
        resyncAfter: false
`);
    const fixture = await createFixtureClient({ port });
    client = fixture.client;

    client.write('window_click', {
      windowId: 0,
      stateId: 0,
      slot: 36,
      mouseButton: 0,
      mode: 0,
      changedSlots: [{ location: 36, item: null }],
      cursorItem: { itemId: 1, itemCount: 16, components: [], removeComponents: [] },
    });
    await waitFor(() => upstream.packets.filter((packet) => packet.name === 'window_click').length === 2);
    const clicks = upstream.packets.filter((packet) => packet.name === 'window_click');
    expect(clicks[0]?.data.changedSlots[0].item == null).toBe(true);
    expect(clicks[1]?.data.changedSlots[0].item.itemId).toBe(1);
    expect(clicks[1]?.data.cursorItem == null).toBe(true);
  });

  it('hot-reloads rules without restarting the proxy', async () => {
    const port = await startProxy(
      `schemaVersion: 1
rules:
  - id: drop-brand
    match: { direction: c2s, packet: custom_payload }
    actions: [{ type: drop }]
`,
      true,
    );
    const fixture = await createFixtureClient({ port });
    client = fixture.client;

    client.write('custom_payload', { channel: 'minecraft:brand', data: Buffer.from('drop-me') });
    await new Promise<void>((resolve) => setTimeout(resolve, 150));
    expect(upstream.packets.filter((packet) => packet.name === 'custom_payload')).toHaveLength(0);

    writeFileSync(
      join(dir, 'rules.yml'),
      `schemaVersion: 1
rules:
  - id: duplicate-brand
    match: { direction: c2s, packet: custom_payload }
    actions: [{ type: duplicate, count: 1 }]
`,
    );
    await new Promise<void>((resolve) => setTimeout(resolve, 300));
    client.write('custom_payload', { channel: 'minecraft:brand', data: Buffer.from('duplicate-me') });
    await waitFor(() => upstream.packets.filter((packet) => packet.name === 'custom_payload').length === 2);
  });
});
