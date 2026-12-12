# protocol-proxy — Implementation Plan

> Status: **DRAFT FOR REVIEW** (research pass in progress; protocol-specific facts marked `[verify]`)
> Target repository: `github.com/torzodmc/protocol-proxy`
> License: MIT
> Document version: 1.0

## Review guide

If you want the shortest meaningful review, read these in order:
1. **Section 2** — stack, version target, dependencies.
2. **Section 3.1 + 8** — how the proxy actually forwards Minecraft traffic.
3. **Section 9** — journal schema and replay semantics.
4. **Sections 10–12** — rules, window audit, and mutator APIs.
5. **Section 18** — PR-by-PR build order.
6. **Section 20.2** — the few decisions I still need from you.

Everything else is supporting detail: CLI, testing, CI, auth limits, and publishing.

---

## 1. What we are building

A standalone Minecraft Java proxy that sits between a client (vanilla or bot) and a server.

Two operating modes:

| Mode | What it does | Can inspect packets? | Primary use |
|---|---|---|---|
| **Transparent TCP relay** | Forwards raw bytes; optionally adds latency, jitter, bandwidth caps | No — modern Minecraft sessions are encrypted end-to-end | Latency/desync testing against real servers |
| **Protocol-aware proxy** | Terminates the downstream connection, decodes packets, applies rules, re-encodes, opens its own upstream connection | Yes | Recording, replaying, rewriting, inventory auditing, controlled fault injection |

The protocol-aware mode is the core deliverable. The transparent mode is a small, useful complement.

### 1.1 Goals

- CLI + YAML/JSON config, hot-reloadable rules.
- Transparent mode with delay, jitter, bandwidth shaping, per-session metrics.
- Protocol-aware mode with per-session lifecycle, recording, replay, rule engine.
- Journal recording format with schema versioning, rotation, redaction, inspection.
- Replay from journal in both directions.
- Rule engine matching direction, packet name, version, field predicates, and audit state.
- Actions: delay, drop, duplicate, reorder, replace, inject, disconnect, mutate-click.
- Version-aware **Window Audit** API (pending clicks, transactions, resyncs, ghost items).
- Version-aware **Window Mutator** API (click/drag construction, legacy action-ID vs. state-ID handling).
- Library API, plugin hooks, structured logs, per-session metrics.
- Honest documentation of authentication/encryption limitations.
- Local offline Paper server as the primary acceptance target.

### 1.2 Explicit non-goals

- No authentication bypass, session-token theft, identity spoofing, or stealth.
- No anti-cheat evasion, speed hacks, X-ray, or gameplay cheating.
- No MITM of online-mode traffic without the user's own account/token for the upstream side.
- No transparent inspection of encrypted traffic — impossible by design.
- No browser UI in v0.1 (CLI + metrics endpoint only).
- No guarantee that deliberately malformed/duplicated/reordered packets keep a client connected. That is the point of the tool; desync is a valid outcome.

### 1.3 Acceptance criteria (from the brief)

1. A vanilla client connects through the proxy to a local Paper server (offline mode) and plays normally.
2. A session can be recorded to a journal and replayed.
3. A delay rule and a duplicate-click rule apply while all other traffic is forwarded unchanged.
4. Repository is public on GitHub, CI is green, README truthfully documents auth/encryption limits.

A fifth, internal criterion: all of the above must be covered by automated tests except the vanilla-client GUI check, which gets a documented manual checklist.

---

## 2. Key technical decisions

| Decision | Choice | Rationale |
|---|---|---|
| Language | TypeScript, strict | Protocol code is full of discriminated unions; types catch version/shape mistakes |
| Module system | ESM (`"type": "module"`) | `minecraft-protocol` 1.68 is ESM-friendly and requires modern Node |
| Node version | **>=22** (`engines`) | `minecraft-protocol@1.68.0` declares `node >=22`; dev machine has 24 |
| Package layout | Single package repo | No need for monorepo overhead; one publishable package |
| Repo name | `protocol-proxy` | Requested name; available on GitHub |
| npm package name | `@torzodmc/protocol-proxy` (publish later); binary `protocol-proxy` | `protocol-proxy` on npm is an unrelated AI proxy package (v3.3.19); avoid collision |
| Protocol foundation | `minecraft-protocol`, `minecraft-data`, `protodef` | De-facto PrismarineJS stack; handles handshake, encryption, compression, packet codecs |
| Version strategy | One fixed protocol version per proxy instance; transparent mode version-agnostic | Both sides must speak the same schema for packet forwarding; auto-version routing would need a handshake-prefetch layer, deferred to v0.2 |
| Config format | YAML (JSON accepted), validated with Zod, env overrides | Human-friendly rules/config; strict validation |
| Journal | JSON Lines (`.mcjournal.jsonl`), optional gzip, schema v1 | Streamable, inspectable, resilient to partial writes |
| Logging | `pino` structured JSON; pretty output on TTY | Per-session child loggers, machine-parseable |
| Tests | Vitest; in-process fixture server for integration; optional Paper E2E | Fast CI, plus real-server confidence |
| License | MIT | Permissive, standard for dev tooling |
| CI | GitHub Actions: Node 22, 24, 26, lint, typecheck, test, build | Matches engine floor and current LTS |

### 2.1 Dependencies (runtime)

- `minecraft-protocol` — protocol client/server, auth, encryption, compression.
- `minecraft-data` — version registry, packet schemas, window types.
- `protodef` — schema introspection helpers (also transitive; use directly for typing).
- `commander` — CLI.
- `yaml` — config/rules parsing.
- `zod` — config/rule/journal schema validation.
- `pino` — structured logging; `pino-pretty` for TTY formatting.
- `picomatch` — packet-name glob matching in rules.
- `semver` — rule `version` ranges.

Dev: `typescript`, `tsx`, `vitest`, `@vitest/coverage-v8`, `eslint`, `typescript-eslint`, `prettier`, `@types/node`, `mineflayer` (paper E2E only), `execa` (CLI tests).

### 2.2 Supported Minecraft versions (verified 2026-12-12)

Transparent mode: any version.

Protocol-aware mode:

| Version | Protocol | Role | Status |
|---|---:|---|---|
| **1.21.11** | 774 | **Default; Paper acceptance target** | Verified with `minecraft-protocol` 1.68 / `minecraft-data` 3.119 |
| 26.1.2 | 775 | Newer experimental target (Paper needs Java 25; client version string `26.1`) | Bot login verified against Paper 26.1.2 |
| 26.3 | — | Latest stable Paper line | **Blocked**: no `minecraft-data` protocol data yet; Paper needs Java 25 |
| Other listed versions | — | Compatibility matrix / adapter tests | Pending window-schema audit (in progress) |

`minecraft-protocol` 1.68's advertised versions:
`1.7, 1.8.8, 1.9.4, 1.10.2, 1.11.2, 1.12.2, 1.13.2, 1.14.4, 1.15.2, 1.16.5, 1.17.1, 1.18.2, 1.19, 1.19.2, 1.19.3, 1.19.4, 1.20, 1.20.1, 1.20.2, 1.20.4, 1.20.6, 1.21.1, 1.21.3, 1.21.4, 1.21.5, 1.21.6, 1.21.8, 1.21.9, 1.21.11, 26.1`.

Decision:
- **Default to 1.21.11 everywhere**: config examples, tests, Paper script, docs.
- The supported-version registry is generated from `minecraft-data`; versions with incomplete inventory schemas are marked `partial` in `protocol-proxy versions` (audit/mutator may degrade, plain forwarding still works).
- `minecraft-protocol`'s default version is `26.1`; always pass our explicit default instead of relying on the library default.
- Do not advertise 26.3 support until `minecraft-data` ships protocol data; ViaVersion on Paper does not help because the proxy must parse the client's actual version.
- Paper 1.21.11 is marked unsupported by Paper's own download API (it is behind 26.3), but it is the newest line that runs on the installed Java 21 and is fully supported by the Node protocol stack. It is a **localhost-only test target**, not a production recommendation.

Version rules:
- The proxy must be started with the same version as the upstream server and the downstream client.
- If the downstream handshake protocol version does not match the configured version, the proxy disconnects with a clear message (and logs `version_mismatch`).
- The journal header stores both the human version and the numeric protocol version. Replay refuses to run against a different version unless `--allow-version-mismatch` is passed (and warns).
- Version-specific packet field differences are handled by an adapter derived from `minecraft-data` schemas, not scattered `if (version === ...)` checks.

---

## 3. Architecture

```
                       ┌─────────────────────────────────────────────────────────┐
                       │                    protocol-proxy                        │
                       │                                                         │
  vanilla client /     │  ┌───────────────┐   ┌──────────────┐   ┌────────────┐  │
  mineflayer bot ──────┼─▶│ downstream    │──▶│  session     │──▶│  rule      │  │
  (TCP, Minecraft)     │  │ (mc server)   │   │  pipeline    │   │  engine    │  │
                       │  └───────────────┘   │              │   └─────┬──────┘  │
                       │         ▲            │  audit/store │         │          │
                       │         │            │  journal     │◀────────┘          │
                       │         │            │  scheduler   │                    │
                       │         │            └──────┬───────┘                    │
                       │         │                   │                            │
                       │         │            ┌──────▼───────┐   ┌────────────┐  │
                       │         └────────────│  upstream    │◀──│  metrics   │  │
                       │                      │  (mc client) │   │  logs      │  │
                       │                      └──────┬───────┘   └────────────┘  │
                       └─────────────────────────────┼──────────────────────────┘
                                                     │
                                              Paper server
```

Data flow per packet:

1. Decode by `minecraft-protocol`.
2. Assign session sequence and timestamp.
3. Feed the **Window Audit** inbound view (c2s and s2c inventory packets; client-visible prediction).
4. Journal `in` record (pre-rule).
5. Run plugin `onPacket` hooks (priority order).
6. Run rule engine (match → ordered actions).
7. Emit zero or more packets through the per-direction **scheduler** (ordered by default).
8. Journal `forward` record(s) for what actually goes on the wire.
9. Write to the opposite connection.
10. Feed each actual emission back to the audit's **forwarded** view (including duplicates/mutations).
11. Update metrics.

### 3.1 Session lifecycle (protocol-aware, verified against 1.68 source)

Critical fact: **`mc.createServer()` never sends the play-state `login` packet.** It completes login (and configuration on 1.20.2+), then emits `playerJoin`; the consumer must send the play `login` itself. The proxy forwards the upstream server's play `login` unchanged.

```
downstream TCP connect
  → proxy mc server responds to server-list ping (if ping)
  → downstream login + configuration handled by the proxy's server library
  → server 'login' event (informational; for 1.20.2+ still in login/configuration)
  → server 'playerJoin'   ← downstream protocol is now PLAY, but play login NOT sent
  → create upstream mc client (version/auth)
  → upstream 'playerJoin'  ← upstream protocol is now PLAY
  → forward upstream play `login` packet UNCHANGED to downstream (first s2c)
  → release buffered c2s play packets (they arrived while upstream was connecting)
  → steady state: bidirectional forwarding
  → either side closes → close both → finalize journal → metrics → session end
```

Important wire-level decisions:

- Connect upstream at downstream **`playerJoin`**, not `login`. For 1.20.2+, `login` fires while the downstream client is still in login/configuration; forwarding or creating the upstream too early loses the play `login` race.
- The proxy's downstream listener is a real `minecraft-protocol` server. It performs the login handshake and configuration with the accepted client; it does not forward the client's login to upstream.
- The upstream is a real `minecraft-protocol` client. It performs its own login/configuration with the server.
- The **first play packet** (`login`) from upstream is forwarded verbatim, **including `entityId`**. All subsequent upstream packets reference that entity ID; never rewrite it to the downstream connection's `client.id`.
- Buffer downstream play packets until the upstream is in play and its play `login` has been forwarded. Preserve order; bounded buffer.
- **Keep-alive: independent mode.** Both legs use `keepAlive: true`; `keep_alive` packets are filtered out and never forwarded. Each library talks to its own peer. A vanilla upstream validates IDs, so never re-encode or coerce forwarded keep-alive IDs. `keepAliveId` is `i64` from 1.12.2+; library-generated numbers encode incorrectly as i64 (use BigInt or `[high, low]` if generating).
- Configuration re-entry (`start_configuration` during play, 1.20.2+) is handled explicitly (section 8.4), not naively forwarded.
- Login/encryption/compression are never exposed to the rule engine. Rules operate on play-state packets only in v0.1.
- On upstream kick, forward the rich `kick_disconnect` and then close with `down._end(reason)` (the saved original) to avoid the server library's automatic second kick. Never pass an `Error` object as the end reason.
- On downstream close, end upstream exactly once with a string reason; clean up listeners/timers.

### 3.2 Backpressure and ordering

- Each direction has a bounded emission queue (`limits.packetQueue`, default 4096); overflow closes the session with `queue_overflow` rather than growing memory.
- `scheduler.mode: ordered` (default): a delayed packet blocks later packets in the same direction, simulating a latency spike without violating protocol ordering.
- `scheduler.mode: concurrent`: each packet is released at its own due time; later packets may overtake delayed ones (used by reordering/desync experiments).
- Reorder actions deliberately release a small buffered group out of order; this is the only intentional ordering violation in `ordered` mode.
- Maximum delay is capped (`limits.maxDelayMs`, default 60,000); excessive rule delays are rejected at load time.

---

## 4. Repository layout

```
protocol-proxy/
├─ .github/
│  ├─ workflows/ci.yml
│  └─ workflows/paper-e2e.yml          # workflow_dispatch / nightly, not PR-blocking
├─ docs/
│  ├─ getting-started.md
│  ├─ configuration.md
│  ├─ rules.md
│  ├─ journal.md
│  ├─ library.md
│  ├─ plugins.md
│  ├─ audit.md
│  ├─ mutator.md
│  ├─ auth-and-limits.md
│  ├─ testing.md
│  ├─ acceptance.md
│  └─ version-support.md
├─ examples/
│  ├─ config/
│  │  ├─ protocol-offline.yml
│  │  ├─ protocol-online-upstream.yml
│  │  └─ transparent-latency.yml
│  ├─ rules/
│  │  ├─ delay-and-duplicate-click.yml
│  │  ├─ drop-chat.yml
│  │  ├─ reorder-slot-updates.yml
│  │  ├─ replace-and-inject.yml
│  │  └─ audit-guards.yml
│  ├─ plugins/
│  │  └─ packet-logger.mjs
│  ├─ library/
│  │  └─ headless-proxy.mjs
│  └─ mineflayer/
│     └─ connect-through-proxy.mjs
├─ scripts/
│  ├─ paper-test.mjs                  # download/start/stop Paper, cross-platform
│  ├─ gh-release.mjs?                 # optional; gh CLI commands documented instead
│  └─ smoke-cli.mjs
├─ src/
│  ├─ index.ts                        # public library exports
│  ├─ cli.ts                          # bin entry (shebang)
│  ├─ cli/
│  │  ├─ commands/{start,replay,journal,rules,versions,init,doctor}.ts
│  │  └─ ui.ts                        # banners, tables, prompts, JSON output
│  ├─ config/
│  │  ├─ schema.ts                    # Zod schemas
│  │  ├─ defaults.ts
│  │  ├─ load.ts                      # file + env + CLI precedence
│  │  └─ types.ts
│  ├─ core/
│  │  ├─ logger.ts
│  │  ├─ metrics.ts
│  │  ├─ errors.ts
│  │  ├─ events.ts                    # typed emitter
│  │  ├─ time.ts
│  │  └─ ids.ts
│  ├─ proxy/
│  │  ├─ protocol-proxy.ts            # createProtocolProxy
│  │  ├─ downstream.ts
│  │  ├─ upstream.ts
│  │  ├─ session.ts
│  │  ├─ session-manager.ts
│  │  ├─ packet-pipeline.ts
│  │  ├─ scheduler.ts
│  │  └─ keepalive.ts
│  ├─ transport/
│  │  ├─ transparent-proxy.ts
│  │  ├─ shaper.ts                    # latency/jitter/token bucket
│  │  └─ byte-session.ts
│  ├─ protocol/
│  │  ├─ minecraft.ts                 # createServer/createClient wrappers
│  │  ├─ versions.ts                  # registry, protocol version mapping
│  │  ├─ packet-codec.ts              # journal value codec (Buffers/BigInt)
│  │  ├─ packet-schema.ts             # schema introspection
│  │  └─ adapters.ts                  # version behavior flags
│  ├─ rules/
│  │  ├─ schema.ts
│  │  ├─ compile.ts
│  │  ├─ engine.ts
│  │  ├─ matcher.ts
│  │  ├─ watcher.ts
│  │  ├─ registry.ts
│  │  └─ actions/
│  │     ├─ delay.ts
│  │     ├─ drop.ts
│  │     ├─ duplicate.ts
│  │     ├─ reorder.ts
│  │     ├─ replace.ts
│  │     ├─ inject.ts
│  │     ├─ disconnect.ts
│  │     └─ mutate.ts
│  ├─ journal/
│  │  ├─ schema.ts
│  │  ├─ writer.ts
│  │  ├─ reader.ts
│  │  ├─ redact.ts
│  │  ├─ rotate.ts
│  │  └─ inspect.ts
│  ├─ replay/
│  │  ├─ replay.ts
│  │  ├─ c2s.ts
│  │  ├─ s2c.ts
│  │  └─ timing.ts
│  ├─ audit/
│  │  ├─ window-audit.ts
│  │  ├─ window-store.ts
│  │  ├─ pending-clicks.ts
│  │  ├─ ghost.ts
│  │  ├─ resync.ts
│  │  ├─ version-adapter.ts
│  │  └─ types.ts
│  ├─ mutator/
│  │  ├─ window-mutator.ts
│  │  ├─ click-builder.ts
│  │  ├─ drag.ts
│  │  ├─ validation.ts
│  │  └─ types.ts
│  ├─ plugins/
│  │  ├─ loader.ts
│  │  ├─ api.ts
│  │  └─ types.ts
│  └─ metrics/
│     └─ http.ts
├─ test/
│  ├─ unit/...
│  ├─ integration/...
│  ├─ fixtures/
│  │  ├─ packets/
│  │  ├─ journals/
│  │  └─ rules/
│  └─ helpers/{fixture-server.ts,fixture-client.ts,eventually.ts}
├─ docker-compose.yml                  # optional Paper service for users with Docker
├─ .dockerignore
├─ .gitignore
├─ .prettierrc
├─ eslint.config.js
├─ vitest.config.ts
├─ tsconfig.json
├─ package.json
├─ README.md
├─ CHANGELOG.md
├─ CONTRIBUTING.md
├─ SECURITY.md
└─ LICENSE
```

