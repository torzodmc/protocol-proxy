# Testing

Three layers:

1. **Unit tests** — config, rules, scheduler, journal codec/redaction, audit, mutator, shaper.
2. **In-process integration** — a `minecraft-protocol` fixture upstream/client, no Java required.
3. **Paper E2E** — real Paper 1.21.11 on Java 21.

```sh
npm test                 # layers 1 + 2
npm run paper:test       # layer 3, downloads Paper if needed
```

The Paper script accepts EULA only when `--accept-eula` is explicit, binds the server to localhost, verifies the jar SHA-256, waits for `Done`, runs `test/e2e`, and stops Paper via stdin `stop`.

Useful options:

```sh
node scripts/paper-test.mjs --accept-eula --version 1.21.11 --build 132 --port 25565 --work-dir .paper-test
```

The real acceptance test proves:

- bot login through the protocol-aware proxy to Paper
- other traffic forwarded unchanged
- delay rule applied
- duplicate-click rule applied (two forwarded clicks)
- journal recorded and replayed to Paper

A real vanilla GUI client is still a separate manual gate; see `docs/acceptance.md`.
