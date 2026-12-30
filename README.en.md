# dsh-go-agy-quota

[中文说明](README.md)

Native **Google Antigravity (`agy`)** 5-hour & weekly quota mini-bar strip, reset countdown sheet, and beginner-friendly slash command palette for **DSH Go**.

## Features

- **Inline Mini Progress Bar + 5-Min Prompt Cache Warmth (`composer.strip`)**:
  - Glanceable 5-segment gauge and percentage right above the chat input box, e.g. `⚡ 5h▰▰▰▰▱76% W▰▰▰▱▱66%`.
  - **5-Min Cache Warmth Countdown**: Shows remaining implicit prompt cache TTL (`c5m … ⏳1m`) right after each completed turn and self-terminates its timer once cold (zero idle battery drain).
- **VPN / Geo-Block Guard & Diagnostics (`before-send` + `Refresh & Check`)**:
  - Quietly checks Google reachability on app foreground; warns on the strip and via an optional `before-send` confirmation dialog before a VPN-off send can freeze `agy acp` with `MODEL_PLACEHOLDER_M427`.
  - Detects failed turns and unsupported proxy regions (`not available in your location`, e.g. HK nodes) with clear recovery guidance.
- **Zero Extra Composer Clutter**:
  - No extra standalone capsule crowding the composer bar; access quick commands from the bottom pill inside the quota sheet, the built-in **Plugins** capsule, or **`+` → AGY Cmds**.
- **Flat Pure-v1 Native Bottom Sheet (Zero Nested Boxes, Zero Ellipsis Truncation)**:
  - **Quota View**: Bold 5h & weekly countdown metrics paired with crisp per-group progress bars and exact local reset times.
  - **Commands View**: 9 essential Antigravity slash commands (`/compact`, `/plan`, `/boost`, `/goal`, `/grill-me`, `/learn`, `/teamwork`, `/browser`, `/schedule`) with concise single-line descriptions guaranteed not to clip on narrow phone screens; tapping inserts into the composer and copies to clipboard.
- **Battery-Friendly Refresh & Weak-Network Wakeup Yield (Zero Idle Polling)**:
  - No background polling timers while idle; refreshes automatically after each turn (`turn.completed`), with a 60s passive staleness window and instant local snapshot caching.
  - **2.8s Session-Wakeup Yield**: Defers `agy usage` subprocess spawning by `2.8s` (debounced) on session wakeup so it never contends with `agy acp`'s ~1.5s dynamic model catalog handshake on mobile 5G/proxy networks.
- **Privacy & Security**:
  - Invokes local `agy usage --json` read-only on the host. Never reads, stores, or transmits credentials, tokens, or chat messages, and makes zero external network requests.

## Installation

```bash
# Via npm
dsh plugin --profile web add dsh-go-agy-quota

# Or directly via GitHub
dsh plugin --profile web add github:qqw410440-tech/dsh-go-agy-quota
```

On Android local engine, you can also download the `.tgz` release asset and import it via **Settings → Plugins → Installed → Import from local**.

## License

[MIT](LICENSE)
