# Rules

Rules match play packets by direction, packet name/glob, version, raw fields, normalized click fields, and audit state.

```yaml
schemaVersion: 1
rules:
  - id: delay-brand
    match:
      direction: c2s
      packet: custom_payload
      where:
        channel: minecraft:brand
    actions:
      - type: delay
        ms: 100

  - id: duplicate-left-click
    match:
      direction: c2s
      packet: window_click
      click:
        mode: 0
        button: 0
        slot: { gte: 9, lt: 45 }
    actions:
      - type: duplicate
        count: 1
        mode: raw
        gapMs: 5
```

## Matching

- `direction`: `c2s`, `s2c`, or `both`.
- `packet`: exact name, glob (`window_*`), or list.
- `version`: semver range.
- `where`: raw packet field predicates.
- `click`: normalized `window_click` predicates. `button` maps to `button` or `mouseButton` by version; `actionId` is legacy-only; `stateId` is modern-only.
- `audit`: `pendingClicks`, `ghostItems`, `currentWindow`, and other audit snapshot fields.
- `all`, `any`, `none`: nested predicate groups.

Predicates include `eq`, `ne`, `in`, `notIn`, `exists`, `regex`, `contains`, `startsWith`, `endsWith`, `gt`, `gte`, `lt`, `lte`, and `length`. Paths use dot/bracket syntax such as `changedSlots[0].location`.

## Actions

| Action | Behavior |
| --- | --- |
| `delay` | Schedules the packet later; ordered mode blocks the direction |
| `drop` | Drops the packet, with optional probability/every/count |
| `duplicate` | Adds copies. `raw` preserves every field; `mutate` re-simulates clicks |
| `reorder` | Buffers and releases a group in reverse/rotate/swap order |
| `replace` | Deep-patches payload fields |
| `inject` | Emits an extra packet before/after the current one |
| `disconnect` | Closes the session with a reason |
| `mutate` | Version-aware click payload mutation |
| `log` | Emits a structured log line |

### Raw vs. mutated duplicates

Raw duplicates preserve `stateId`/legacy action IDs, `changedSlots`, and `cursorItem` exactly. On modern Paper, a duplicate pickup can place the item back, and a duplicate drop can remove another item. Stale `stateId` does not mean rejection: the server executes and then corrects/resyncs.

`mode: mutate` re-simulates the click against the state produced by previous emissions and rebuilds the complete prediction. `resyncAfter` defaults to true for mutated clicks because the downstream client did not predict the proxy-created operation. It is still not desync-free.

Generated copies never recursively trigger duplicate rules. Ordinary examples should exclude `mode: 6` so vanilla double-click-to-collect still works.

## Validate and dry-run

```sh
node dist/cli.js rules validate examples/rules/delay-and-duplicate-click.yml
node dist/cli.js rules test examples/rules/delay-and-duplicate-click.yml --journal journals/<file>.mcjournal.jsonl
```
