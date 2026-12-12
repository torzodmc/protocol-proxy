import { createProxy, loadConfig } from '@torzodmc/protocol-proxy';

const config = loadConfig({
  overrides: {
    journal: { enabled: true, dir: './journals' },
    rules: { files: ['examples/rules/delay-and-duplicate-click.yml'], watch: false },
  },
});

const proxy = await createProxy({ config });
const address = await proxy.start();
console.log(`Proxy listening on ${address.address}:${address.port}`);

proxy.plugins.onSessionStart((session) => {
  console.log(`session ${session.id} started`);
  session.audit?.on('click:corrected', (event) => {
    console.log('click corrected', event.clickId, event.reason);
  });
});

process.once('SIGINT', async () => {
  await proxy.stop();
  process.exit(0);
});
