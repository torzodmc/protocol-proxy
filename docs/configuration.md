# Configuration

Config is YAML or JSON. Precedence is **CLI flags > `PP_*` environment variables > config file > defaults**.

```yaml
schemaVersion: 1
proxy:
  mode: protocol                 # protocol | transparent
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
    upstream: offline            # offline | microsoft | token
    username: ProxyBot
  limits:
    maxSessions: 8
    packetQueue: 4096
    maxDelayMs: 60000
    maxDuplicates: 1
    allowUnsafeDuplicates: false
rules:
  files: [rules/*.yml]
  watch: true
journal:
  enabled: true
  dir: ./journals
  redact: true
audit:
  enabled: true
  pendingClickTimeoutMs: 5000    # legacy transaction timeout only
  ackWindowMs: 1000              # modern silence => unacknowledged, not rejected
metrics:
  enabled: false
  host: 127.0.0.1
  port: 9091
logging:
  level: info
  format: auto
```

## Environment variables

Nested values use double underscores:

```sh
PP_PROXY__LISTEN__PORT=25566
PP_PROXY__UPSTREAM__HOST=127.0.0.1
PP_PROXY__MINECRAFT__VERSION=1.21.11
PP_JOURNAL__ENABLED=true
PP_LOGGING__LEVEL=debug
```

## Hot reload

Rules are watched and recompiled with a 150 ms debounce. Invalid reloads keep the previous rules and log a warning. Config changes otherwise require a restart.

## Safety defaults

- Listen host is `127.0.0.1`.
- Downstream and upstream auth default to offline.
- Duplicate count defaults to 1; more requires `allowUnsafeDuplicates`.
- Journals and `.auth/` are gitignored. Redaction is on by default.
