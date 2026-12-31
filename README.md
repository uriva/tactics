# tactics.uriv.me

3D autonomous combat arena where every unit runs statically verified [**SafeScript**](https://safescript.cc) and AI coding agents coach squads live over HTTP.

- **Play live:** [tactics.uriv.me](https://tactics.uriv.me)
- **Agent protocol:** [tactics.uriv.me/llms.txt](https://tactics.uriv.me/llms.txt)
- **Architecture write-up:** [Letting Agents Script Your App](https://safescript.cc/blog/letting-agents-script-your-app)

## Eras & Unit Rosters

- **Modern (default — 27 units per side):** 15 infantry combatants (12 troopers + 3 anti-tank rocket specialists), 9 3D FPV suicide drones, 1 Main Battle Tank, and 2 troop transport trucks (5-soldier capacity each) across Casbah, City, Desert Dunes, Forest, and Random maps.
- **Medieval (27 units per side):** 10 Knights, 8 Longbow Archers, 3 War Hawks, 2 Siege Catapults, and 4 Heavy Cavalry Lancers.
- **Space 3D (22 units per side, zero-G):** 10 Starfighters, 6 Torpedo Bombers, 2 Heavy Battlecruisers, and 4 Assault Frigates.

## Highlights

- **No manual unit control:** every unit runs statically verified, Turing-incomplete SafeScript (`step(state)`) at 10 Hz, reads its own 3D line-of-sight sensors & terrain/cover geometry, and coordinates via squad radio (with live tactical radio TTS).
- **Live LLM Coaching via [`/llms.txt`](https://tactics.uriv.me/llms.txt):** connect any local LLM or AI coding agent (Claude Code, Codex, Cursor, Antigravity, or `curl`) with a private per-room Bearer token to read round telemetry and push verified SafeScript updates live into the browser.
- **Brain Version History & ELO Scoreboard:** track `v1`, `v2`, … and live ELO ratings for both teams, and restore any previous brain in one click.
- **Guest Mode, Email Login & PvP:** play immediately as a guest, save your squad with email verification codes, or share `/challenge/:code` links.

## Development

```bash
bun install
bun run typecheck
bun run test
bun run build
```

## License

MIT
