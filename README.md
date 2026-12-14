# protocol-proxy

A standalone Minecraft Java proxy for recording, replaying, delaying, duplicating, reordering, and rewriting packets between a vanilla client or bot and a server.

Two modes:

| Mode | What it does | Packet inspection? |
| --- | --- | --- |
| **Protocol-aware proxy** | Terminates both connections, decodes play packets, applies rules, records/replays journals, audits inventory windows | Yes |
| **Transparent TCP relay** | Forwards bytes with optional latency, jitter, and bandwidth caps | No — modern Minecraft traffic is encrypted end-to-end |

The primary test target is a local **offline Paper 1.21.11 server on Java 21**. The full automated acceptance suite (bot → proxy → Paper, delay + duplicate-click, recording, replay) passes against that target.

> **Not for cheating.** No authentication bypass, identity spoofing, stealth, or anti-cheat evasion. Use locally or with permission.

## Features

- Protocol-aware and transparent modes
- CLI + YAML/JSON config with hot-reloadable rules
- Journal recording with schema versioning, redaction, rotation, and inspection
- Replay in both directions
- Rules matching direction, packet name/glob, version, raw fields, normalized click fields, and audit state
- Actions: delay, drop, duplicate, reorder, replace, inject, disconnect, log, and version-aware click mutation
- Window audit: pending/confirmed/corrected/unacknowledged clicks, resync causes, ghost items, proxy-induced divergence
- Window mutator: complete click prediction rebuilding and optional resync probes
- Library API, plugin hooks, structured logs, per-session metrics, Prometheus endpoint

## Quick start (local offline Paper)

Requirements: Node 22+, Java 21, and a vanilla 1.21.11 client.

1. Start a local Paper 1.21.11 server with `online-mode=false` on `127.0.0.1:25565`. The included script does this for you:

   ```sh
   npm ci
   npm run build
   node scripts/paper-test.mjs --accept-eula --run "echo Paper is ready"
   ```

   Or use your own server. Keep it bound to localhost.

2. Start the proxy:

   ```sh
   node dist/cli.js start \
     --listen 127.0.0.1:25566 \
     --upstream 127.0.0.1:25565 \
     --version 1.21.11 \
     --journal ./journals \
     --rules examples/rules/delay-and-duplicate-click.yml
   ```

3. In Minecraft 1.21.11, choose **Multiplayer → Direct Connect** and connect to `127.0.0.1:25566`.

The example rules delay brand/custom-payload packets by 100 ms and duplicate ordinary left-clicks. Raw duplicates are intentional fault injection: they can desync or undo an action. They are not idempotent.

## Record and replay

Journals are written as JSON Lines under `./journals` when `--journal` is used.

```sh
# Summarize a recording
node dist/cli.js journal inspect journals/<file>.mcjournal.jsonl --summary

# Replay client-to-server packets to an offline server
node dist/cli.js replay journals/<file>.mcjournal.jsonl \
  --to 127.0.0.1:25565 --direction c2s --no-timing

# Replay server-to-client packets to a client that connects to the replay listener
node dist/cli.js replay journals/<file>.mcjournal.jsonl \
  --listen 127.0.0.1:25567 --direction s2c --no-timing
```

Replay uses the recorded effective stream (`forward` records), not a second application of the current rules. Use `--remutate-clicks` to rebuild clicks through the legacy window mutator.

## Canonical suite/1 interop

Journals convert to the shared `suite/1` schema without a cross-package dependency:

```ts
import { fromSuiteJournal, readJournal, toSuiteJournal } from '@torzodmc/protocol-proxy';

const contents = readJournal('journals/session.mcjournal.jsonl');
const suite = toSuiteJournal(contents);   // suite.session/1 + suite.packet/1 + suite.marker/1
const replayable = fromSuiteJournal(suite); // same shape as readJournal()
```

Observed `packet` records become `stream: "observed"`; `forward` records become
`stream: "effective"` and keep `sourceSeq`. Payloads are decoded, so
`replayable` is always `false`: the proxy re-encodes them instead of replaying
bytes. Redacted fields are listed in `redacted`. `fromSuiteJournal()` rebuilds a
replay-ready journal, skipping synthetic records rather than guessing a source.

The proxy's own `WindowMutator` is **legacy**. It exists for old rules and
`--remutate-clicks`; it is not part of the suite path. New actions are built by
`packet-mutator` as click intents and the proxy only transports them.

## Transparent mode

```sh
node dist/cli.js start \
  --mode transparent \
  --listen 127.0.0.1:25566 \
  --upstream 127.0.0.1:25565 \
  --latency 120 --jitter 30 --bandwidth 2048
```

Transparent mode shapes raw TCP chunks only. It cannot inspect, record, replay, or modify Minecraft packets.

## Library API

```js
import { createProxy, loadConfig } from '@torzodmc/protocol-proxy';

const config = loadConfig({ overrides: { journal: { enabled: true, dir: './journals' } } });
const proxy = await createProxy({ config });
await proxy.start();

proxy.plugins.onSessionStart((session) => {
  console.log('session', session.id);
  session.audit?.on('click:corrected', (event) => console.log('corrected', event));
});

// later
await proxy.stop();
```

Plugins can drop or replace packets synchronously before rules run. See `examples/plugins/packet-logger.mjs`.

## Authentication and encryption limitations

Read this before using anything other than a local offline server:

- Transparent mode cannot inspect encrypted traffic.
- Protocol-aware mode terminates both connections. The downstream client authenticates to the proxy; the proxy authenticates to the upstream independently.
- A downstream player's Mojang session is **not** transferable to the upstream. Player identity is not preserved.
- An online-mode upstream requires the proxy's **own** Minecraft account/token. One account per concurrent session.
- Chat signing, Forge/Velocity login channels, and server `transfer` packets are not transparent.
- Recording/replay is only guaranteed for the local offline topology.

See `docs/auth-and-limits.md` for the full explanation.

## Version support

The default and tested version is **1.21.11 (protocol 774)**. `minecraft-data` supplies schemas for many older versions, and the version adapter detects their click/transaction shape, but older-version behavior is not part of the automated acceptance gate yet.

**Exact click prediction is proven through 1.21.4.** From 1.21.5 on, click slots are `HashedSlot` values with CRC32C component hashes. This package does not implement that hasher: component-bearing items are refused instead of being sent with empty hash arrays, and plain items still work.

Latest Paper 26.3 requires Java 25 and is not yet supported by `minecraft-data`; 26.1 is experimental.

## Testing

```sh
npm run lint
npm run typecheck
npm test                 # unit + in-process integration, no Java needed
npm run build
npm run paper:test       # downloads/runs Paper 1.21.11 and the real acceptance test
```

See `docs/testing.md` and `docs/acceptance.md`.

## Documentation

- `PLAN.md` — architecture, research, and implementation sequence
- `docs/configuration.md`
- `docs/rules.md`
- `docs/journal.md`
- `docs/auth-and-limits.md`
- `docs/testing.md`

Not affiliated with Mojang Studios or Microsoft. MIT licensed.
