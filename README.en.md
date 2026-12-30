# dsh-go-agy-quota

[中文说明](README.md)

Native **Google Antigravity (`agy`)** 5-hour & weekly quota mini-bar strip, reset countdown sheet, and beginner-friendly slash command palette for **DSH Go**.

## Features

- **Inline Mini Progress Bar above Composer (`composer.strip`)**:
  - Glanceable 5-segment gauge and percentage right above the chat input box, e.g. `⚡ 5h▰▰▰▰▱76% W▰▰▰▱▱66%`.
  - Automatic health color tone (`>=50%` green, `20–49%` amber, `<20%` red warning).
  - Configured with `backends: ["*"]` so it stays visible across both Antigravity and DSH sessions.
- **1-Tap "Compact" Capsule (`composer.actions`) & `+` Menu Tile (`composer.tools`)**:
  - Instant static capsule above the input box to insert `/compact` in 0 ms, plus an `AGY Cmds` tile inside the `+` tool drawer.
- **Dual-Tab Native Bottom Sheet (`Quota` | `Commands`)**:
  - **Quota Tab**: `0.1%`-precision progress bars for **Gemini Models** and **Claude & GPT Models**, exact local reset timestamps, live countdowns, **Refresh Now**, and **Copy Summary**.
  - **Commands Tab**: 9 essential Antigravity slash commands (`/compact`, `/plan`, `/boost`, `/goal`, `/grill-me`, `/learn`, `/teamwork`, `/browser`, `/schedule`) with concise plain-language explanations; tapping inserts directly into the composer (with a trailing space for prefix commands) and copies to clipboard.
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
