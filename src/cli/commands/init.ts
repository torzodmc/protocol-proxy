import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const EXAMPLE_CONFIG = `schemaVersion: 1
proxy:
  mode: protocol
  listen:
    host: 127.0.0.1
    port: 25566
    onlineMode: false
  upstream:
    host: 127.0.0.1
    port: 25565
  minecraft:
    version: 1.21.11
  auth:
    upstream: offline
    username: ProxyBot
rules:
  files:
    - rules/*.yml
  watch: true
journal:
  enabled: true
  dir: ./journals
logging:
  level: info
  format: auto
`;

const EXAMPLE_RULES = `schemaVersion: 1
rules:
  - id: example-delay-click
    description: Delay ordinary inventory left-clicks by 120ms
    match:
      direction: c2s
      packet: window_click
      click:
        mode: 0
        button: 0
    actions:
      - type: delay
        ms: 120
`;

export function runInit(options: { force?: boolean; cwd?: string }): string[] {
  const cwd = options.cwd ?? process.cwd();
  const files = [
    { path: join(cwd, 'protocol-proxy.yml'), contents: EXAMPLE_CONFIG },
    { path: join(cwd, 'rules', 'example.yml'), contents: EXAMPLE_RULES },
  ];

  for (const file of files) {
    mkdirSync(dirname(file.path), { recursive: true });
    writeFileSync(file.path, file.contents, { encoding: 'utf8', flag: options.force ? 'w' : 'wx' });
  }
  return files.map((file) => file.path);
}
