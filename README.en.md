# dsh-go-agy-quota (AGY Helper)

[中文说明](README.md)

Checking remaining quota, remembering slash commands, and toggling local skills for Google Antigravity (`agy`) on mobile **DSH Go** felt tedious, so I built this small status strip and sheet right above the chat input box.

<p align="center">
  <img src="docs/strip.jpg" width="540" alt="Quota strip above composer" />
</p>
<p align="center">
  <img src="docs/quota-sheet.jpg" width="48%" alt="Quota details sheet" />
  &nbsp;
  <img src="docs/skills-sheet.jpg" width="48%" alt="Commands and skills sheet" />
</p>

## What It Does

- **Composer Quota Strip**: Shows 5-hour and 7-day weekly gauges above the input box, plus a 5-minute Prompt Cache countdown (`c5m … ⏳1m`) after each turn (timer stops automatically once cold; no idle polling).
- **5h-on-Weekly Burn Projection**: Marks directly on the weekly bar (with diagonal stripes and `now% → after%`) how much weekly quota finishing the remaining 5h window will take. Switches to rose-red stripes if weekly quota would run out first, and calibrates the ratio locally from actual usage deltas.
- **Connectivity & Region Check**: Probes Google reachability on app foreground and flags offline VPNs or unsupported regions (such as HK `not available in your location` errors) before a broken wakeup freezes `agy acp` with `MODEL_PLACEHOLDER_M427`.
- **Slash Commands & Skill Switcher**:
  - One-tap insert & copy for 10 common commands (`/compact`, `/ponytail`, `/plan`, `/boost`, etc.);
  - Visual on/off switches for local Antigravity plugins and standalone skills (`~/.gemini/config/plugins/*`, `skills/*`, `.agents/skills/*`), including a bundled on-demand edition of [Ponytail](https://github.com/DietrichGebert/ponytail) (v5.4, MIT).
- **Wakeup Yield**: Renders cached data immediately and delays `agy usage --json` by `2.8s` on session wakeup to avoid contending with `agy acp` startup handshakes on mobile networks.
- **Local & Read-Only**: Calls local `agy usage --json` for quota numbers and reset timestamps only; never touches credentials or chat transcripts.

## Installation

**1. Android Local Import**  
Download the latest `.tgz` from [Releases](https://github.com/qqw410440-tech/dsh-go-agy-quota/releases), then import it in DSH Go via **Settings → Plugins → Installed → Import from local**.

**2. CLI**
```bash
# Install from GitHub
dsh plugin --profile web add github:qqw410440-tech/dsh-go-agy-quota

# Remove
dsh plugin --profile web remove dsh-go-agy-quota
```

## Requirements

- Official Antigravity CLI installed and signed in (`agy usage --json` works in terminal)
- DSH `>=0.2.1-rc.2 <0.3.0-0 || >=0.3.0-alpha.1 <0.4.0-0`, Node.js `>=20`

---

> Note: Built on Android with DSH Go + Antigravity; documentation drafted by the author and polished with AI assistance. License: [MIT](LICENSE).