---

## 5. Configuration

### 5.1 Precedence

`CLI flags > environment variables > config file > defaults`

Environment variables use `PP_` prefix and double underscores for nesting:

```
PP_PROXY__LISTEN__PORT=25566
PP_PROXY__UPSTREAM__HOST=127.0.0.1
PP_LOGGING__LEVEL=debug
```

### 5.2 Full example (`examples/config/protocol-offline.yml`)

```yaml
schemaVersion: 1

proxy:
  mode: protocol                     # protocol | transparent
  listen:
    host: 127.0.0.1
    port: 25566
    motd: "protocol-proxy"
    maxPlayers: 8
    onlineMode: false                # maps to minecraft-protocol 'online-mode'; false = offline
  upstream:
    host: 127.0.0.1
    port: 25565
  minecraft:
    version: 1.21.11                 # required in protocol mode; ignored in transparent
    # registryVersion: 1.21.11       # only for restricted experimental auto mode (1.20.2+)
  auth:
    upstream: offline                # offline | microsoft | token
    username: ProxyBot               # offline username / online profile hint
    profilesFolder: ./.auth          # microsoft token cache; gitignored
    flow: device_code                # device_code | msal (microsoft auth)
    tokenEnv: PP_UPSTREAM_TOKEN      # for auth: token; never logged
  limits:
    maxSessions: 8
    connectTimeoutMs: 10000
    packetQueue: 4096
    maxDelayMs: 60000
    maxDuplicates: 1                 # >1 requires allowUnsafeDuplicates
    allowUnsafeDuplicates: false

transparent:
  latencyMs: 0
  jitterMs: 0
  bandwidthKbps: 0                   # 0 = unlimited
  direction: both                    # both | c2s | s2c

scheduler:
  mode: ordered                      # ordered | concurrent

rules:
  files:
    - rules/*.yml
  watch: true
  debounceMs: 150
  failOpen: true                     # invalid reload keeps previous rules

journal:
  enabled: true
  dir: ./journals
  filePattern: "session-{timestamp}-{sessionId}.mcjournal.jsonl"
  capture:
    inbound: true
    forwards: true
    audit: true
  rotate:
    bytes: 67108864                  # 64 MiB
    minutes: 0                       # 0 = time rotation off
    maxFiles: 20
  gzipOnClose: false
  redact: true
  flushIntervalMs: 250

audit:
  enabled: true
  pendingClickTimeoutMs: 5000        # legacy transaction timeout only
  ackWindowMs: 1000                  # modern silence => unacknowledged, not rejected
  ghostDetection: true
  snapshotHistory: 32

metrics:
  enabled: true
  host: 127.0.0.1
  port: 9091
  path: /metrics

logging:
  level: info
  format: auto                       # auto | json | pretty
  file: null

plugins: []

labels:
  environment: local
```

### 5.3 Validation rules

- Unknown keys: error (typo protection), with `--allow-unknown-config` escape hatch.
- `proxy.mode: protocol` requires `proxy.minecraft.version` and a valid upstream endpoint.
- `proxy.mode: transparent` ignores `rules`/`audit`/`journal.capture.forwards` with a warning.
- `proxy.auth.upstream: token` requires `tokenEnv` (or `tokenFile`) and never accepts a literal token in YAML.
- Ports 0–65535; port 0 allowed for tests (ephemeral).
- `journal.rotate.bytes` minimum 1 MiB; `maxFiles` 0 = unlimited (not recommended).
- Rules are compiled before the listener opens. A bad rule file prevents startup (unless `rules.failOpen: true` and a previous valid state exists during hot reload).
- `audit.enabled` defaults to `true` in protocol mode; the audit API is observational and adds no packet delay.

### 5.4 Hot reload

- `RulesWatcher` watches the resolved rule files and their directories.
- Debounced 150 ms, recompile fully, then atomically swap the engine.
- On error: keep the old engine, emit `rules_reload_failed`, write a journal marker, log the validation error.
- On success: emit `rules_reloaded` with file hashes and rule count; journal marker.
- Reload is triggered by `SIGHUP` as well (Windows: `Ctrl+Break` / CLI command not available; document).
- Config hot reload is **not** in v0.1; restart for config changes.

---

## 6. CLI

Binary: `protocol-proxy` (also exposed as `pproxy` alias? decide: single binary, no alias).

### 6.1 Commands

```
protocol-proxy start [options]
protocol-proxy replay <journal> [options]
protocol-proxy journal inspect <journal> [options]
protocol-proxy rules validate <path...> [options]
protocol-proxy rules test <path...> --journal <file> [options]
protocol-proxy versions [options]
protocol-proxy init [options]
protocol-proxy doctor [options]
protocol-proxy --help
protocol-proxy --version
```

### 6.2 `start`

```
--config, -c <file>              Config file (YAML/JSON)
--mode <protocol|transparent>    Override mode
--listen <host:port>             Override listen endpoint
--upstream <host:port>           Override upstream endpoint
--version <mc-version>           Override Minecraft version
--rules <glob>                   Override rules files (repeatable)
--journal <dir>                  Enable journaling to dir
--no-journal                     Disable journaling
--latency <ms>                   Transparent latency
--jitter <ms>                    Transparent jitter
--bandwidth <kbps>               Transparent bandwidth cap
--auth <offline|microsoft|token> Upstream auth mode
--log-level <level>
--log-format <auto|json|pretty>
--json                           Machine-readable startup/status output
```

Startup output includes mode, listen address, upstream, version, rule count, journal path, metrics URL, and a warning when auth is offline against an online-mode expectation.

Graceful shutdown on `SIGINT`/`SIGTERM`: stop accepting, close sessions (reason `proxy_shutdown`), flush journals, close metrics server. Exit code 0 on clean shutdown, 1 on fatal error.

### 6.3 `replay`

```
--to <host:port>                 Upstream target for c2s replay
--listen <host:port>             Local listener for s2c replay
--direction <c2s|s2c>            Default c2s
--speed <number>                 Timing multiplier (0 = as fast as possible)
--no-timing                      Ignore timestamps
--loop                           Replay repeatedly
--from <seconds> --to-time <s>   Time window
--packet <glob>                  Filter packet names (repeatable)
--skip-redacted                  Skip redacted records (default true)
--username <name>                Offline username for replay client
--version <mc-version>           Override header version (warns)
--dry-run                        Print planned packets only
--json                           JSON output
```

Exit codes: 0 success, 2 invalid journal, 3 version mismatch, 4 upstream connection failure, 5 partial replay (some packets skipped/failed).

### 6.4 `journal inspect`

- `--summary`: header, duration, packet counts per direction/packet, rule actions, resyncs, ghost items, final metrics.
- `--timeline`: one line per record in chronological order.
- `--packet <glob>`, `--direction`, `--from`, `--to`, `--json`.
- Never dumps redacted payloads unless `--show-redacted` (warns).
- Reads `.jsonl` and `.jsonl.gz`.

### 6.5 `rules validate` / `rules test`

- `validate`: parse all files, report errors with file/line/column and JSON-pointer-ish path (`rules[2].actions[0].ms`).
- `test`: dry-run rules against journal `in` records; prints a table of matches/actions and a projected output stream; `--json` for CI.
- Exit non-zero on any validation error or zero matching rules? (zero matches is a warning only).

### 6.6 `versions`

Lists protocol-aware versions, protocol numbers, whether audit/mutator support is full or partial, and marks the default.

### 6.7 `doctor`

Checks Node version, package version, Java presence (for Paper), config parse, rules parse, journal dir writability, port availability, and (if Java) optionally the Paper test script. Never downloads anything without `--fix`.

### 6.8 `init`

Writes `protocol-proxy.yml`, `rules/example.yml`, `.gitignore` additions, and prints next steps. Refuses to overwrite without `--force`.

---

## 7. Transparent mode

### 7.1 Data path

```
client TCP socket ──▶ Shaper(c2s) ──▶ upstream TCP socket
client TCP socket ◀── Shaper(s2c) ◀── upstream TCP socket
```

- One upstream `net.connect` per accepted client.
- Raw `Buffer` chunks; no packet parsing, no version knowledge.
- Optional latency/jitter/bandwidth per direction.
- Server-list pings pass through untouched; the proxy is invisible at the protocol level.
- Metrics: connections, bytes up/down, queue depth, current latency settings.
- Journal: connection metadata + byte counts only. Payload capture is **off by default** and, when enabled, marked `encrypted: unknown` and not replayable. (Capturing encrypted traffic is not useful for replay and is a privacy risk.)

### 7.2 Shaper design

- `latencyMs`: base one-way delay, applied per chunk.
- `jitterMs`: uniform random `[0, jitter]` added per chunk (seeded PRNG option for reproducible tests).
- `bandwidthKbps`: token bucket over both directions (per direction or shared; default per direction).
- Ordered timer queue (min-heap) per direction; chunks release in due order.
- Backpressure: if the destination's `write()` returns false, pause the source until `drain`; if the local queue exceeds `transparent.maxQueueBytes` (default 8 MiB), destroy both sockets with `queue_overflow`.
- Cleanup on either side close/error; no leaked timers.

### 7.3 Limitations (documented)

- TCP chunk boundaries are not Minecraft packets; latency/jitter is approximate.
- Cannot inspect, modify, duplicate, or reorder Minecraft packets.
- Cannot record/replay a useful session from an encrypted connection.
- Bandwidth caps are byte-rate caps, not per-packet pacing.

---

## 8. Protocol-aware mode

### 8.1 Downstream (accepted client)

- `mc.createServer({ version: <fixed>|false, 'online-mode': false, host, port, motd, maxPlayers, keepAlive: true, beforePing, errorHandler })`.
  - **`'online-mode': false` must be explicit**: `minecraft-protocol` defaults servers to online mode. Otherwise every downstream client needs Mojang session verification.
  - With a fixed version, mismatched clients are rejected by the library. With `version: false`, the server accepts known protocol numbers and exposes `client.version` as the **numeric protocol**; map it through `minecraft-data` to a version string. Status pings always answer with the pinger's version.
  - `version: false` is implemented as an **experimental `proxy.minecraft.version: auto`** in v0.1. Explicit version is the default and the only fully supported mode until configuration/registry per-version behavior is tested. Unknown protocols without `fallbackVersion` are disconnected by the library.
  - Keep `fallbackVersion` unset: it only selects a protocol table, it does not translate packets.
- `login` event: create the session record, capture username/UUID/protocol, and run allowlist/session-limit checks. Do **not** connect upstream yet (for 1.20.2+ the client is still in login/configuration).
- `playerJoin` event: downstream is now in PLAY (but play `login` has not been sent). Connect upstream.
- All play packets flow through `session.handleC2S`.
- Server-list ping is answered by the proxy; the optional MOTD can include `protocol-proxy` and session count.
- `errorHandler` must end with a **string** reason, never an `Error` object (the default handler passes an Error and produces malformed kick reasons).
- `maxPlayers` is only advertised; enforce `limits.maxSessions` and unique usernames in the manager.

### 8.2 Upstream (proxy client)

- `mc.createClient({ host, port, version, username, auth, profilesFolder, flow, keepAlive: true, hideErrors: true })`.
- Connect at downstream `playerJoin`, with the fixed version (or the auto-detected version).
- Auth modes:
  - `offline`: `auth: 'offline'`, username from config. **`auth: 'offline'` ignores `session`/`accessToken`** and derives an offline UUID — it cannot be used for token auth.
  - `microsoft`: Prismarine auth device-code/MSAL flow; token cache in `profilesFolder`; callback prints the device code once and logs a redacted event.
  - `token`: implement a **custom auth function**: set `client.session`/`options.session`, `haveCredentials`, `accessToken`, then call `options.connect(client)`. Do not pretend `auth: 'offline'` + token works. Never log/journal the token.
- Wait for upstream `playerJoin` (state PLAY), then forward its play `login` packet before flushing buffered c2s packets.
- On `end`/`error`, close downstream with a sanitized string reason.
- Do **not** let the library auto-respawn or auto-answer gameplay packets on the downstream's behalf; if observed, filter those specific packets. (Verified auto-actions are login/config/keepalive/chat-session only.)

### 8.3 Forwarding rules (verified filter lists)

Filtering is by **name + direction + state**, not by “did the library emit it” — `'packet'` events fire for packets the library also consumed.

Never forward **downstream → upstream**:

| Packet | Reason |
|---|---|
| `set_protocol` | handshake/state selection |
| `login_start` | proxy's login |
| `encryption_begin` | per-link encryption |
| `login_acknowledged` | proxy configuration transition |
| `settings` | client library auto-sends its own upstream settings |
| `select_known_packs` | auto-negotiated |
| `accept_code_of_conduct` | auto-sent |
| `finish_configuration` | proxy configuration transition |
| `keep_alive` | independent mode |

Never forward **upstream → downstream**:

| Packet | Reason |
|---|---|
| `encryption_begin` | per-link encryption |
| `compress` | per-link compression threshold |
| `success` | upstream login transition |
| `registry_data` | upstream configuration data (downstream got its own) |
| `finish_configuration` | upstream configuration transition |
| `keep_alive` | independent mode |
| `set_compression` (1.8 play) | per-link threshold |
| `login_plugin_request` | client library auto-declines; Forge/Velocity forwarding unsupported |
| `start_configuration` | special handling only (section 8.4.1) |
| `transfer` | would bypass the proxy; unsupported in v0.1 (see 8.4.3) |

Always forward in play (unless a rule acts):
- `login` (first s2c, unchanged entity ID), `position`, `look`, `flying`, `teleport_confirm`,
- `respawn` and dimension packets, chunks, entities, inventory, chat,
- `kick_disconnect` (with care, section 8.4.2),
- `custom_payload` (including brand; rules can match it).

