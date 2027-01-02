# dsh-go-agy-quota

[中文说明](README.md)

Native **Google Antigravity (`agy`)** 5-hour & weekly quota mini-bar strip, 5h-on-weekly projection meter, slash command palette, and on-demand skill switcher (with built-in **Ponytail**) for **DSH Go**.

## Features

- **Inline Mini Progress Bar + 5-Min Prompt Cache Warmth (`composer.strip`)**:
  - Glanceable 5-segment gauge and percentage right above the chat input box, e.g. `⚡ 5h▰▰▰▰▱76% W▰▰▰▱▱66%`.
  - **5-Min Cache Warmth Countdown**: Shows remaining implicit prompt cache TTL (`c5m … ⏳1m`) right after each completed turn and self-terminates its timer once cold (zero idle battery drain).
- **VPN / Geo-Block Guard & Diagnostics (`before-send` + `Refresh & Check`)**:
  - Quietly checks Google reachability on app foreground; warns on the strip and via an optional `before-send` confirmation dialog before a VPN-off send can freeze `agy acp` with `MODEL_PLACEHOLDER_M427`.
  - Detects failed turns and unsupported proxy regions (`not available in your location`, e.g. HK nodes) with clear recovery guidance.
- **Zero Extra Composer Clutter + On-Demand Skill Switcher (with `Ponytail`)**:
  - No extra standalone capsule crowding the composer bar; access **Cmds & Skills** from the bottom pill inside the quota sheet, the built-in **Plugins** capsule, or **`+` → AGY Cmds**.
  - **Visual Skill Switcher**: Discovers and toggles local Antigravity plugins (`~/.gemini/config/plugins/*` via official `config.json`) and standalone skills (`~/.gemini/config/skills/*` & `.agents/skills/*` via `SKILL.md` ↔ `SKILL.disabled.md`).
  - **Clean On-Demand `Ponytail` (`DietrichGebert/ponytail` v5.4, MIT)**: Pre-bundled without global `AGENTS.md` or telemetry hooks so normal vibe-coding stays untouched until you invoke `/ponytail` (`lite` | `full` | `ultra`).
- **Flat Pure-v1 Sheet + 5h-on-Weekly Dual-Segment Projection Bar**:
  - **Quota View**: Bold 5h & weekly countdown metrics paired with a zero-dependency Retina **dual-segment capsule bar** per model group — marking right on the **Weekly bar** (with diagonal stripes and `now% → after%`) how much Weekly quota finishing the remaining 5h window will consume, warning in rose-red stripes when Weekly will hit `0%` before 5h finishes, and auto-calibrating your account's exact 5h-to-weekly ratio locally across turns.
  - **Cmds & Skills View**: Toggle local skills at the top, or tap 10 essential Antigravity slash commands (`/compact`, `/ponytail`, `/plan`, `/boost`, `/goal`, `/grill-me`, `/learn`, `/teamwork`, `/browser`, `/schedule`) with concise single-line descriptions guaranteed not to clip on narrow phone screens.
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
