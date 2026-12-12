import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Client } from 'minecraft-protocol';
import { createLogger } from '../../src/core/logger.js';
import { defaultConfig } from '../../src/config/schema.js';
import { createProxy, type ProxyHandle } from '../../src/factory.js';
import type { ProxyPlugin } from '../../src/plugins/types.js';
import { createFixtureUpstream, type FixtureUpstream } from '../helpers/fixture-upstream.js';
import { createFixtureClient } from '../helpers/fixture-client.js';

describe('library API and plugins', () => {
  let upstream: FixtureUpstream;
  let proxy: ProxyHandle;
  let client: Client | undefined;

  beforeEach(async () => {
    upstream = await createFixtureUpstream();
  });

  afterEach(async () => {
    if (client && !client.ended) client.end('test_done');
    await proxy?.stop();
    await upstream.close();
  });

  it('supports plugin packet hooks and the metrics endpoint', async () => {
    const config = defaultConfig();
    config.proxy.listen.port = 0;
    config.proxy.upstream.port = upstream.address.port;
    config.metrics.enabled = true;
    config.metrics.port = 0;

    let sessionsStarted = 0;
    const plugin: ProxyPlugin = {
      name: 'drop-brand',
      setup: (api) => {
        api.onSessionStart(() => {
          sessionsStarted += 1;
        });
        api.onPacket((context) => {
          if (context.packet.name === 'custom_payload') return { action: 'drop' };
        });
      },
    };

    proxy = await createProxy({ config, logger: createLogger({ level: 'silent', format: 'json' }), plugins: [plugin] });
    const address = await proxy.start();
    const fixture = await createFixtureClient({ port: address.port });
    client = fixture.client;
    client.write('custom_payload', { channel: 'minecraft:brand', data: Buffer.from('drop-me') });
    await new Promise<void>((resolve) => setTimeout(resolve, 150));

    expect(upstream.packets.filter((packet) => packet.name === 'custom_payload')).toHaveLength(0);
    expect(sessionsStarted).toBe(1);

    const metricsAddress = proxy.metricsAddress();
    expect(metricsAddress).not.toBeNull();
    const health = await fetch(`http://127.0.0.1:${metricsAddress!.port}/healthz`);
    expect(health.status).toBe(200);
    const metrics = await fetch(`http://127.0.0.1:${metricsAddress!.port}/metrics`);
    expect(await metrics.text()).toContain('protocol_proxy_sessions_active');
  });
});
