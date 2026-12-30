# dsh-go-agy-quota

[中文说明](README.md)

Native **Google Antigravity (`agy`)** 5-hour & weekly quota status strip and reset countdown sheet for **DSH Go**.

## Features

- **Inline Mini Progress Bar above Composer (`composer.strip`)**:
  - Glanceable 5-segment gauge and percentage right above the chat input box, e.g. `⚡ 5h▰▰▰▰▱76% W▰▰▰▱▱66%`.
  - Automatic health color tone (`>=50%` green, `20–49%` amber, `<20%` red warning).
  - Configured with `backends: ["*"]` so it stays visible across both Antigravity and DSH sessions.
- **Native Detail Bottom Sheet (`panels`)**:
  - Tap the strip to view `0.1%`-precision progress bars for **Gemini Models** and **Claude & GPT Models**.
  - Displays both exact local reset clock times and human-readable reset countdowns.
  - Includes **Refresh Now** and **Copy Summary** actions.
- **Battery-Friendly Refresh & Weak-Network Wakeup Yield (Zero Idle Polling)**:
  - No background polling timers while idle; refreshes automatically after each turn (`turn.completed`), with a 60s passive staleness window and instant local snapshot caching.
  - **2.8s Session-Wakeup Yield**: When mounting `composer.strip` or handling `session.opened` / `app.foreground`, renders cached quota synchronously and defers `agy usage` subprocess spawning by `2.8s` (debounced), preventing TLS/bandwidth contention against `agy acp`'s ~1.5s dynamic model catalog handshake during dormant ACP session resume on mobile 5G/proxy networks.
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
