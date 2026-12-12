import mc, { type Client } from 'minecraft-protocol';
import { once } from 'node:events';

export interface FixtureClient {
  client: Client;
  packets: Array<{ name: string; data: any }>;
}

export async function createFixtureClient(options: {
  port: number;
  version?: string;
  username?: string;
}): Promise<FixtureClient> {
  const client = mc.createClient({
    host: '127.0.0.1',
    port: options.port,
    version: options.version ?? '1.21.11',
    username: options.username ?? 'FixtureBot',
    auth: 'offline',
    keepAlive: true,
    hideErrors: true,
  });
  const packets: Array<{ name: string; data: any }> = [];
  client.on('packet', (data, meta) => {
    if (meta.state === mc.states.PLAY) packets.push({ name: meta.name, data });
  });
  await once(client, 'login');
  return { client, packets };
}

export async function waitFor(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const startedAt = Date.now();
  while (!predicate()) {
    if (Date.now() - startedAt > timeoutMs) throw new Error('Timed out waiting for condition');
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
  }
}
