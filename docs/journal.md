# Journal format

Journals are JSON Lines (`.mcjournal.jsonl`) with an optional `.gz` variant. The first record is a header and the last is a footer.

Record types:

- `header`: schema version, session, version, endpoints, capture/redaction options
- `packet`: packet received from the network before rules
- `forward`: packet actually emitted after rules
- `action`: rule action details (reserved)
- `marker`: lifecycle event
- `audit`: window audit event
- `metrics`: periodic metrics (reserved)
- `footer`: close reason and final counts/metrics

`forward.from` references the source packet when the payload is unchanged. `copyIndex` identifies duplicates and `origin` identifies network/rule/mutator/replay emissions.

## Value codec

Buffers, bigints, dates, and undefined values use tagged JSON objects:

```json
{ "$buffer": "<base64>" }
{ "$bigint": "12345678901234567890" }
{ "$date": "2026-01-01T00:00:00.000Z" }
{ "$undefined": true }
{ "$redacted": true, "bytes": 42 }
```

Unknown `$` tags are rejected when decoding.

## Redaction

Chat text, profile signatures/textures, and token-like fields are redacted by default. Usernames/UUIDs are retained unless `journal.redactPlayers` is enabled. Redacted packets are marked and skipped during replay by default.

## Rotation

Rotation is controlled by `journal.rotate.bytes`, `minutes`, and `maxFiles`. Every part has its own header/footer. A partial final line after a crash is ignored with a warning.

## Inspect and replay

```sh
node dist/cli.js journal inspect <file> --summary
node dist/cli.js journal inspect <file> --timeline
node dist/cli.js replay <file> --to 127.0.0.1:25565 --direction c2s
node dist/cli.js replay <file> --listen 127.0.0.1:25567 --direction s2c
```