Other rules:
- Packet names come from `meta.name` and must be validated against the destination's schema. `mc.client.write()` **silently writes packet ID 0** for an unknown name and silently no-ops if the serializer ended. Validate before writing; on unknown names log `unknown_packet`, increment a metric, and drop unless `strictPackets` is false (then attempt and log).
- Data objects are decoded/re-encoded per link; compression/encryption differences are normalized by the libraries.
- Entity IDs/dimensions come from the upstream play `login`; do not rewrite.
- `login_plugin_request` auto-decline means **Forge, Velocity modern forwarding, and similar login channels are not supported**; document. BungeeCord legacy forwarding may work via `fakeHost`, untested.
- `transfer` is unsupported in v0.1; intercept and close with a clear message rather than silently bypassing the proxy.
- On downstream death/respawn, forward normally; do not auto-respawn.

### 8.4 Session state machine

```
DOWNSTREAM_CONNECTING
  → DOWNSTREAM_LOGIN          (server 'login'; configuration may still be running)
  → DOWNSTREAM_PLAY           (server 'playerJoin'; play login not yet sent)
  → UPSTREAM_CONNECTING
  → UPSTREAM_PLAY             (client 'playerJoin')
  → PLAYING                   (upstream play login forwarded; buffers flushed)
  → RECONFIGURING             (server-initiated start_configuration; 8.4.1)
  → CLOSING
  → CLOSED
```

- Each transition is logged and journaled as a marker.
- Errors in any state close both connections and finalize the session.
- Sessions are registered in a manager for metrics, shutdown, and library access.

#### 8.4.1 Configuration re-entry (1.20.2+)

When the upstream server sends `start_configuration` during play:
1. Forward `start_configuration` to downstream.
2. Keep `down.state === 'play'` until the downstream's `configuration_acknowledged` arrives (the packet is sent while still in PLAY, then the client switches state).
3. Queue upstream configuration packets that arrive during the round trip.
4. On `configuration_acknowledged` (meta.state `play`): set `down.state = 'configuration'` and flush the queue.
5. On downstream `finish_configuration` (meta.state `configuration`): set `down.state = 'play'`.
6. Never forward downstream configuration responses upstream; the upstream client library already sent its own.
7. Journal a `reconfigure_start`/`reconfigure_end` marker; rules/audit pause during reconfiguration (no play packets expected).

This logic is required to avoid a stuck loading screen; test with a mock upstream that sends `start_configuration`.

#### 8.4.2 Kicks and double-kick avoidance

- `minecraft-protocol`'s server-side `client.end()` automatically writes `kick_disconnect` in PLAY.
- If the upstream sends a rich `kick_disconnect` and you forward it, do **not** call `down.end()`; call the saved original `down._end(reason)` to avoid a second kick. Fall back to `down.end()` only if `_end` is unavailable.
- If not forwarding the upstream kick, call `down.end("upstream: " + reason)` once.
- Always pass a string; never an `Error`.

#### 8.4.3 Unsupported transports/negotiations

