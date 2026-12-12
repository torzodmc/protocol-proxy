import { createServer, connect, type AddressInfo, type Server } from 'node:net';
import { once } from 'node:events';
import { afterEach, describe, expect, it } from 'vitest';
import { createLogger } from '../../src/core/logger.js';
import { createTransparentProxy, type TransparentProxy } from '../../src/index.js';

async function listen(server: Server): Promise<AddressInfo> {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return server.address() as AddressInfo;
}

describe('transparent TCP proxy', () => {
  let echo: Server | undefined;
  let proxy: TransparentProxy | undefined;

  afterEach(async () => {
    await proxy?.stop();
    proxy = undefined;
    if (echo) {
      echo.close();
      echo = undefined;
    }
  });

  it('forwards bytes unchanged and applies latency', async () => {
    echo = createServer((socket) => {
      socket.on('data', (chunk) => socket.write(chunk));
    });
    const echoAddress = await listen(echo);

    proxy = createTransparentProxy({
      listen: { host: '127.0.0.1', port: 0 },
      upstream: { host: '127.0.0.1', port: echoAddress.port },
      shaper: { latencyMs: 50 },
      logger: createLogger({ level: 'silent', format: 'json' }),
    });
    const proxyAddress = await proxy.start();

    const client = connect({ host: '127.0.0.1', port: proxyAddress.port });
    await once(client, 'connect');
    const startedAt = Date.now();
    client.write('hello through proxy');

    const [response] = (await once(client, 'data')) as [Buffer];
    expect(response.toString()).toBe('hello through proxy');
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(40);

    client.end();
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
    expect(proxy.metricsSnapshot().bytesC2S).toBeGreaterThan(0);
    expect(proxy.metricsSnapshot().bytesS2C).toBeGreaterThan(0);
  });
});
