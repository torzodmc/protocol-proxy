# Acceptance evidence and manual vanilla checklist

## Automated evidence

Verified on 2026-12-13:

- `npm run lint`, `npm run typecheck`, `npm test`, and `npm run build` pass.
- `npm run paper:test` passes against real Paper 1.21.11 build 132 on Java 21.
- The Paper test recorded a journal, observed one forwarded brand/custom-payload packet and two forwarded `window_click` packets, verified delay timing, and replayed the c2s stream to Paper with zero failed packets.

## Manual vanilla checklist

Use a clean vanilla 1.21.11 profile, not OptiFine/Fabric.

1. Baseline direct connection to `127.0.0.1:25565`: spawn, movement, chunks.
2. Through proxy at `127.0.0.1:25566`: correct MOTD/version/player count.
3. Login/spawn with no invalid-packet or timeout errors.
4. Walk, sprint, jump, sneak, and fly in creative.
5. Break/place blocks, use an item, attack an entity, open a chest/furnace.
6. Inventory: pick up, move, split, drag, shift-click, and **double-click-to-collect**.
7. Chat and `/help` without a secure-profile kick.
8. Death/respawn; dimension change if enabled.
9. Delay rule at 200 ms: interactions lag but keepalive stays healthy and login is unaffected.
10. Duplicate-click rule: proxy counters/journal show the duplicate; other packets unchanged; legitimate double-click-to-collect still works.
11. Record 60 seconds and replay into a fresh world; compare position, inventory, and blocks.
12. Kill proxy/Paper mid-session and reconnect; errors are clean and no orphan process remains.
13. Idle/move for 10+ minutes; keepalive and memory remain stable.

The bot test proves packet-level behavior, not rendering/UI behavior. A vanilla GUI pass is still required before claiming full vanilla compatibility.
