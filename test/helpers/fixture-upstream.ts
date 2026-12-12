import mc, { type Server, type ServerClient } from 'minecraft-protocol';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { getMinecraftData } from '../../src/protocol/versions.js';

export interface CapturedPacket {
  name: string;
  data: any;
}

export interface FixtureUpstream {
  server: Server;
  address: AddressInfo;
  packets: CapturedPacket[];
  clients: Set<ServerClient>;
  close: () => Promise<void>;
}

export async function createFixtureUpstream(
  version = '1.21.11',
  options: { withStone?: boolean } = {},
): Promise<FixtureUpstream> {
  const data = getMinecraftData(version);
  const packets: CapturedPacket[] = [];
  const clients = new Set<ServerClient>();
  const server = mc.createServer({
    version,
    host: '127.0.0.1',
    port: 0,
    'online-mode': false,
    keepAlive: true,
    hideErrors: true,
  });

  server.on('connection', (client) => {
    clients.add(client);
    client.on('packet', (packetData, meta) => {
      if (meta.state === mc.states.PLAY) packets.push({ name: meta.name, data: packetData });
    });
    client.on('end', () => {
      clients.delete(client);
    });
  });

  server.on('playerJoin', (client) => {
    client.write('login', {
      ...data.loginPacket,
      enforceSecureChat: false,
      entityId: client.id,
      isHardcore: false,
      gameMode: 0,
      previousGameMode: 1,
      hashedSeed: [0, 0],
      maxPlayers: 5,
      viewDistance: 4,
      reducedDebugInfo: false,
      enableRespawnScreen: true,
      isDebug: false,
      isFlat: false,
    });
    client.write('position', { x: 0, y: 64, z: 0, yaw: 0, pitch: 0, flags: 0, teleportId: 1 });
    const items: any[] = Array.from({ length: 46 }, () => ({ itemCount: 0 }));
    if (options.withStone) {
      items[36] = {
        itemId: 1,
        itemCount: 16,
        addedComponentCount: 0,
        removedComponentCount: 0,
        components: [],
        removeComponents: [],
      };
    }
    client.write('window_items', { windowId: 0, stateId: 0, items, carriedItem: { itemCount: 0 } });
  });

  await once(server, 'listening');
  const address = (server as unknown as { socketServer: { address: () => AddressInfo } }).socketServer.address();

  return {
    server,
    address,
    packets,
    clients,
    close: async () => {
      for (const client of clients) client.end('test_shutdown');
      await new Promise<void>((resolve) => {
        (server as unknown as { socketServer: { close: (callback: () => void) => void } }).socketServer.close(
          () => resolve(),
        );
      });
    },
  };
}
