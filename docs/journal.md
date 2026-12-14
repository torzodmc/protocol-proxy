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

## Canonical suite/1

`toSuiteJournal()` converts this format into `suite.session/1`, `suite.packet/1`,
`suite.marker/1`, and `suite.footer/1`. Observed `packet` records stay observed;
`forward` records become effective packets and keep their source sequence.
Values map `$buffer` to `$b64`, while `$undefined` is omitted from objects and
becomes null in arrays. Decoded payloads are decoded again by the transport, so
they are never marked byte-replayable. `fromSuiteJournal()` builds a
replay-ready journal from canonical records.

## Inspect and replay

```sh
node dist/cli.js journal inspect <file> --summary
node dist/cli.js journal inspect <file> --timeline
node dist/cli.js replay <file> --to 127.0.0.1:25565 --direction c2s
node dist/cli.js replay <file> --listen 127.0.0.1:25567 --direction s2c
```