Document as out of scope in v0.1:
- Forge/Velocity login plugin channels (auto-declined by the client library).
- Server `transfer` packets (would bypass the proxy).
- Custom/datapack registries that differ from the proxy's configuration registry data.
- Cross-version translation (ViaVersion does not help: the proxy must parse the client's actual version).
- Online-mode chat signing transparency.

### 8.5 Server-list ping

- Handled by the downstream server before login.
- `beforePing` can inject a custom MOTD/version name via config (`proxy.listen.motd`, `proxy.listen.versionName`).
- Ping traffic is not journaled as a session.

### 8.6 Pipeline pseudocode

```ts
async function handlePacket(session: Session, dir: Direction, meta: PacketMeta, data: unknown) {
  if (meta.state !== 'play') return;                    // login handled by the stack
  if (isLocallyHandled(meta.name)) return;              // keep_alive / internal

  const seq = session.nextSeq();
  const receivedAt = session.clock.now();

  session.metrics.packet(dir);
  session.journal?.write({ type: 'packet', seq, t: session.elapsed(), dir, ...meta, data });

  if (session.audit) {
    dir === 'c2s'
      ? session.audit.handleClientPacket(meta.name, data)
      : session.audit.handleServerPacket(meta.name, data);
  }

  let context: PacketContext = {
    session, direction: dir, packet: { name: meta.name, data },
    audit: session.audit, mutator: session.mutator,
    origin: 'network', trace: [],
  };

  const decision = await session.plugins.run(context);
  if (decision?.action === 'drop') return session.finishDrop(seq, context);
  if (decision?.action === 'replace') context.packet.data = decision.data;

  const result = session.rules.apply(context);
  if (result.close) return session.close(result.close.reason);

  await session.scheduler.enqueue(dir, result.emissions, seq);
}
```

- `session.scheduler.enqueue` writes each emission to the destination, writes the journal `forward` record **after** the socket write succeeds, and then feeds the emission to `session.audit.handleForwarded...`. If the socket write fails, the session closes and a `forward_failed` marker is journaled.
- Plugin hooks are the only async stage; rules are synchronous so ordering is predictable.
- The audit sees inbound packets before rules and outbound emissions after rules, so `clientVisible` and `forwarded` stay distinct.

### 8.7 Version detection and the adapter boundary

- `proxy.minecraft.version` is resolved via `minecraft-data` to `{ version, protocolVersion, data }` at startup. Unsupported version → fatal config error.
- Two modes:
  - **explicit (default, fully supported):** `createServer({ version })`; the library rejects clients with a different protocol. Upstream uses the same version string.
  - **`auto` (experimental, restricted):** `createServer({ version: false })`; `client.version` is the numeric protocol. Map it through `minecraft-data` and create the upstream with that version. Status pings always answer with the pinger's version.
- **Verified auto-mode limitation:** `createServer({version:false})` initializes one shared `registryCodec` from the library default (26.1) and sends it to every client. 1.20.2–1.20.4 clients receive an empty/NBT-End codec; segmented clients receive default-26.1 registries. `fallbackVersion` does not fix this. nmp clients acknowledge configuration without validating registries, so a bot-only success is not vanilla evidence.
- Therefore in v0.1:
  - `auto` is allowed only for **pre-configuration versions** (≤1.20.1) after a same-protocol test.
  - For 1.20.2+, `auto` requires an explicit `proxy.minecraft.registryVersion` (or `registryCodec`) plus a tested protocol allowlist/family. Different registry families need separate listeners. Never mutate the shared `options.registryCodec` per client in `beforeLogin` (race).
  - Default and documented path remains explicit `version: 1.21.11`.
- Known protocol-number ambiguities: 1.20 and 1.20.1 both use 763 (canonical 1.20.1); 1.8.8 and 1.8.9 both use 47 (canonical 1.8.8). Use the protocol number, not the advertised name.
- The upstream client is created with exactly the same version string; no translation.
- Version-specific **inventory** behavior is handled by `WindowPacketAdapter`, created from schema introspection:
  - field presence (`stateId`, `changedSlots`, `cursorItem`),
  - click packet shape,
  - window slot counts/types,
  - transaction packet names.
- Version-specific **rule** behavior is limited to field paths and `version` semver ranges; rules never branch on packet IDs.
- Cross-version replay/migration is explicitly out of scope for v0.1; the journal header stores the version and protocol number so a future migrator can be added without changing schema v1.

### 8.8 Session wiring pseudocode (verified pattern)

```ts
server.on('login', (down) => {
  const session = sessions.create(down);       // no upstream yet
  session.mark('downstream_login');
});

server.on('playerJoin', (down) => {
  const session = sessions.get(down);
  const up = createClient({
    host: upstream.host,
    port: upstream.port,
    version: session.minecraftVersion,          // explicit or auto-mapped
    username: upstream.username,
    auth: upstream.auth,                        // offline | microsoft | custom token fn
    keepAlive: true,
    hideErrors: true,
  });
  session.attachUpstream(up);

  up.once('playerJoin', () => {
    session.mark('upstream_play');
    session.flushC2SBuffer();
  });

  down.on('packet', (data, meta) => {
    if (FILTERED_C2S.has(meta.name)) return;    // keep_alive, login/config packets
    if (meta.state !== 'play') return;           // configuration handled separately
    if (!session.upstreamReady) return session.bufferC2S(meta.name, data);
    void session.handlePacket('c2s', meta, data);
  });

  up.on('packet', (data, meta) => {
    if (FILTERED_S2C.has(meta.name)) return;
    if (meta.state === 'configuration') return session.handleReconfigure(data, meta);
    if (meta.state !== 'play') return;
    void session.handlePacket('s2c', meta, data); // first is play `login`
  });

  down.once('end', (reason) => session.close('downstream: ' + reason));
  up.once('end', (reason) => session.closeUpstreamKick(reason));
  down.once('error', (err) => session.close('downstream error: ' + err.message));
  up.once('error', (err) => session.close('upstream error: ' + err.message));
});
```

- `session.handlePacket` is the audit/journal/plugins/rules/scheduler pipeline from 8.6.
- `closeUpstreamKick` forwards a rich kick once and uses `down._end(reason)` to avoid double-kick.
- `start_configuration` is intercepted before the play filter and handled by 8.4.1.
- All listeners are removed on close; buffers/timers are cancelled; metrics/journal finalize.

---

## 9. Journal format (schema v1)

### 9.1 File and naming

- Extension: `.mcjournal.jsonl`; optional `.gz` when closed.
- Default name: `session-{timestamp}-{sessionId}.mcjournal.jsonl`, where `{timestamp}` is `YYYYMMDD-HHmmss` in local time (header stores UTC ISO) and `{sessionId}` is a short UUID.
- Rotation adds `-part{N}` before the extension; every part has its own header and footer.
- Append-only; one JSON object per line; UTF-8; no trailing commas.
- Partial last line on crash is tolerated by the reader (warning, not fatal).

### 9.2 Header record

```json
{
  "type": "header",
  "schema": "protocol-proxy/journal",
  "schemaVersion": 1,
  "createdAt": "2026-12-11T12:34:56.789Z",
  "sessionId": "c0a8012e-...",
  "proxyVersion": "0.1.0",
  "mode": "protocol",
  "minecraftVersion": "1.21.11",
  "protocolVersion": 769,
  "part": 1,
  "continuationOf": null,
  "downstream": {
    "username": "Bot",
    "uuid": "...",
    "remote": "127.0.0.1:54321",
    "onlineMode": false
  },
  "upstream": {
    "host": "127.0.0.1",
    "port": 25565,
    "username": "ProxyBot",
    "auth": "offline"
  },
  "capture": { "inbound": true, "forwards": true, "audit": true, "redact": true },
  "rules": { "files": ["rules/delay.yml"], "sha256": "..." },
  "labels": { "environment": "local" }
}
```

### 9.3 Record types

| Type | Purpose |
|---|---|
| `header` | First line; metadata |
| `packet` | Packet received from the network (`stage: "in"`), pre-rules |
| `forward` | Packet actually emitted to the opposite side, post-rules; may reference a source packet |
| `action` | Rule action applied (delay/drop/duplicate/reorder/replace/inject/disconnect/mutate) |
| `marker` | Lifecycle event (connect, play_login, respawn, dimension_change, rules_reloaded, error, shutdown) |
| `audit` | Window audit event (open/close/pending/confirmed/rejected/resync/ghost/timeout) |
| `metrics` | Periodic snapshot (every 5 s, configurable) |
| `footer` | Last line; counts, duration, final metrics, close reason |

#### `packet`

```json
{
  "type": "packet",
  "seq": 42,
  "t": 1234,
  "dir": "c2s",
  "state": "play",
  "name": "window_click",
  "data": { "...": "..." },
  "size": 37,
  "redacted": false
}
```

- `seq`: monotonically increasing across all records in the session.
- `t`: integer milliseconds since session start (monotonic clock).
- `size`: encoded payload byte estimate (not including framing).
- `data`: journal codec (see 9.5).

#### `forward`

```json
{
  "type": "forward",
  "seq": 43,
  "t": 1236,
  "dir": "c2s",
  "state": "play",
  "name": "window_click",
  "emissionId": "em-43",
  "from": 42,
  "copyIndex": 1,
  "data": null,
  "ruleTrace": [
    { "ruleId": "delay-click", "action": "delay", "ms": 120 },
    { "ruleId": "dup-click", "action": "duplicate", "copy": 1 }
  ],
  "origin": "rule",
  "redacted": false
}
```

- `from`: source packet `seq` when the payload is unchanged; `data` is `null` and replay uses the source packet data.
- If transformed, `data` contains the effective payload and `from` still references the source for traceability.
- `origin`: `network`, `rule` (duplicate/inject), `mutator`, or `replay`.
- `emissionId`: stable ID for this emission, referenced by audit and rule traces.
- `copyIndex`: 0 for the original, 1..N for duplicates; absent for non-duplicates. Copies never recursively trigger duplicate rules.
- Rule-created packets have no `from` and always carry `data`.

#### `action`

```json
{
  "type": "action",
  "seq": 44,
  "t": 1236,
  "dir": "c2s",
  "packet": "window_click",
  "sourceSeq": 42,
  "ruleId": "dup-click",
  "action": "duplicate",
  "details": { "count": 1, "copy": 1 }
}
```

#### `marker`

```json
{ "type": "marker", "seq": 1, "t": 0, "name": "session_start", "data": {} }
```

Reserved marker names: `session_start`, `downstream_login`, `upstream_connecting`, `upstream_login`, `play_login_forwarded`, `respawn`, `dimension_change`, `rules_reloaded`, `rules_reload_failed`, `queue_overflow`, `upstream_error`, `downstream_error`, `session_close`, `proxy_shutdown`.

#### `audit`

```json
{
  "type": "audit",
  "seq": 50,
  "t": 2001,
  "event": "click_rejected",
  "windowId": 0,
  "data": { "clickId": "clk-3", "reason": "state_id_mismatch" }
}
```

#### `footer`

```json
{
  "type": "footer",
  "seq": 900,
  "t": 61000,
  "endedAt": "2026-12-11T12:35:57.789Z",
  "reason": "downstream_closed",
  "counts": { "in": { "c2s": 400, "s2c": 900 }, "forwards": 1301, "drops": 2, "duplicates": 1 },
  "metrics": { "...": "..." },
  "checksum": "sha256:..."
}
```

### 9.4 Rotation and retention

- Rotate when `rotate.bytes` or `rotate.minutes` is reached; check after each record flush.
- Finalize current part with a footer, open the next part with a header (`part: n+1`, `continuationOf: previous filename`).
- Retention deletes the oldest parts beyond `maxFiles` only after a successful footer.
- Optional gzip on close (`gzipOnClose`), using `zlib.createGzip`; naming `.jsonl.gz`.
- Flush buffer every `flushIntervalMs`; `fsync` on close and (optionally) every N records. A crash may lose at most the last buffered window.

### 9.5 Value codec

Minecraft packet data contains `Buffer`, `BigInt`, undefined, and nested arrays/objects. JSON alone is lossy, so the journal uses a tagged codec:

| Value | Encoding |
|---|---|
| `Buffer` | `{ "$buffer": "<base64>" }` |
| `BigInt` | `{ "$bigint": "12345678901234567890" }` |
| `undefined` (in arrays) | `{ "$undefined": true }` |
| normal object | as-is |
| redacted value | `{ "$redacted": true, "bytes": 123 }` |

- Decoding is strict; unknown `$` keys are rejected (protects against injection).
- The codec is exported for library users (`encodeJournalValue`, `decodeJournalValue`).

### 9.6 Redaction defaults

- Chat/message payload fields: `chat_message.message`, `chat.message`, `system_chat.content`, signed chat contents → replaced with `{ "$redacted": true, "bytes": n }`; packet structure/mode preserved.
- Player profile textures/signatures (`player_info` skin data, `profile_key`) → redacted.
- `custom_payload` channel data → **not** redacted by default (often needed for debugging), but documented as potentially sensitive; configurable.
- Cookies, tokens, auth fields: never present in play packets; if a plugin adds them, the journal logger redacts known key names (`token`, `accessToken`, `password`, `secret`).
- Usernames/UUIDs retained by default; `journal.redactPlayers: true` replaces them with stable pseudonyms.
- Redacted packets are marked `redacted: true`; replay skips them unless `--allow-redacted` (which sends the redacted placeholder and is almost always wrong).

### 9.7 Schema versioning

- `schemaVersion: 1` is the contract for v0.1.
- Readers accept `1.x`; reject newer major with a clear error.
- Adding optional fields is a minor change; renaming/removing fields requires v2 + a migration command (`journal migrate` is planned, not in v0.1).
- The reader validates the header and a sample of records; unknown record types are preserved but ignored with a warning (forward compatibility).
- A golden-file test locks the v1 schema.

### 9.8 Replay pipeline (exact semantics)

Replay is a first-class state machine, not a loop over `JSON.parse`:

```
open journal (plain or gzip)
  → validate header (schema, version, direction, capture flags)
  → build replay plan:
      - c2s: use `forward` records with dir=c2s (fallback: `packet` in records)
      - s2c: use `forward` records with dir=s2c
      - skip keep_alive/internal packets unless --include-keepalive
      - skip redacted records unless --allow-redacted (warn)
      - apply --packet/--from/--to filters
  → connect/listen:
      c2s: createClient(offline, header.downstream.username) → wait play login
      s2c: createServer(listen) → wait for a client → wait play login
  → reconstruct audit state? optional: feed journal `packet`/`audit` records to a
      WindowAudit for reporting/validation (no effect on the wire)
  → for each planned record:
      wait until `t / speed` (or 0 if --no-timing)
      decode data (or resolve `from` payload)
      write packet; on failure record and continue/abort per --strict
  → final report: sent, skipped, failed, duration, version, target
```

Rules and plugins are **not** applied during replay by default:
- Replay is defined as reproducing the recorded effective stream (`forward` records).
- `--with-rules` re-applies the currently loaded rules to the replayed stream (useful for testing rule changes).
- `--remutate-clicks` sends `window_click` records through `WindowMutator` to rebuild them against reconstructed state instead of replaying raw bytes. This is the shared-mutator path:
  1. reconstruct audit/current window state from the journal up to that point,
  2. simulate the click against that state and rebuild the **complete** `changedSlots` + `cursorItem` prediction,
  3. set `stateId` to the latest server revision (modern) and allocate a fresh action ID **only on legacy versions that have one**,
  4. send the rebuilt packet.
  Modern 1.21.11 has no action ID and no transaction packets; do not increment `stateId` speculatively. Same-version only in v0.1; cross-version migration is explicitly deferred.
- Replay writes its own optional journal (`--record-replay`) with `origin: "replay"` so a replay can itself be inspected; disabled by default.
- Timing:
  - `--speed 1` honors record `t` (ms) relative to the first replayed packet.
  - `--speed 0` sends as fast as the destination accepts.
  - `--speed 2` doubles speed; `--speed 0.5` halves it.
  - Delays are capped by `limits.maxDelayMs` to avoid accidental hour-long replays; `--ignore-delay-cap` overrides.
- Direction semantics:
  - `c2s` needs `--to` (upstream) and an offline/login-capable account.
  - `s2c` needs `--listen` and a client to connect; the server performs login, then replays the recorded s2c stream.
  - `both` is not supported on a live pair in v0.1; use `--dry-run` to inspect both streams. (A loopback replay harness is a v0.2 candidate.)
- Replay never includes handshake/encryption/login-success packets; the library performs those. The recorded play `login` packet **is** replayed as the first s2c packet if present.
- Replay is best-effort for stateful interactions (clicks, inventories); if the target server state differs, the server may execute a click and then correct/resync it. The report counts visible corrections/resyncs and legacy transaction rejections when `--audit` is enabled. Modern clicks may have no explicit acknowledgement; absence of a response is not failure.

---

## 10. Rule engine

### 10.1 File format

```yaml
schemaVersion: 1
defaults:
  enabled: true
  priority: 100
  continue: true
rules:
  - id: delay-window-click
    description: Add 120 ms to every click in the player inventory
    match:
      direction: c2s
      packet: window_click
      where:
        windowId: 0
    actions:
      - type: delay
        ms: 120

  - id: duplicate-left-click
    description: Duplicate left-clicks in the main inventory (raw fault injection)
    match:
      direction: c2s
      packet: window_click
      click:                         # version-normalized fields (button/mouseButton, etc.)
        mode: 0                    # ordinary left-click; mode 6 double-click excluded
        button: 0
        slot: { gte: 9, lt: 45 }
    actions:
      - type: duplicate
        count: 1
        mode: raw                  # preserves stateId/actionId/changedSlots/cursorItem exactly
        gapMs: 5                   # timing only; does not make the operation idempotent

  - id: drop-chat
    match:
      direction: c2s
      packet: chat_message
    actions:
      - type: drop

  - id: reorder-slot-updates
    match:
      direction: s2c
      packet: set_slot
    actions:
      - type: reorder
        size: 3
        windowMs: 50
        strategy: reverse

  - id: rewrite-custom-payload
    match:
      direction: c2s
      packet: custom_payload
      where:
        channel: "minecraft:brand"
    actions:
      - type: replace
        set:
          data: { "$buffer": "cHJvdG9jb2wtcHJveHk=" }

  - id: disconnect-on-bad-packet
    match:
      direction: s2c
      packet: custom_payload
      where:
        channel: { regex: "^secret:" }
    actions:
      - type: disconnect
        reason: "blocked by protocol-proxy rule"
```

### 10.2 Rule fields

| Field | Required | Description |
|---|---|---|
| `id` | yes | Unique, stable, `[a-z0-9][a-z0-9._-]*`; used in logs/journal/metrics |
| `description` | no | Human explanation |
| `enabled` | no | Default from `defaults` |
| `priority` | no | Lower runs first; default 100; ties preserve file order |
| `continue` | no | Continue to next rule after actions; default true |
| `match` | yes | See below |
| `actions` | yes | Ordered list; at least one |

### 10.3 Matching

```yaml
match:
  direction: c2s | s2c | both
  state: play                  # only play supported in v0.1
  packet: window_click         # exact, glob (`window_*`), or list
  version: ">=1.17 <1.21"      # semver range, optional
  where:                       # raw packet field predicates
    windowId: 0
    slot: { gte: 9, lt: 45 }
    item: { exists: false }
    name: { regex: "^Bot" }
  click:                       # normalized window_click fields (version-independent)
    button: 0                  # maps to `button` or `mouseButton` by version
    mode: 0
    stateId: { gte: 0 }        # modern only; omitted on legacy
    actionId: { exists: true } # legacy only
  audit:                       # optional audit-state predicates
    pendingClicks: { gt: 0 }
    ghostItems: { gt: 0 }
    currentWindow: 0
  all: [...]                   # explicit AND of predicate groups (optional)
  any: [...]                   # OR
  none: [...]                  # NOT
```

- Packet names use `minecraft-data` names (e.g. `window_click`, not Mojang class names). A CLI `rules test` shows available names for the version.
- `direction` is required (or `both`) to avoid ambiguous injections.
- Field paths use dot/bracket notation: `item.nbt.value`, `changedSlots[0].slotId`.
- Predicates:
  - Shorthand `field: value` = `eq`.
  - Operators: `eq`, `ne`, `in`, `notIn`, `exists`, `regex`, `contains`, `startsWith`, `endsWith`, `gt`, `gte`, `lt`, `lte`, `length`.
  - `regex` uses JavaScript `RegExp` without flags by default; optional `{ pattern, flags }`.
  - Missing fields: `eq` is false, `ne` is true, `exists` is false; no exceptions.
  - `all`/`any`/`none` operate on arrays of `where` objects; nested combinators allowed up to depth 5.
- `audit` predicates are evaluated against the session's audit snapshot at the time the packet arrives. If audit is disabled, rules with `audit` never match (warning at load).
- `click` is the normalized view of `window_click`, produced by the version adapter:
  - canonical keys: `windowId`, `stateId`, `actionId`, `slot`, `button`, `mode`, `changedSlots`, `cursorItem`.
  - `button` maps to the version's `button` or `mouseButton`; `actionId` is absent on modern versions; `stateId` is absent on legacy versions.
  - `click` is only valid with `packet: window_click`; validation rejects it otherwise.
  - Use `where` for raw, version-specific fields; use `click` for portable rules.
- Matching is pure/synchronous; no I/O.

### 10.4 Actions (exact semantics)

Actions run in listed order. Unless stated, an action does not stop later actions.

| Action | Fields | Semantics |
|---|---|---|
| `delay` | `ms` number or `{min,max}` | Schedules the current packet `ms` later. In `ordered` mode blocks the direction; in `concurrent` mode only this packet is delayed. Max capped by config |
| `drop` | `probability?` 0–1, `every?` n, `count?` n | Discards the packet. `probability` seeded-random; `every` drops each nth match; `count` drops at most n per session |
| `duplicate` | `count?` (default 1, max config), `gapMs?` (default 0), `mode?` `raw\|mutate`, `resyncAfter?` | Emits `count` additional copies. `raw` preserves the entire packet (stateId/actionId, changedSlots, cursorItem). `mutate` re-simulates the click and rebuilds predictions at emission time. `resyncAfter` defaults false for raw, true for mutate. Generated copies never re-trigger duplicate rules |
| `reorder` | `size` 2–20, `windowMs` 0–5000, `strategy` `reverse\|rotate\|swap` | Buffers matching packets until `size` collected or `windowMs` elapsed, then emits in the chosen order. Terminal for the packet; other packets continue. Buffer is per rule/session |
| `replace` | `set?` path→value, `delete?` paths, `merge?` object | Deep-patches the packet payload. `set` supports literal values and codec-tagged values; `delete` removes paths; `merge` is RFC 7386-style |
| `inject` | `packet`, `data`, `direction?`, `at?` `before\|after`, `delayMs?` | Emits an extra packet in the specified direction (defaults to rule direction). Validated against the version's schema. `before`/`after` relative to the current packet |
| `disconnect` | `reason` string, `delayMs?` | Closes the session; sends `kick_disconnect` if downstream is in play. Terminal |
| `mutate` | `set?`, `delete?`, `merge?`, `resyncAfter?` | Version-aware mutation of inventory packets via `WindowMutator`; rebuilds complete click predictions and uses current `stateId` (modern) or fresh `action` (legacy). Terminal for the packet (emits the mutated packet) |
| `log` | `level?`, `message?`, `fields?` | Emits a structured log line only; useful for observing without changing traffic (not in initial rule list but cheap to add) |

Validation:
- `drop` and `disconnect` are terminal and cannot be combined with `duplicate`/`reorder`/`inject` after them.
- `reorder` must be the only output-producing action on a rule (replace/delay before it are allowed).
- `inject` data is encoded into the journal as a rule-created packet.
- `duplicate.mode: mutate` is only valid for `window_click` in v0.1; otherwise it falls back to `raw` with a warning.
- **Raw duplicates are not idempotent.** Verified on Paper 1.21.11: a duplicated pickup placed the stack back; duplicated drop-one removed another item. A stale `stateId` does not reject the click — Paper executes it, then sends a full/partial correction. This is intended fault injection.
- **Mutate is reissue, not a “safe duplicate.”** It must rebuild the complete prediction, not just bump `stateId`. If prediction/component hashing or mode simulation is unavailable, skip only the mutated copy (`mutate_copy_skipped`) and forward the original unchanged.
- `mutate.resyncAfter: true` requests/forwards authoritative state after the extra click because the downstream client did not predict the proxy-created operation. It still must not be advertised as desync-free. The modern resync probe is `stateId=-1, slot=-999, mode=5, button=2, changedSlots=[]`; never send it during an active drag.
- `gapMs` changes timing only; it does not change idempotency. Mutate predictions are rebuilt at actual release time, not when the rule first matched.
- Copies carry `sourceSeq`, `copyIndex`, `origin`, and `emissionId` in the journal and never recursively match duplicate rules.
- Default `count: 1`; more than one additional click requires `limits.allowUnsafeDuplicates: true`.
- Example duplicate-click rules should exclude `mode: 6` (vanilla double-click-to-collect) unless the test intentionally targets it. Acceptance must prove legitimate double-click-to-collect still works. A generic mode-0 duplicate can still alter a subsequent legitimate mode-6 collect; document this.
- No action can target login/encryption/compression packets (they are not available).

### 10.5 Evaluation and scheduling

```ts
interface PacketContext {
  session: SessionFacade;
  direction: 'c2s' | 's2c';
  packet: { name: string; data: unknown };
  audit?: WindowAudit;
  mutator?: WindowMutator;
  origin: 'network' | 'mutator' | 'replay';
  trace: RuleTrace[];
}

interface RuleResult {
  emissions: Emission[];       // zero or more
  dropped: boolean;
  close?: { reason: string };
}
```

- Rules are compiled into a sorted array (`priority`, then source order).
- Each packet runs through matching rules; actions append emissions and traces.
- The scheduler assigns `dueAt` and releases emissions according to `scheduler.mode`.
- Rule evaluation cannot await external I/O; plugin hooks are the async extension point (see 12).
- Per-rule per-session counters (matches, actions, drops, duplicates) feed metrics and journal footer.

### 10.6 Hot reload and debugging tools

- `rules validate` catches schema errors, duplicate IDs, invalid action combinations, unknown packets for the configured version, impossible field paths (warn), and max-delay violations.
- `rules test --journal` runs the compiled rules against recorded `in` packets and prints a diff of expected forwards; no live connection.
- Rule trace IDs are written into journal `forward` records, so every duplicated/delayed packet is attributable.

### 10.7 Action interaction matrix

| Current action | Can be followed by | Notes |
|---|---|---|
| `delay` | anything | Delay applies to the current emission; subsequent actions still run |
| `drop` | nothing | Terminal |
| `duplicate` | `delay`? | Copies are scheduled; a later delay applies to the original only unless validation forbids it. Simpler: actions after `duplicate` apply to the current packet, not copies |
| `reorder` | nothing | Terminal; buffered packet is released later |
| `replace` | anything | Mutates the packet payload in place |
| `inject` | anything | Adds an independent emission; does not modify the current packet |
| `disconnect` | nothing | Terminal |
| `mutate` | nothing | Terminal; emits the rebuilt packet |
| `log` | anything | Side-effect only |

Validation enforces:
- `drop`, `reorder`, `disconnect`, `mutate` must be the last output-affecting action.
- `inject` may appear before or after `replace`; the injected packet is never modified by the same rule's `replace` (documented).
- A rule must produce at most one terminal action.
- `duplicate.mode: mutate` implies a `mutate` terminal action internally; it cannot be combined with another `mutate`.

---

## 11. Window Audit

### 11.1 Purpose

Track inventory windows and clicks at the packet level so rules, library users, and replay tooling can reason about:
- what window is open,
- what the server-authoritative contents are,
- which clicks are pending/confirmed/corrected/unacknowledged (or rejected on legacy versions),
- when the server resynced state and why,
- whether the visible inventory contains ghost items or proxy-induced divergence.

This is observational and version-aware. It does not send packets.

### 11.2 State model

```ts
interface WindowState {
  windowId: number;
  type: string;
  title: unknown;
  slotCount: number;
  authoritativeSlots: (ItemStack | null)[]; // server packets only
  visibleSlots: (ItemStack | null)[];       // downstream client's predicted view
  forwardedSlots: (ItemStack | null)[];     // includes proxy-created operations
  authoritativeCursor: ItemStack | null;
  visibleCursor: ItemStack | null;
  forwardedCursor: ItemStack | null;
  stateId: number | null;                   // modern server revision, 15-bit
  revision: number;                         // local monotonic snapshot revision
  serverConfirmedRevision: number;
  openedAt: number;
}
```

- **Authoritative** changes only on server packets.
- **Visible** = authoritative + predictions from clicks the downstream client actually sent.
- **Forwarded** = authoritative + predictions from every packet sent upstream, including proxy-created duplicates/mutations. It may intentionally differ from visible.
- If a version's click packet lacks `changedSlots`, prediction is limited or disabled and reported as `prediction: "none"`/`"partial"` for that version.

### 11.3 Incoming server packets

| Packet | Effect |
|---|---|
| `window_open` | Create/update window; slot count from type/schema; reset prediction |
| `window_close` | Close window; unresolved clicks end with `window_closed` |
| `window_items` | Replace authoritative slots; set `stateId`; full resync (cause `window_items`) |
| `set_content` | Legacy full-content update; full resync |
| `set_slot` | Update one slot; partial correction; may match/mismatch a prediction |
| `set_cursor_item` | Modern cursor-item update; may correct a prediction |
| `set_player_inventory` | Modern player-inventory slot update outside a container window |
| `transaction` / `confirm_transaction` | **Legacy versions only**: resolve a click by action ID, accepted/rejected. Absent on 1.21.11 |
| `held_item_slot` | Update selected hotbar slot (metadata only) |
| `craft_progress_bar` | Metadata only (not a resync) |
| `respawn` / `login` | Reset all windows; cause `dimension_change`/`respawn`/`join` |
| `entity_equipment` | Not window inventory; ignored |

### 11.4 Three state streams and incoming client clicks

Audit tracks three separate views; conflating them produces false ghost reports.

| Stream | Meaning |
|---|---|
| `clientVisible` | What the downstream client predicted/displayed, from its actual clicks |
| `forwarded` | What the proxy sent upstream, including raw duplicates/mutated/replayed clicks |
| `authoritative` | What the server actually sent back |

On `window_click` (c2s):
1. Normalize via version adapter: `{ windowId, slot, button, mode, actionId?, stateId?, changedSlots?, cursorItem? }`.
   - On 1.21.11 the raw fields are `windowId`, `stateId`, `slot`, `mouseButton`, `mode`, `changedSlots[]`, `cursorItem`; there is **no action ID**.
2. Validate window/slot/mode. Audit records invalid clicks but does not block them by default.
3. Create `PendingClick`:
   ```ts
   {
     clickId: "clk-3",
     emissionId: "em-42",
     origin: "client" | "raw_duplicate" | "mutator" | "replay",
     windowId, slot, button, mode,
     actionId?: 3,                 // legacy only
     stateId?: 42,                 // modern only
     sentAt: now,
     changedSlots: [...],
     cursorItem,
     predictedRevision: revision,
     status: "pending"
   }
   ```
4. Apply the prediction to `forwarded`; apply it to `clientVisible` **only** if the packet originated from the downstream client. Proxy-created copies must not silently change `clientVisible`.
5. Start the correlation timer:
   - legacy: `pendingClickTimeoutMs` (default 5000) for transaction replies;
   - modern: `ackWindowMs` (default 1000) after which a silent click becomes `unacknowledged`, **not rejected**.
6. Emit `click:pending`; journal audit event if enabled.

### 11.5 Confirmation, correction, and rejection

**Modern (1.21.11 and similar):**
- There are no transaction packets and no explicit acknowledgement requirement. A valid click can produce no response and no revision increment.
- `set_slot`/`set_cursor_item`/`set_player_inventory`:
  - matches the prediction → mark confirmed (source `broadcast`);
  - differs → `click:corrected` with `prediction_mismatch`; update authoritative state and run ghost/divergence analysis.
- `window_items` full update after a click → full resync. If the click's `stateId` differed from the server's current revision, classify `state_id_mismatch`, but remember **the click still executed** (verified on Paper).
- No response after `ackWindowMs` → `click:unacknowledged` (`no_explicit_ack`), not a failure.
- `stateId` is a server-managed 15-bit revision: `next = (stateId + 1) & 32767`. Never compare revisions numerically as older/newer across wrap. An unchanged revision does not prove staleness.
- `click:rejected` is reserved for actual legacy rejection or explicit proxy-side validation failure; modern silence/correction is not rejection.

**Legacy versions with transactions:**
- `transaction`/`confirm_transaction` matching `actionId`:
  - accepted → confirmed, commit predicted changes;
  - rejected → `click:rejected`, discard prediction, ghost check.
- No reply after `pendingClickTimeoutMs` → rejected with `timeout` (legacy only).

**Both:**
- Window close/disconnect ends unresolved clicks with the corresponding reason.
- Mode 0 followed by mode 6 on the same slot is a possible intentional double-click-to-collect, not a network duplicate. Same `stateId` on both is legitimate.
- A `set_slot` may be unrelated server activity; correlate window, slot, revision, prediction, and timing before classifying.

### 11.6 Resync classification

`ResyncCause` enum:

```
window_items | set_content | set_slot | set_cursor_item | set_player_inventory |
window_open | window_close | transaction_rejected | state_id_mismatch |
prediction_mismatch | dimension_change | respawn | join | held_item_slot |
manual | timeout_legacy | disconnect | unknown
```

- Full resync = authoritative slot array replaced (`window_items`, `set_content`).
- Partial correction = one/more slots or cursor changed (`set_slot`, `set_cursor_item`, `set_player_inventory`).
- Each resync emits `inventory:resync` with `{ cause, revisionBefore, revisionAfter, changedSlots }`.
- Coalesce same-tick partial corrections with `queueMicrotask` into one `window:snapshot` event; raw packets remain in the journal.
- `state_id_mismatch_suspected` is a suspicion, not proof of rejection; Paper executes the click and resyncs afterward.

### 11.7 Ghost items and divergence (precise definition)

> A **ghost item** is an item present in `clientVisible` (what the player sees) that a subsequent authoritative correction/resync contradicts — for example, visible non-empty while authoritative is empty or a different item/count.

Detection:
- After a correction/resync, compare affected slots in `clientVisible` against `authoritative`.
  - visible non-empty and not deep-equal to authoritative → candidate;
  - visible non-empty and authoritative empty → definite ghost.
- Confirm after a microtask stabilization window and emit `ghost:detected` once per `(windowId, slot, revision)`.
- Clear when a later authoritative update matches the visible state or the window closes.
- **No response is not evidence of a ghost.** Modern clicks may be fully valid and silent.
- Separately track **proxy-induced divergence**: `forwarded` contains operations the client never made (raw duplicates/mutated clicks), so `clientVisible` may diverge even when the server sends no correction. Emit `inventory:divergence` with `downstream_divergence_suspected`; never label this a server rejection.
- Stats: `ghostsDetected`, `ghostsActive`, `divergencesSuspected`, `lastGhostAt`.

Limitations:
- Versions without `changedSlots` cannot predict arbitrary changes; ghost detection is limited to clicked slots and legacy transaction outcomes.
- Server plugins that silently modify inventory without resync can produce false positives.
- Paper/vanilla differences and real GUI state still need a vanilla-client check.

### 11.8 API surface

```ts
class WindowAudit extends TypedEmitter<WindowAuditEvents> {
  constructor(options: {
    version: string;
    data: MinecraftData;
    pendingClickTimeoutMs?: number;   // legacy transaction timeout, default 5000
    ackWindowMs?: number;             // modern silence correlation window, default 1000
    ghostDetection?: boolean;         // default true
    history?: number;                 // snapshot ring buffer, default 32
    now?: () => number;               // injectable clock for tests
  });

  handleServerPacket(name: string, data: unknown): void;
  handleClientPacket(name: string, data: unknown, origin?: ClickOrigin): void;
  handleForwardedClick(click: NormalizedClick, origin: ClickOrigin): void;

  getWindow(windowId: number): WindowState | undefined;
  getCurrentWindow(): WindowState | undefined;
  getVisibleSlots(windowId?: number): ReadonlyArray<ItemStack | null>;
  getForwardedSlots(windowId?: number): ReadonlyArray<ItemStack | null>;
  getAuthoritativeSlots(windowId?: number): ReadonlyArray<ItemStack | null>;
  getCursor(windowId?: number): ItemStack | null;
  getPendingClicks(): ReadonlyArray<PendingClick>;
  getGhostItems(): ReadonlyArray<GhostItem>;
  getDivergences(): ReadonlyArray<Divergence>;
  getResyncs(limit?: number): ReadonlyArray<ResyncEvent>;
  getStats(): AuditStats;
  getReport(): AuditReport;           // stable JSON, journal-able

  reset(reason: string): void;
  dispose(): void;
}
```

Events:

```ts
interface WindowAuditEvents {
  'window:open': (e: { windowId: number; type: string; title: unknown; slots: number }) => void;
  'window:close': (e: { windowId: number; reason: string }) => void;
  'window:slots': (e: { windowId: number; cause: ResyncCause; changedSlots: number[] }) => void;
  'click:pending': (e: PendingClick) => void;
  'click:confirmed': (e: PendingClick & { latencyMs: number; source: 'transaction' | 'confirm_transaction' | 'broadcast' }) => void;
  'click:corrected': (e: PendingClick & { reason: 'prediction_mismatch' | 'state_id_mismatch' }) => void;
  'click:unacknowledged': (e: PendingClick & { reason: 'no_explicit_ack' }) => void;
  'click:rejected': (e: PendingClick & { reason: RejectReason }) => void; // legacy/explicit only
  'inventory:resync': (e: ResyncEvent) => void;
  'inventory:divergence': (e: Divergence) => void;
  'ghost:detected': (e: GhostItem) => void;
  'ghost:cleared': (e: GhostItem) => void;
  'audit:ready': () => void;
  'error': (e: Error) => void;
}
```

`AuditReport`:

```json
{
  "version": "1.21.11",
  "windowsOpened": 3,
  "clicks": {
    "sent": 12,
    "confirmed": 8,
    "corrected": 2,
    "unacknowledged": 2,
    "rejected": 0,
    "timedOutLegacy": 0,
    "duplicatesForwarded": 1
  },
  "resyncs": { "total": 2, "byCause": { "window_items": 1, "prediction_mismatch": 1 } },
  "ghosts": { "detected": 1, "active": 0 },
  "divergencesSuspected": 0,
  "pending": 0,
  "lastActivityAt": 123456
}
```

### 11.9 Integration

- Enabled per session via config; attached before the first play packet.
- Audit consumes inbound c2s/s2c packets **before** rules so rules/plugins see current state, and consumes actual outbound emissions **after** rules so the forwarded view includes proxy-created operations.
- Journal `audit` records and the footer include the final report.
- Library users can attach their own `WindowAudit` to a session or subscribe to the session's instance.
- Replay can rebuild audit state from a journal (`windowAudit` reconstruction) to validate rules; `replay --audit` prints the final report.

---

## 12. Window Mutator

### 12.1 Purpose

The write-side counterpart to audit. Builds, validates, and sends inventory packets with correct version-specific fields, sharing window/state state with `WindowAudit`.

Used by:
- rule action `mutate` / `duplicate.mode: mutate`,
- library consumers and plugins,
- replay tooling that re-issues clicks with rebuilt predictions/state IDs (opt-in; fresh action IDs only on legacy versions).

### 12.2 Version adapter `[verify]`

```ts
interface WindowPacketAdapter {
  version: string;
  supportsActionId: boolean;       // legacy transaction correlation
  supportsStateId: boolean;        // modern server revision
  supportsChangedSlots: boolean;
  supportsCursorItem: boolean;
  supportsTransactions: boolean;
  buttonField: 'button' | 'mouseButton';
  clickPacketName: 'window_click';
  buildClick(options: ClickOptions, state: MutatorState): PacketEnvelope;
  buildDrag(plan: DragPlan, state: MutatorState): PacketEnvelope[];
  buildResyncProbe(state: MutatorState): PacketEnvelope | null;
  simulateClick(click: NormalizedClick, state: WindowState): ClickPrediction;
  normalizeClick(data: unknown): NormalizedClick;
  validateClick(click: NormalizedClick, state: WindowState): ValidationResult;
}
```

- Derived from `minecraft-data` packet schemas (look up field presence/types), not hardcoded per version where possible.
- Verified modern shape (1.21.11): `windowId`, `stateId`, `slot`, `mouseButton`, `mode`, `changedSlots[]`, `cursorItem`; **no action ID** and no transaction packets. `stateId` is a server-managed 15-bit revision `(stateId + 1) & 32767`.
- Legacy action-ID versions and 1.17/1.18 transition shapes are encoded in the adapter table and verified against schemas.
- `action` (where present) is a monotonically increasing sequence; `nextActionId()` exists only when `supportsActionId`.
- `stateId` is taken from the latest authoritative/predicted window state; never increment it speculatively. If unknown and required, `buildClick` throws `StateIdUnavailableError` unless `force: true`.
- `simulateClick` computes the complete post-click `changedSlots` diff and `cursorItem` for the current state. Rebuilding only `stateId` is explicitly insufficient (Paper experiment).

### 12.3 API surface

```ts
class WindowMutator {
  constructor(options: {
    version: string;
    data: MinecraftData;
    audit: WindowAudit;
    send: (direction: 'c2s', name: string, data: unknown) => Promise<void>;
    now?: () => number;
  });

  click(options: ClickOptions): Promise<PacketEnvelope>;
  leftClick(slot: number, options?: Partial<ClickOptions>): Promise<PacketEnvelope>;
  rightClick(slot: number, options?: Partial<ClickOptions>): Promise<PacketEnvelope>;
  shiftClick(slot: number, options?: Partial<ClickOptions>): Promise<PacketEnvelope>;
  numberKey(slot: number, key: number): Promise<PacketEnvelope>;
  drop(slot: number, options?: { all?: boolean }): Promise<PacketEnvelope>;
  doubleClick(slot: number): Promise<PacketEnvelope>;

  drag(plan: DragPlan): Promise<PacketEnvelope[]>;
  dragStart(slot: number, button?: 0 | 1): Promise<PacketEnvelope>;
  dragAdd(slot: number): Promise<PacketEnvelope>;
  dragEnd(): Promise<PacketEnvelope>;

  closeWindow(windowId?: number): Promise<PacketEnvelope>;
  buildClick(options: ClickOptions): PacketEnvelope;   // no send
  simulate(options: ClickOptions): ClickPrediction;     // full changedSlots + cursorItem
  requestFullResync(): Promise<PacketEnvelope | null>;  // safe only outside an active drag
  validate(options: ClickOptions): ValidationResult;
  getState(): Readonly<MutatorState>;
}
```

```ts
interface ClickOptions {
  windowId?: number;        // default: current window
  slot: number;
  button?: 0 | 1 | 2;       // default 0; serialized as button/mouseButton by version
  mode?: ClickMode;         // default 0 (left)
  item?: ItemStack;         // override clicked item; default from audit visible slot
  stateId?: number;         // override; default latest server revision (modern)
  actionId?: number;        // legacy only; default next sequence
  prediction?: 'auto' | 'none'; // default auto: rebuild changedSlots + cursorItem
  resyncAfter?: boolean;    // request/forward authoritative state after emission
  force?: boolean;          // skip consistency checks
}

type ClickMode = 0 | 1 | 2 | 3 | 4 | 5 | 6;

interface DragPlan {
  button?: 0 | 1;           // default 0 (left drag)
  slots: number[];          // ordered, unique, valid for the window
  windowId?: number;
}
```

Semantics:
- All methods send through `session.sendC2S` so the packet passes through audit → plugins → rules → scheduler → journal. Mutator-originated packets are marked `origin: "mutator"` and rules can match that.
- Returns the envelope(s) actually built; `send` resolves after the scheduler accepts (not after the server responds). Use the audit's `click:confirmed`/`click:corrected`/`click:unacknowledged` events for response tracking; modern clicks may be silent.
- `buildClick` is pure and available for custom pipelines; `validate` reports slot range, mode/button validity, item mismatch, state ID availability, window openness.
- `resyncAfter` uses the adapter's resync probe when safe. Verified modern probe: `stateId=-1, slot=-999, mode=5, button=2, changedSlots=[]`. It is also a drag-end/reset operation, so it is forbidden during an active drag. If no safe resync exists, log `downstream_desync_possible` instead of claiming safety.

### 12.4 Click modes

| Mode | Meaning | Button |
|---|---|---|
| 0 | Left mouse | 0 |
| 1 | Right mouse | 0 |
| 2 | Shift-click | 0 |
| 3 | Number key | 0–8 (hotbar slot) |
| 4 | Drop key | 0 = one, 1 = all (Ctrl) |
| 5 | Drag | 0 = left, 1 = right, 2 = middle `[verify]` |
| 6 | Double-click | 0 |

`leftClick`/`rightClick`/`shiftClick` set the corresponding mode. `numberKey`, `drop`, `doubleClick` validate their mode-specific fields.

### 12.5 Drag phases `[verify]`

Vanilla drag is a sequence of `window_click` packets:
1. **Start**: cursor uses mode 5, button 0/1, slot = -999? `[verify exact sentinel]`, with the drag start marker.
2. **Add**: one packet per slot crossed, mode 5, same button, slot = target.
3. **End**: mode 5, slot = -999 / special, completing the drag.

The exact slots/buttons for start/end are version-dependent and will be encoded in the adapter. The public API hides them:
- `dragStart` begins a stateful drag; subsequent `dragAdd` calls must not repeat slots, must be in range, and must use the same symbol/cursor state.
- `dragEnd` finalizes; `drag(plan)` does all three.
- Invalid plans throw before sending anything (atomic validation).
- Drag state is per mutator/session; concurrent drags are rejected.

### 12.6 Legacy action ID vs. modern state ID

- **Legacy (≤1.16)**: `window_click.action` is a client-generated sequence echoed by the server in `transaction`/`confirm_transaction`. There is no `stateId`. Use `action` only.
- **Transition versions (1.17–1.18)**: exact `stateId`/`action` combinations are adapter-table entries verified from schemas; do not generalize from modern behavior.
- **Modern (verified 1.21.11)**: `window_click` has `stateId`, `mouseButton`, `mode`, `changedSlots[]`, and `cursorItem`. **There is no action ID and no play-state transaction packet in either direction.** Clientbound synchronization is `window_items`, `set_slot`, `set_cursor_item`, and `set_player_inventory`.
- `stateId` semantics:
  - Server-managed 15-bit revision: `next = (stateId + 1) & 32767`.
  - It is not a request ID or idempotency key. A valid click can leave it unchanged.
  - Paper compares it, executes the click anyway, then sends a full resync on mismatch or partial corrections otherwise. Stale state is not rejection.
- Adapter behavior:
  - `supportsActionId`: allocate fresh `action` values; expose them in normalized clicks.
  - `!supportsActionId`: omit `action` entirely; do not invent one.
  - `supportsStateId`: use the latest server revision; never increment speculatively.
  - `supportsChangedSlots`: rebuild the full post-click prediction, including item hashes/components and `cursorItem`.
  - `!supportsChangedSlots`: mark prediction unavailable; `mutate` copies are skipped rather than sending misleading packets.
- Replay:
  - Same-version replay can optionally re-issue clicks via the mutator (`--remutate-clicks`) with rebuilt predictions and current state ID; fresh action IDs only where the schema has them.
  - Cross-version replay is **not supported in v0.1**; the journal records the version and the reader refuses mismatches unless explicitly overridden. The adapter interface is designed so a future migrator can target another version.

### 12.7 Validation rules

- Window must exist (except `closeWindow` of window 0).
- `slot` integer in `[-999, slotCount)`; sentinel values only where the version/protocol allows (drag/drop).
- `mode` 0–6; `button` valid for the mode; `key` 0–8 for number key.
- `changedSlots` length ≤ 128 (config), slots unique, in range.
- Clicked item must match the visible slot unless `force`; count/NBT comparison is deep.
- A pending click for the same action ID must not already exist on legacy versions; action IDs always advance. Modern versions have no action ID to validate.
- Drag: `slots.length >= 1`; no duplicates; same window; cursor item compatible. Do not mutate an active drag without a complete stateful drag model.
- Server state ID must be known for versions that require it; otherwise `StateIdUnavailableError`.
- Predictions must be complete: changedSlots, cursorItem, item count/components/hashes. `stateId`-only mutation is rejected by validation.
- If prediction state, component hashing, current window, or click-mode simulation is unavailable, skip the mutated copy (`mutate_copy_skipped`) and forward the original unchanged.
- Resync probes are forbidden during active drags; if unavailable, log `downstream_desync_possible`.
- Mutator errors are thrown before any packet is sent where possible; partial drag failures close the drag state and emit an error.

### 12.8 How audit, mutator, rules, and replay share state

```
                         ┌─────────────────────────────┐
                         │  WindowAudit (authoritative) │
                         │  windows, slots, stateId,    │
                         │  pending clicks, ghosts      │
                         └──────────────┬──────────────┘
                                        │ read state / events
              ┌─────────────────────────┼─────────────────────────┐
              │                         │                         │
     ┌────────▼────────┐      ┌─────────▼─────────┐      ┌────────▼────────┐
     │ WindowMutator   │      │ Rule engine       │      │ Replay          │
     │ build clicks /  │      │ audit predicates, │      │ remutate clicks │
     │ drags, action ID│      │ mutate action     │      │ reconstruct     │
     └────────┬────────┘      └─────────┬─────────┘      └────────┬────────┘
              │                         │                         │
              └───────────────┬─────────┴─────────────────────────┘
                              │
                    session.sendC2S / scheduler
                              │
                    audit observes every emitted packet
```

- One `WindowAudit` and one `WindowMutator` per session, created together.
- The mutator never mutates audit state directly; it builds packets. When the packet goes through `session.sendC2S`, audit sees it and creates a pending click exactly as if a client sent it. This keeps action IDs/state IDs coherent and avoids double-counting.
- Rules read the audit snapshot at match time; the `mutate` action calls the mutator to rebuild a click, then routes it through the same send path.
- Replay can instantiate the same pair for reconstruction (`--audit`) and for `--remutate-clicks`. It does not share the live session's instances; it creates a replay-scoped pair.
- Journal `audit` records are the serialized form of audit events, not a second source of truth. On replay, rebuild from packets first; use audit records only for cross-checking (and report mismatches as warnings).

---

## 13. Library API and plugins

### 13.1 Public exports (`src/index.ts`)

```ts
// Proxy
export { createProxy, startProxy, loadConfig, defineConfig } from './config/...';
export type { ProxyConfig, ProxyHandle, ProxyEvents, Session, SessionInfo } from './...';

// Rules
export { compileRules, RuleEngine, loadRules } from './rules/...';
export type { Rule, RuleMatch, RuleAction, PacketContext } from './rules/...';

// Journal
export { JournalWriter, JournalReader, replayJournal, inspectJournal } from './journal/...';
export type { JournalHeader, JournalRecord, JournalPacket, JournalForward } from './journal/...';

// Audit / mutator
export { WindowAudit, WindowMutator, createWindowAdapter } from './audit/...';
export type { WindowState, PendingClick, GhostItem, AuditReport, ClickOptions, DragPlan } from './...';

// Protocol helpers
export { getSupportedVersions, getProtocolVersion, getPacketNames } from './protocol/...';

// Plugins
export { definePlugin } from './plugins/...';
export type { ProxyPlugin, PluginAPI, PacketHook } from './plugins/...';
```

### 13.2 `createProxy`

```ts
import { createProxy } from '@torzodmc/protocol-proxy';

const proxy = await createProxy({
  proxy: {
    mode: 'protocol',
    listen: { host: '127.0.0.1', port: 25566 },
    upstream: { host: '127.0.0.1', port: 25565 },
    minecraft: { version: '1.21.11' },
  },
  journal: { enabled: true, dir: './journals' },
});

proxy.on('session:open', (session) => {
  console.log(session.id, session.info.version);
  session.audit?.on('click:confirmed', (e) => console.log('confirmed', e.clickId));
});

await proxy.start();
console.log('listening on', proxy.address);

// later
await proxy.stop({ reason: 'library_shutdown' });
```

`ProxyHandle`:
- `start(): Promise<AddressInfo>`
- `stop(opts?): Promise<void>`
- `address: AddressInfo | null`
- `sessions: ReadonlyMap<string, Session>`
- `metrics: MetricsSnapshot`
- `reloadRules(): Promise<ReloadResult>`
- `on(event, handler): this` with typed events: `session:open`, `session:close`, `packet`, `forward`, `rule:applied`, `audit:*`, `rules:reloaded`, `error`.

### 13.3 Plugin contract

```ts
export interface ProxyPlugin {
  name: string;
  version?: string;
  setup?(api: PluginAPI): void | Promise<void>;
  teardown?(): void | Promise<void>;
}

export interface PluginAPI {
  onPacket(handler: PacketHook, options?: { priority?: number; direction?: 'c2s' | 's2c' }): () => void;
  onSessionStart(handler: (session: SessionFacade) => void): () => void;
  onSessionEnd(handler: (session: SessionFacade, reason: string) => void): () => void;
  registerAction(name: string, handler: CustomActionHandler): () => void;
  registerMatcher(name: string, handler: CustomMatcher): () => void;
  getSession(id: string): SessionFacade | undefined;
  logger: Logger;
  config: Readonly<ProxyConfig>;
}

export type PacketHook = (
  context: PacketContext
) => void | PacketDecision | Promise<void | PacketDecision>;

export interface PacketDecision {
  action?: 'continue' | 'drop' | 'replace';
  data?: unknown;
}
```

- Plugins run **after** audit and journal `in`, **before** rules, in ascending priority (default 100); ties by load order.
- A plugin can drop/replace a packet; rules still run on the resulting packet unless `drop` ends the pipeline.
- Async hooks are awaited; a slow hook blocks the session's packet pipeline (documented; no timeout in v0.1, but `limits.pluginTimeoutMs` is planned).
- Plugins are loaded from config paths via dynamic `import()`; only trusted code. They are the extension point for bespoke matchers/actions.
- Built-in rule actions are registered through the same registry internally, so third-party actions behave identically.
- Errors in a plugin are caught, logged, and do not crash the proxy; the packet continues unchanged unless the plugin explicitly dropped it.

### 13.4 Session facade

```ts
interface SessionFacade {
  id: string;
  info: SessionInfo;                 // usernames, endpoints, version, auth labels (no tokens)
  audit?: WindowAudit;
  mutator?: WindowMutator;
  metrics: SessionMetrics;
  send(direction: 'c2s' | 's2c', name: string, data: unknown): Promise<void>;
  close(reason: string): void;
  journal?: { path: string; records: number };
}
```

---

## 14. Metrics and structured logs

### 14.1 Metrics

Per session (journal footer, logs, library):

- bytes/packets by direction
- rule matches, actions by type
- dropped, duplicated, delayed, reordered, replaced, injected, disconnected
- audit: windows opened, clicks pending/confirmed/rejected/timed out, resyncs by cause, ghosts detected/active
- journal: records, bytes, rotations
- queue depth max, scheduler lag

Aggregate (Prometheus endpoint, no per-session label by default):

```text
protocol_proxy_sessions_active
protocol_proxy_sessions_total
protocol_proxy_packets_total{direction}
protocol_proxy_bytes_total{direction}
protocol_proxy_rule_actions_total{action}
protocol_proxy_packets_dropped_total
protocol_proxy_packets_duplicated_total
protocol_proxy_audit_clicks_pending
protocol_proxy_audit_clicks_rejected_total{reason}
protocol_proxy_audit_ghosts_active
protocol_proxy_journal_bytes_total
protocol_proxy_rule_reloads_total{result}
protocol_proxy_uptime_seconds
```

- `GET /metrics` → Prometheus text.
- `GET /metrics.json` → aggregate JSON plus per-session summary (authenticated? bind localhost by default; no auth in v0.1, document).
- `GET /healthz` → `{status:"ok", sessions, version}`.
- High-cardinality packet labels only in debug logs/journal, never in Prometheus.

### 14.2 Logs

- `pino` JSON to stdout by default; `pretty` when TTY and `format: auto`.
- Every log includes `component`, `sessionId` when applicable, `version`, `mode`.
- Packet logs at `debug` include name/direction/seq/size, never payloads by default; `trace` can include redacted payloads for local debugging.
- Auth tokens, device codes (after first display), and journal payloads are redacted/never logged.
- Errors include stack traces at `error`; per-packet errors at `warn` with `code`.
- A `--log-file` writes the same JSON stream (no rotation in v0.1; document).

### 14.3 Error model

All user-facing failures carry a stable code, a short message, and structured details:

| Code | When | Behavior |
|---|---|---|
| `PP_CONFIG_INVALID` | Config/schema validation | Exit 2 before listening |
| `PP_RULE_INVALID` | Rule compile/validation | Exit 2 at startup; on hot reload keep old rules |
| `PP_VERSION_UNSUPPORTED` | Unknown/unavailable version | Exit 2 |
| `PP_VERSION_MISMATCH` | Downstream handshake differs | Disconnect client, log |
| `PP_UPSTREAM_CONNECT` | TCP/connect timeout/auth start failure | Close session, sanitized kick |
| `PP_UPSTREAM_AUTH` | Microsoft/token failure | Close session, actionable log; never log token |
| `PP_DOWNSTREAM_LOGIN` | Accepted client login failure | Close socket |
| `PP_PACKET_DECODE` | Malformed inbound packet | Close session (or drop if `limits.tolerantDecode`) |
| `PP_PACKET_ENCODE` | Packet fails destination validation | Drop + metric, or close if `strictPackets` |
| `PP_QUEUE_OVERFLOW` | Scheduler queue limit | Close session |
| `PP_JOURNAL_IO` | Write/rotate failure | Stop journaling for session, keep proxying, surface error |
| `PP_REPLAY_INVALID` | Bad journal/version/direction | Exit 2/3 |
| `PP_PLUGIN_LOAD` | Bad plugin import/setup | Fatal at startup; hot load failures logged |
| `PP_AUDIT_STATE` | Impossible inventory transition | Log + audit `error`, do not close traffic |
| `PP_MUTATOR_INVALID` | Invalid click/drag build | Throw before send; surfaced to caller/rule |

- `ProxyError` extends `Error` with `code`, `details`, `cause`, `sessionId`.
- CLI maps error codes to exit codes (2 config/rules, 3 version, 4 upstream, 5 partial replay, 1 unexpected).
- The library exports error classes and codes.

### 14.4 Performance targets

- Baseline memory: < 60 MB with one idle session (Node 24, no journal).
- Rule evaluation: < 1 ms median for 10 rules / 100 predicates on a typical packet.
- Throughput: ≥ 5,000 forwarded packets/s single session on the dev machine; no unbounded allocations per packet.
- Journal overhead: < 25% throughput drop with `in + forwards` capture on an SSD; rotation keeps files bounded.
- Scheduler latency accuracy: ± 10 ms for delays ≥ 50 ms under normal load; document OS timer limits.
- No packet queue growth without bound; queue depth is a metric and overflow is a clean close.
- Add `npm run bench` (not a CI gate) to measure rule eval, journal write, and forwarding throughput.

---

## 15. Authentication, encryption, and limitations (README/docs must state)

### 15.1 Transparent mode

- Minecraft encrypts the connection after login when the server is in online mode. The proxy cannot decode or modify packets; it only shapes bytes.
- Transparent mode is suitable for latency/jitter/bandwidth tests, connection stability, and packet-loss-like behavior at the TCP level.
- It cannot record a replayable session, duplicate clicks, or inspect inventory.

### 15.2 Protocol-aware mode (verified constraints)

- The proxy terminates both connections. The downstream client authenticates to the proxy (offline by default, optional online mode). The proxy authenticates to the upstream server independently.
- **`minecraft-protocol` servers default to online mode.** The proxy must explicitly set `'online-mode': false` for the offline default; otherwise clients need Mojang session verification just to reach the proxy.
- Downstream online mode verifies the client against Mojang and gives the proxy the verified UUID/name, but **no reusable access token**. The client only sends an encrypted shared secret/verify token during the login exchange. It cannot be relayed upstream.
- For an **online-mode upstream**, the proxy needs its own Minecraft account/token (Microsoft device-code flow or a token provided via env/file). The backend sees the proxy's account, not the original player.
- One account per concurrent session is required for distinct identities. Do not pool one account across players: duplicate identities cause kicks, chat-signature problems, and usually violate server rules/EULA.
- A vanilla client connecting to the proxy does **not** transfer its Mojang session to the upstream. Player identity is not preserved. Do not use this to impersonate players.
- Offline/local servers are the primary target; they need no Microsoft account. Offline UUIDs differ from premium UUIDs, so whitelists, permissions, skins, and chat behavior will differ.
- **Chat signing is not transparent.** On 1.19+, chat is signed with keys tied to the upstream account/session; re-encoding can invalidate signatures. Servers enforcing secure profiles may reject chat from offline downstream clients. The test Paper profile sets `enforce-secure-profile=false`.
- **Forge/Velocity login channels are not transparent.** `minecraft-protocol`'s client auto-declines `login_plugin_request`; Velocity modern forwarding and Forge login handshakes are unsupported in v0.1. BungeeCord legacy forwarding may work via `fakeHost` (untested).
- **Record/replay is only guaranteed for the local offline topology.** Protocol-aware recording of an online server is possible for the proxy's own account but is best-effort; chat signing, identity, and server plugins can change behavior. Document this honestly.
- No auth bypass, token theft, session spoofing, or anti-cheat evasion is implemented or supported.
- Running a proxy against third-party servers may violate their rules. Test locally or with permission.
- Encryption means a transparent proxy cannot inspect traffic; protocol-aware mode is the only way to inspect/rewrite, and it necessarily re-originates the connection.

### 15.3 Microsoft/token auth implementation notes

- Use `prismarine-auth` (via `minecraft-protocol`) with device-code (default) or MSAL flow.
- Device-code prompt is shown once; tokens cached in `profilesFolder` (default `.auth/`, gitignored).
- `auth: 'offline'` **ignores `session`/`accessToken`** and derives an offline UUID. Token auth must use a **custom auth function** that sets `client.session`/`options.session`, `haveCredentials`, `accessToken`, and calls `options.connect(client)`. Do not advertise `auth: offline + token`.
- Token env/file mode is for CI/automation; tokens are never logged or journaled. Document file permissions.
- Auth failures produce a clear, actionable error and close the session; no retries with different identities.
- Add a `doctor` check that warns if `auth: microsoft` is used with an offline upstream or vice versa, and if a token auth mode lacks credentials.

### 15.4 Threat model and privacy posture

| Asset | Risk | Mitigation |
|---|---|---|
| Auth tokens | Leakage via logs/journal/config | Tokens only from env/file; pino redaction; never in journal; no token in error messages; `.auth/` gitignored |
| Session contents (chat, inventories) | Journal is a plaintext recording | Redaction defaults; docs warn; local `journals/` gitignored; user controls retention |
| Downstream clients | Proxy accepts connections from localhost by default | Bind `127.0.0.1` default; `maxSessions`; no auth on metrics; docs warn before exposing publicly |
| Upstream server | Rules can inject malicious/invalid packets | Tool is for testing; no stealth/anti-cheat evasion; user responsibility; validation limits |
| Plugins | Arbitrary code execution | Only trusted plugins; loaded explicitly via config; docs state no sandbox |
| Metrics endpoint | Inventory/session metadata exposure | Localhost default; aggregate metrics only; `/metrics.json` per-session optional and documented |
| Replay | Re-sending old actions to a live server | Replay is explicit; c2s replay uses the configured identity; docs warn it is stateful/best-effort |

Explicit non-goals restated in `SECURITY.md`: auth bypass, session hijacking, identity spoofing, anti-cheat evasion, and stealth. Reports about those are out of scope.

### 15.5 Responsible-use note

The proxy is a debugging and protocol-research tool. Running it against servers without permission can violate terms of service and get accounts banned. The README recommends local offline Paper for all examples and includes a warning before any online-mode instructions.

---

## 16. Testing strategy

### 16.1 Unit tests (Vitest)

- Config: defaults, precedence, env parsing, unknown keys, invalid ports/versions/auth combos.
- Rule schema/compile: duplicate IDs, invalid action combos, globs, predicates, version ranges, field paths, max delay.
- Matcher: eq/ne/in/exists/regex/contains/gt/lt, nested paths, arrays, missing fields, all/any/none.
- Actions: delay timings (fake timers), drop probability/every/count, duplicate count/gap, reorder strategies/time windows/overflow, replace set/delete/merge, inject validation, disconnect, mutate (with mocked mutator).
- Scheduler: ordered vs concurrent, due-time ordering, queue overflow, cancellation on close.
- Journal: header/footer, codec (Buffer/BigInt/undefined), redaction, rotation by size/time, gzip, partial line, schema validation, checksum.
- Codec: round-trip fuzz-ish fixtures for representative packet payloads.
- Audit: per-version schema adapter, window open/close, slot updates, pending click confirm/reject/timeout, stateId mismatch, resync causes, ghost detection, report.
- Mutator: click construction per version, mode/button validation, action sequence wrap, stateId availability, drag phases, atomic validation.
- Transparent shaper: latency/jitter bounds, token bucket, backpressure, cleanup.
- Metrics registry and Prometheus rendering.
- CLI parsing and config merge (without spawning).

### 16.2 Integration tests (in-process, CI)

Fixture upstream: a `minecraft-protocol` server (offline) that:
- accepts login, sends play `login` + `position`,
- records all received packets,
- can send scripted `window_items`, `set_slot`, `transaction`, `custom_payload`,
- exposes helpers to wait for packet names.

Fixture client: `minecraft-protocol` client (offline) connecting to the proxy:
- logs in, waits for play login,
- sends/collects packets,
- can perform inventory clicks via raw packets (or mineflayer later).

Scenarios:
1. Normal relay: client → proxy → fixture server; client receives play login; packets both ways match exactly (names + deep-equal payloads).
2. Record: journal written with header/in/forward/footer; counts match; inspect command summary.
3. Replay c2s: replay journal to a fixture server; server receives the same c2s packet sequence (minus keepalives/play login).
4. Delay rule: measure forward timestamps/arrival tolerance; other packets unaffected.
5. Duplicate click: server receives 2 `window_click` packets; all other packets forwarded once.
6. Drop/duplicate/reorder/replace/inject/disconnect: each asserted at the fixture server/client.
7. Hot reload: write a new rule file; next matching packet uses it; bad reload keeps old rules and logs.
8. Audit: scripted window packets produce expected pending/confirmed/rejected/ghost report; journal has audit records.
9. Mutator: send a drag; fixture server sees the expected phase sequence; action IDs advance.
10. Transparent: TCP echo server + proxy; bytes equal; measured latency within tolerance; bandwidth cap smoke.
11. Shutdown: sessions close, journals flush, no leaked handles.

Runtime: target < 60 s on CI; use port 0/ephemeral ports, no sleeps where events can be awaited.

### 16.3 Paper E2E (verified setup)

**Pinned target: Paper 1.21.11 build 132, Java 21, offline mode, localhost only.**

Why this pin (verified 2026-12-12):
- Paper 1.21.11 build 132 is STABLE and runs on the installed Java 21.
- `minecraft-protocol` 1.68 / `minecraft-data` 3.119 support protocol 774.
- Paper 26.3 (latest stable) needs Java 25 and has **no `minecraft-data` protocol data**, so the proxy cannot parse it yet.
- Paper 26.1.2 is bot-testable (protocol 775, client version `26.1`) with Java 25 and is documented as experimental; 26.3/26.4 are out of scope.

Smoke tests already passed in this environment:
1. Direct nmp bot → Paper 1.21.11: login, 31 play packets, “joined the game”.
2. Bot → **raw TCP proxy** → Paper: 40 play packets, “ProxyBot joined the game”.
3. In-process `mc.createServer` mock upstream (no Java): client login + 2 play packets.

Cold Paper startup measured `Done (101.5s)`; warm starts `23.7–29.1s`. A 180–300s readiness timeout is required.

`scripts/paper-test.mjs` design:

- Query the **Paper API v3** (v2 is sunset) with a descriptive User-Agent:
  - `https://fill.papermc.io/v3/projects/paper/versions/1.21.11/builds`
  - User-Agent: `protocol-proxy-dev/0.1 (https://github.com/torzodmc/protocol-proxy)`
- Pick the first `STABLE` build or honor `--build 132`.
- Download to a cache directory (default `.paper-test/cache/paper-1.21.11-132.jar`; gitignored), verify SHA-256:
  - verified SHA-256 for build 132: `5ffef465eeeb5f2a3c23a24419d97c51afd7dbb4923ff42df9a3f58bba1ccfba`
- EULA: only write `eula=true` when `--accept-eula` / `PAPER_ACCEPT_EULA=1`; log the acceptance; never silently accept for interactive users.
- `server.properties` (ASCII, no BOM):
  ```properties
  server-port=<free port>
  server-ip=127.0.0.1
  online-mode=false
  enforce-secure-profile=false
  motd=protocol-proxy test
  max-players=5
  view-distance=4
  simulation-distance=4
  spawn-protection=0
  generate-structures=false
  allow-nether=false
  sync-chunk-writes=false
  enable-status=true
  difficulty=peaceful
  ```
  Do **not** set a bare `level-type=flat` (Paper logs `No key layers in MapLike[{}]`); use the default world for tests.
- Start: `java -Xms1G -Xmx2G -jar paper.jar --nogui` with `windowsHide: true`; stream logs to console and `.paper-test/server.log`.
- Wait for `/Done \([\d.,]+s\)! For help, type "help"/` (timeout 300s).
- Run `--run "npm run test:e2e:paper"` (or the default internal flow).
- Stop by writing `stop\n` to stdin and waiting for exit (up to 60s). Only fall back to `taskkill /PID <pid> /T /F` on Windows or `SIGKILL` elsewhere; never kill first.
- Always clean up; `--keep` preserves world/logs for debugging.
- Cache the jar and Paper's `libraries/`/`versions/` remap output; do **not** cache `world/`.

`test/e2e/paper.spec.ts`:
- Start proxy on an ephemeral port with a journal enabled.
- Connect a `mineflayer` bot through the proxy (offline username), wait for spawn, move, open inventory, click a slot, chat, disconnect.
- Assert: login, play packets received, no proxy errors, journal written, audit report contains at least one click.
- With rules: delay 200ms + duplicate-click 1; assert fixture server sees 2 clicks and control packets forwarded once.
- Record → replay c2s into a fresh server; assert the bot joins and the replay report succeeds.
- A full real-vanilla GUI test is manual (see below).

CI:
- Main workflow: lint, typecheck, unit + in-process integration, build, CLI `--help`/`versions`; Node 22/24/26.
- Paper workflow: `main` + weekly cron + `workflow_dispatch`; Ubuntu, Temurin Java 21, Node 24, cached jar; one job (not in the matrix); timeout 20 min.
- Paper is GPL-3.0: download at test time, **never commit or redistribute the jar**. Do not commit worlds/game assets.
- Docker Compose is contributor convenience only; Docker is unavailable on the maintainer machine and the primary path is the Node script.

Vanilla manual checklist (`docs/acceptance.md`) — clean vanilla profile, exact 1.21.11, no mods:
1. Baseline direct connect to `127.0.0.1:25565`; verify spawn/movement/chunks.
2. Through proxy at `127.0.0.1:25566`; server-list ping shows correct MOTD/version/player count.
3. Login/spawn with no invalid-packet or timeout errors.
4. Movement: walk, sprint, jump, sneak, fly (creative).
5. World: break/place blocks, use item, attack entity, open chest/furnace.
6. Inventory: pick up, move, split, drag, shift-click, **double-click-to-collect** (must still work with the duplicate-click rule configured correctly).
7. Chat/commands: chat and `/help`; no secure-profile kick.
8. Death/respawn; dimension change if enabled.
9. Delay rule at 200ms: interactions lag, keepalive stays healthy, handshake/login unaffected.
10. Duplicate-click rule: verify one item moves, proxy counters show the duplicate, and other packets are unchanged.
11. Record 60s covering the above; replay into a fresh world; compare position/inventory/blocks.
12. Failure injection: kill proxy/Paper mid-session, reconnect cleanly.
13. 10+ minute idle/moving: keepalive and memory stable.

### 16.4 Fixtures and golden files

- Packet fixtures per version for `window_click`, `window_items`, `set_slot`, `transaction`, `window_open`, `custom_payload`.
- Journal golden file (small, redacted) locked by snapshot test; schema compatibility test.
- Rule fixtures for each action and matcher.
- Deterministic seeds for jitter/probability tests (`PP_TEST_SEED`).

### 16.5 Coverage and quality gates

- `npm run lint`, `npm run typecheck`, `npm test -- --coverage`, `npm run build`, `npm run test:cli` (built binary smoke).
- Coverage thresholds: 80% lines/statements, 70% branches for `src/` (raise over time); exclude CLI UI and generated types.
- No `any` in public APIs; `strict` + `noUncheckedIndexedAccess` + `exactOptionalPropertyTypes`.
- `npm pack --dry-run` check in CI (package contents sanity).

---

## 17. CI, publishing, and repo setup

### 17.1 GitHub Actions `.github/workflows/ci.yml`

- Trigger: push to `main`, pull requests.
- Main job: `ubuntu-latest`, Node **22, 24, 26**; timeout 10 min.
- Steps: `actions/checkout@v7`, `actions/setup-node@v7` with npm cache, `npm ci`, `npm run lint`, `npm run typecheck`, `npm test -- --coverage`, `npm run build`, `npm run smoke`.
- Windows smoke job: `windows-latest`, Node 24, unit + in-process integration; catches path/CRLF/port issues (the maintainer develops on Windows).
- Upload coverage artifact (no external service required).
- Concurrency group to cancel stale runs.

### 17.2 Paper workflow `.github/workflows/paper-e2e.yml`

- Trigger: push to `main`, weekly cron, `workflow_dispatch`; PRs only with label `e2e`.
- One job, **not** in the Node matrix: `ubuntu-latest`, `actions/setup-java@v6` Temurin 21, `actions/setup-node@v7` Node 24.
- Cache `~/.cache/protocol-proxy/paper` by exact version/build/SHA; re-verify SHA-256 each run.
- `node scripts/paper-test.mjs --accept-eula --version 1.21.11 --build 132 --port 0 --run "npm run test:e2e:paper"`.
- Timeout 20 min (cold Paper measured >100s; warm ~24–30s).
- Artifacts on failure: `.paper-test/server.log`, proxy logs, journals, audit report.
- Document: main CI uses the mock upstream; this job is the real-server gate.

### 17.3 GitHub repo

- `gh repo create torzodmc/protocol-proxy --public --source . --remote origin --push` (repo currently absent; user to confirm public).
- Description: "Record, replay, delay, and de-duplicate Minecraft Java packets between a vanilla client and a Paper server."
- Default branch `main`; MIT license; topics: `minecraft`, `minecraft-protocol`, `proxy`, `paper`, `record-replay`, `mineflayer`, `typescript`, `testing`.
- Tag `v0.1.0`; GitHub release with generated notes and a short feature list.
- Enable branch protection after first release (solo repo, optional).
- Include a minimal bug-report issue template and PR checklist.
- SECURITY.md: responsible disclosure, no auth-bypass reports, supported versions.
- Add `.gitattributes` with `* text=auto` and `*.jsonl text eol=lf` so journal fixtures stay byte-stable on Windows.

### 17.4 npm (optional, later)

- `protocol-proxy` is taken by an unrelated AI proxy package; use **`@torzodmc/protocol-proxy`** if publishing.
- Scope availability was checked and returned 404, but the npm account `torzodmc` may not exist yet — npm accounts are separate from GitHub. Register/claim the npm username or choose an org before publishing.
- Binary collision: the unrelated package also installs a global `protocol-proxy` bin. Keep our bin name `protocol-proxy` for discoverability, document the collision, and consider a `pproxy` alias if needed.
- `package.json` fields optimized for publish: `name`, `version`, `description`, `type`, `engines`, `bin`, `main`/`exports`, `types`, `files`, `repository`, `homepage`, `bugs`, `keywords`, `license`, `sideEffects: false`.
- Scoped publish requires `publishConfig.access: public` or `--access public`.
- `prepublishOnly`: lint + typecheck + test + build.
- Not publishing in v0.1 unless requested; GitHub install works:
  `npm install github:torzodmc/protocol-proxy`.
- Release workflow with `id-token: write` + `npm publish --provenance` can be added once npm publishing is enabled.

### 17.5 README requirements

- One-paragraph what/why, mode comparison table.
- Quick start with local Paper (offline) and vanilla client.
- Install (GitHub, future npm).
- Config example.
- Rules example (delay + duplicate-click).
- Journal record/replay commands.
- Auth/encryption limitations with prominent warning.
- Version support table.
- Library API snippet.
- Testing instructions.
- Non-goals/ethics.
- License.

---

## 18. Implementation milestones

### Phase 0 — Scaffold (foundation)

- `package.json`, tsconfig, ESLint/Prettier, Vitest, CI skeleton, LICENSE, README stub.
- Config schema/loader with tests, logger, errors, CLI skeleton (`start`, `versions`, `--help`).
- **Exit:** `npm run lint && npm run typecheck && npm test && npm run build` green in CI.

### Phase 1 — Transparent relay

- TCP server/client, shaper (latency/jitter/bandwidth), backpressure, metrics, cleanup.
- CLI flags and config wiring; integration test with echo server.
- **Exit:** transparent proxy passes bytes, shaper timing tests pass, no leaked sockets.

### Phase 2 — Protocol-aware relay + journal

- Downstream server/upstream client, session manager, play login forwarding, keepalive policy.
- Packet pipeline, scheduler (ordered), journal writer/reader/redaction/rotation, `journal inspect`.
- Integration: fixture client/server relay; record + inspect.
- **Exit:** play-state traffic forwarded; journal valid; normal session test green.

### Phase 3 — Rule engine + hot reload

- Rule schema/compile/matcher/actions (delay/drop/duplicate/reorder/replace/inject/disconnect).
- Scheduler integration, traces, action metrics, watcher, `rules validate/test`.
- Example rules, delay/duplicate acceptance integration.
- **Exit:** all actions tested; hot reload; delay + duplicate-click rules pass.

### Phase 4 — Window audit + mutator

- Version adapters derived from minecraft-data; window store, pending clicks, resync classification, ghost detection.
- Mutator click/drag builders, validation, shared state; `mutate` rule action; audit journal records/report.
- Per-version fixture tests.
- **Exit:** audit report matches scripted sequences; mutator drag packets validate; no regressions.

### Phase 5 — Replay

- Journal reader → c2s replay to upstream; s2c replay listener; timing/speed/filters; `--dry-run`; audit reconstruction report.
- Integration: record → replay equality; CLI tests.
- **Exit:** recorded c2s session replays to fixture server; s2c replays to a client; docs.

### Phase 6 — Library, plugins, metrics HTTP

- Public exports, `createProxy`, typed events, session facade, plugin loader/API, custom matcher/action registry.
- Prometheus/JSON metrics server, healthz, logs polish.
- Example library + plugin; tests.
- **Exit:** library example runs; plugin hook modifies/drops packets; metrics endpoint verified.

### Phase 7 — Paper E2E, docs, release

- `scripts/paper-test.mjs`, docker-compose, docs (all files), README, acceptance checklist.
- Run Paper + mineflayer + manual vanilla checklist; capture evidence.
- Package audit, `npm pack --dry-run`, GitHub repo creation, push, CI green, tag/release.
- **Exit:** acceptance criteria met; public repo; release published.

Dependency order: 0 → 1 → 2 → 3 → 4 → 5 → 6 → 7. Audit/mutator (4) depends on relay/journal (2) and can be developed in parallel with some rule actions, but `mutate` action waits for it.

### 18.5 PR-sized work breakdown

Each item below is intended to be one reviewable commit/PR with tests. This is the execution checklist once the plan is approved.

**PR 1 — scaffold**
- `package.json`, `tsconfig.json`, `eslint.config.js`, `.prettierrc`, `.gitignore`, `vitest.config.ts`, `LICENSE`, `README` stub.
- CI workflow with lint/typecheck/test/build.
- `src/core/errors.ts`, `logger.ts`, `typed-emitter.ts`, `time.ts`.
- Smoke test for exports.

**PR 2 — config + CLI skeleton**
- Zod config schema, defaults, loader (file/env/CLI), unit tests.
- `src/cli.ts`, `start`/`versions`/`init` command skeletons.
- `doctor` basic checks.
- Example configs.

**PR 3 — version registry**
- `protocol/versions.ts`: supported versions, protocol numbers, default resolution.
- `protocol/packet-schema.ts`: introspection helpers.
- `versions` command output.
- Tests against minecraft-data.

**PR 4 — transparent relay**
- `transport/shaper.ts` with deterministic PRNG and token bucket.
- `transport/transparent-proxy.ts`, byte session, metrics, cleanup.
- Integration test with echo server; latency/bandwidth tests.

**PR 5 — protocol relay core**
- `proxy/downstream.ts`, `upstream.ts`, `session.ts`, `session-manager.ts`.
- Play login forwarding, c2s buffer, keepalive policy.
- Fixture server/client helpers; normal relay integration test.
- No rules/journal yet (feature flag stub).

**PR 6 — journal**
- codec, writer, reader, redaction, rotation, inspect.
- Session hooks for `in`/`forward`/markers/footer.
- Golden journal test; inspect command.
- `journal inspect` CLI.

**PR 7 — scheduler + packet pipeline**
- Ordered/concurrent schedulers, queue limits, cancellation.
- Metrics counters; pipeline wiring.
- Tests for ordering/backpressure/shutdown.

**PR 8 — rule schema + matcher**
- Rule Zod schema, compile, field-path predicates, glob/version matching.
- `rules validate` + tests (no actions yet).

**PR 9 — rule actions batch 1**
- delay, drop, duplicate (raw), replace.
- Action registry; traces; tests.

**PR 10 — rule actions batch 2 + hot reload**
- reorder, inject, disconnect, log.
- watcher, atomic swap, reload markers, `rules test`.
- Example rules; delay + duplicate integration acceptance test.

**PR 11 — window audit core**
- version adapter from schemas; window store; server packet handlers.
- pending clicks, timeouts, confirmation/rejection, resync classification.
- Audit tests per version; audit journal records.

**PR 12 — ghost detection + audit API/report**
- predicted snapshot, ghosts, report, events, docs.
- Session integration, `--audit` replay report skeleton.

**PR 13 — window mutator**
- click builder, modes, action sequence, state ID adapter.
- drag state machine; validation.
- `mutate` rule action + `duplicate.mode: mutate`.
- Per-version golden packet tests.

**PR 14 — replay**
- c2s/s2c replay, timing, filters, dry-run, report.
- record → replay integration; CLI.
- audit reconstruction and `--remutate-clicks`.

**PR 15 — library + plugins + metrics HTTP**
- Public exports, `createProxy`, typed events, session facade.
- Plugin loader/API, custom matcher/action registry.
- Prometheus/JSON metrics, healthz.
- Examples; tests.

**PR 16 — Paper E2E + docs + release**
- `scripts/paper-test.mjs`, docker-compose, docs/*, README, acceptance checklist.
- Run Paper + mineflayer and document vanilla manual check.
- `npm pack --dry-run`, repo creation, push, tag, release.

Definition of a "good" PR:
- Tests for new behavior (happy path + one failure path).
- Types exported if public.
- Docs/example updated if user-facing.
- No new `any`; no silent catches; errors have codes.
- CI green.

---

## 19. Acceptance matrix

| Brief requirement | Implementation | Verification |
|---|---|---|
| Transparent TCP mode | `src/transport/transparent-proxy.ts`, shaper | Echo-server integration, timing tests |
| Protocol-aware mode | `src/proxy/protocol-proxy.ts`, session pipeline | Fixture client/server relay test |
| Config + CLI | Zod config, commander CLI | Unit config tests, CLI smoke |
| Listen/upstream endpoints | config/CLI | Integration |
| Version selection | fixed version + handshake validation | Version mismatch test |
| Offline/online docs | `docs/auth-and-limits.md` | Review + README |
| Record journal | `JournalWriter` (in + forward + audit) | Journal schema/golden tests |
| Replay journal | `src/replay/*` | Record → replay integration |
| Rule match direction/name/fields | matcher | Unit + integration |
| Delay | scheduler | Timing test |
| Drop | action | Server absence test |
| Duplicate | action | Server sees 2 clicks |
| Reorder | action | Order assertion |
| Replace | action | Payload diff test |
| Inject | action | Server/client receives synthetic packet |
| Disconnect | action | Session closes with reason |
| Hot reload rules | watcher | Reload test + journal marker |
| Per-session metrics | metrics/journal/logs | Metrics endpoint + footer |
| Structured logs | pino | Log shape test |
| Library API | `src/index.ts` | Example test |
| Plugin hooks | plugin API | Example plugin test |
| Auth limitations | docs | Review |
| Local offline Paper primary | paper script/docs | Manual + CI optional |
| Window audit | `src/audit/*` | Scripted packet tests |
| Mutator | `src/mutator/*` | Per-version packet tests |
| Journal schema/redaction/rotation | `src/journal/*` | Unit tests |
| Non-goals respected | docs/design | Review |

Acceptance evidence to capture:
- `docs/acceptance.md` with commands and observed output.
- A sample journal + `journal inspect --summary` output.
- Replay transcript.
- Rule test showing delay + duplicate-click while a control packet is unchanged.
- Paper smoke log (`Done` + bot login).
- CI run URL after publish.

---

## 20. Risks and open questions

### 20.1 Technical risks

| Risk | Mitigation |
|---|---|
| Play `login` never sent by `mc.createServer` (verified) | Forward upstream play `login` at `playerJoin`; buffer c2s; integration test catches loading-screen bug |
| Configuration re-entry (`start_configuration`, 1.20.2+) | Explicit state/queue handler in 8.4.1; mock-upstream test |
| Double-kick on upstream disconnect | Forward rich kick then `down._end(reason)`; never `end(Error)` |
| Keep-alive auto-behavior conflicts / 64-bit IDs | Independent mode; filter `keep_alive`; never coerce forwarded IDs |
| Version schema differences (window/state IDs, drag) | Adapter from minecraft-data + per-version fixtures; limit supported matrix |
| Duplicate raw clicks desync/kick | Expected; document; provide `duplicate.mode: mutate` alternative; Paper experiment in progress |
| Ordered scheduler causing head-of-line blocking | Document; `concurrent` mode; max delay cap |
| Journal size/perf | In+forward records, rotation, gzip; benchmark 10k packets |
| Redaction missing sensitive data | Default redact chat/profile/signatures; document limitations; user review |
| Windows signal/path/port issues | Cross-platform Node scripts; tests on Windows locally; CI Ubuntu + Windows smoke |
| **Low disk space on C:** (observed <1 GB) | Project lives on E: (~114 GB free); Paper/test cache supports `--work-dir`; scripts check free space and avoid `os.tmpdir()` assumptions |
| Paper download/CI flakiness | Pin 1.21.11 build 132, cache jar + SHA, one optional workflow |
| Latest Paper (26.3) has no protocol data | Do not claim support; track minecraft-data; use 1.21.11 or 26.1 experimental |
| Online auth untestable without account | Unit/mocked auth; docs; user-supplied token E2E optional |
| Chat signing / secure profiles online | Document non-transparency; offline Paper `enforce-secure-profile=false` |
| Plugin arbitrary code | Trusted-only warning; no sandbox claim |
| Scope creep | v0.1 excludes UI, cross-version migration, multi-version routing, browser capture |

### 20.2 Open questions for the user

1. **Repo visibility:** public (recommended for the brief/portfolio) or private?
2. **npm publish:** GitHub-only v0.1 (recommended), or also publish `@torzodmc/protocol-proxy`? Requires npm login/scope.
3. **Version focus:** default is 1.21.11 (verified Paper target). Do you need 1.8.9/1.12.2 parity immediately, or is a latest-version-first v0.1 acceptable? (Adapter framework supports both, but testing multiplies.)
4. **Duplicate-click semantics:** resolved by the Paper experiment — `raw` is the default fault-injection mode; `mutate` is opt-in and rebuilds full predictions with `resyncAfter: true`. Modern 1.21.11 has no action IDs.
5. **Paper target:** resolved — 1.21.11 build 132 on Java 21. (26.1 experimental if you install Java 25; 26.3 blocked.)
6. **Audit/mutator scope:** are these first-class required for v0.1 (as planned) or a follow-up? The brief's decision list implies first-class.
7. **Vanilla client:** will you run the final GUI acceptance manually? I can provide the checklist and Paper script.
8. **Branding:** package/repo description, author name/URL, README tone. Default: `torzodmc`.

### 20.3 Decisions I will make unless told otherwise

- TypeScript ESM, Node >=22, single package.
- GitHub public repo `torzodmc/protocol-proxy`, MIT.
- npm package name `@torzodmc/protocol-proxy` reserved for later; no npm publish in v0.1.
- Default protocol version = **1.21.11** (verified Paper + protocol stack target).
- Mode default = `protocol`, offline upstream, offline downstream, localhost only.
- Rule action defaults and limits as specified above.
- No cross-version replay in v0.1.
- No transparent payload capture/replay in v0.1.

---

## 21. Research findings

### 21.1 Verified — `minecraft-protocol` internals (source + spikes)

- `createServer()` never sends play `login`; connect upstream at `playerJoin`, forward upstream play `login` unchanged.
- 1.20.2+ has a configuration phase; `login` fires before PLAY. Re-entry via `start_configuration` needs the explicit state/queue logic in 8.4.1.
- Keep-alive: both sides default to enabled; server sends every 4s, kicks at 30s, and does not validate IDs; client echoes IDs. Use independent mode and filter keep_alive. `keepAliveId` is i64 from 1.12.2+ and must not be coerced to Number.
- `client.end()` auto-sends `kick_disconnect` in play; use `down._end(reason)` after forwarding a rich kick.
- Per-link login/encryption/compression packets must be filtered by name+state; `login_plugin_request` is auto-declined.
- Auth: server defaults to online mode; `auth: 'offline'` ignores tokens; token auth needs a custom auth function; downstream auth yields no reusable token.
- Versions: explicit pin recommended; `version: false` supports protocol detection with canonical mapping; library default is 26.1, so always pass our version.
- Full source report: `C:\Users\johnp\AppData\Local\Temp\opencode\research-mcproto\REPORT.md`.

### 21.2 Verified — Paper environment and test topology

- Paper 1.21.11 build 132 (protocol 774) runs on installed Java 21 and works with minecraft-protocol/minecraft-data.
- Latest Paper 26.3 needs Java 25 and is unsupported by minecraft-data; 26.1.2 is bot-testable with Java 25.
- Paper API v3 (`fill.papermc.io/v3`), descriptive User-Agent, SHA-256 verification, explicit EULA acceptance.
- Smoke tests passed: direct bot→Paper, raw TCP proxy→Paper (40 play packets), and in-process mock upstream.
- Paper startup: ~101s cold, ~24–30s warm; stop via stdin `stop\n`, not process kill.
- Disk space: C: was nearly full; project on E:, test caches support custom workdir.
- npm name `protocol-proxy` is taken; use `@torzodmc/protocol-proxy`.

### 21.3 Verified — duplicate clicks on real Paper 1.21.11

Full artifacts: `C:\Users\johnp\AppData\Local\Temp\opencode\window-click-duplicate-research\` (7 scenarios, 22 assertions, 0 failures).

- 1.21.11 `window_click`: `windowId`, `stateId`, `slot`, `mouseButton`, `mode`, `changedSlots[]`, `cursorItem`; no action ID and no transaction packets.
- `stateId` is a 15-bit server revision; stale clicks execute, then resync. No idempotency.
- Raw duplicate pickup placed the item back; duplicate drop removed another item.
- Rebuilding only `stateId` is insufficient; full predictions are required.
- Legitimate double-click-to-collect is mode 0 then mode 6 on the same slot, potentially with the same `stateId`.
- `mutate` needs full prediction rebuild plus optional resync; it is not desync-free.
- Modern resync probe verified: `stateId=-1, slot=-999, mode=5, button=2, changedSlots=[]` (not during a drag).

### 21.4 Verified — auto-version configuration behavior

Full artifacts: `C:\Users\johnp\AppData\Local\Temp\opencode\research-mcproto\AUTO_VERSION_REPORT.md`.

- `createServer({version:false})` shares one default-26.1 registry codec across clients.
- 1.20.2–1.20.4 clients get an empty/NBT-End codec; segmented clients get default registries.
- Explicit version is the supported v0.1 path; auto is restricted/experimental with registry-family overrides.

### 21.5 In progress

- Full window packet schema evolution across versions, drag phase encoding, and remaining audit adapter details.

### 21.6 Explicitly not verified yet

- Real vanilla GUI client through the protocol-aware proxy (including downstream UI after proxy-created clicks).
- Online-mode upstream with a real Microsoft account and chat signing.
- High-throughput chunk/backpressure behavior of decoded forwarding vs. a raw `writeRaw` fast path.

---

## 22. Definition of done

- All acceptance criteria verified (Paper + vanilla manual check documented).
- CI green on Node 22, 24, and 26; Paper workflow green (or documented manual run).
- No known P0/P1 bugs; journal/replay/audit/mutator covered by tests.
- README/docs complete, including auth/encryption/non-goal warnings.
- Public GitHub repo pushed, tagged `v0.1.0`, release notes published.
- `PLAN.md` updated to reflect final implementation and retained in `docs/` history.
