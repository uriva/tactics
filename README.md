# tactics.uriv.me

Autonomous tilted-3D modern combat (Blue vs Red — 5 combatants + 3 FPV suicide drones per side) powered by [**SafeScript**](https://safescript.cc).

- **No manual unit control:** every combatant and suicide drone runs statically verified, Turing-incomplete SafeScript (`step(state)`), reads its own sensors & cover line-of-sight, and coordinates via squad radio (with live tactical radio TTS).
- **Local LLM Coaching via `/llms.txt`:** connect any local LLM or agent harness (Claude Code, Antigravity, Codex, Cursor, or `curl`) with a private per-room Bearer token to read round telemetry and push verified SafeScript updates live into the browser.
- **Brain Version History & ELO Scoreboard:** track `v1`, `v2`, … and live ELO ratings for both teams, and restore any previous brain in one click.
- **Guest Mode + Email Save & PvP:** play immediately as a guest, save your squad with an email, or share `/challenge/:code` links.

## Development

```bash
bun install
bun run typecheck
bun run test
bun run build
```

## License

MIT
