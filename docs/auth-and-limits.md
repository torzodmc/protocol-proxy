# Authentication, encryption, and limitations

## Transparent mode

Minecraft encrypts the connection after login when the server is in online mode. A transparent TCP relay can add latency, jitter, and bandwidth limits, but it cannot decode, modify, duplicate, or record meaningful packets.

Use transparent mode for network/desync testing only.

## Protocol-aware mode

The proxy terminates both connections:

- The downstream client authenticates to the proxy (offline by default, optional online mode).
- The proxy authenticates to the upstream server independently.

`minecraft-protocol` servers default to online mode, so the proxy explicitly sets `'online-mode': false` for the offline default.

### What downstream online mode proves

If the proxy listener uses online mode, it verifies the client against Mojang and learns the verified UUID/name. It does **not** obtain a reusable access token. The client only sends the encrypted shared secret/verify token during the login exchange.

That identity cannot be relayed to an online-mode upstream.

### Online-mode upstreams

The proxy needs its own Minecraft account/token:

- `microsoft`: Prismarine auth device-code/MSAL flow, cached in `proxy.auth.profilesFolder`.
- `token`: a custom auth function using an access token from env/file.

`auth: 'offline'` ignores sessions/access tokens and derives an offline UUID. It is not a token-auth mode.

One account per concurrent session is required for distinct identities. Do not pool an account across players.

### Identity and UUIDs

The backend sees the proxy's account, not the original player. Offline UUIDs differ from premium UUIDs, so whitelists, permissions, skins, and chat behavior differ. Never use the proxy to impersonate another player.

### Chat signing

Chat signing is not transparent. On 1.19+, chat is signed with keys tied to the upstream account/session; re-encoding can invalidate signatures. Servers enforcing secure profiles may reject chat from offline downstream clients. The test Paper profile sets `enforce-secure-profile=false`.

### Forge, Velocity, transfer, and registries

- `login_plugin_request` is auto-declined by the client library, so Forge and Velocity modern forwarding are unsupported in v0.1.
- Server `transfer` packets would bypass the proxy and are rejected with a clear disconnect.
- Custom/datapack registries that differ from the proxy's configuration registry data are unsupported.
- Unrestricted `version: auto` is unsafe on 1.20.2+ because `createServer({version:false})` shares a default registry codec. Use an explicit version.

## Record/replay guarantee

Recording and replay are guaranteed for the local offline Paper topology. Protocol-aware recording of an online server is best-effort for the proxy's own account and may change chat/identity/plugin behavior.

## Responsible use

This is a debugging and protocol-research tool. Running it against third-party servers without permission can violate rules and get accounts banned. No auth bypass, token theft, session spoofing, stealth, or anti-cheat evasion is implemented or supported.
