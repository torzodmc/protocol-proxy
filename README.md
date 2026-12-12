# protocol-proxy

A standalone Minecraft Java proxy for recording, replaying, delaying, and rewriting packets between a vanilla client or bot and a server.

> **Status:** under active development. See `PLAN.md` for the implementation plan and research notes.

## Modes

| Mode | Capability |
| --- | --- |
| Transparent TCP relay | Latency, jitter, and bandwidth shaping of raw traffic. Cannot inspect encrypted packets. |
| Protocol-aware proxy | Terminates both connections, decodes packets, records/replays journals, and applies rules. Requires an offline/local backend or the proxy's own account/token. |

The primary test target is a local offline Paper 1.21.11 server on Java 21.

## Important limitations

- Transparent mode cannot inspect or modify encrypted Minecraft traffic.
- Protocol-aware mode re-originates the upstream connection. It does not preserve the downstream player's identity.
- Online-mode upstreams require the proxy's own Minecraft account. No authentication bypass, identity spoofing, stealth, or anti-cheat evasion is provided.
- Use locally or with permission. This is a debugging and protocol-research tool.

## Development

```sh
npm ci
npm run typecheck
npm test
npm run build
```

Not affiliated with Mojang Studios or Microsoft. MIT licensed.
