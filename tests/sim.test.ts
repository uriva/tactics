import { describe, expect, it } from "vitest";
import { compileShipScript } from "../src/safescript/engine.ts";
import {
  COMPUTER_PRESETS,
  DEFAULT_PLAYER_SCRIPT,
} from "../src/safescript/presets.ts";
import { ARENA_RADIUS, BattleSimulation } from "../src/sim/engine.ts";

describe("SafeScript ship engine & spherical battle simulation", () => {
  it("statically compiles and verifies all starter and computer presets", () => {
    const player = compileShipScript(DEFAULT_PLAYER_SCRIPT);
    expect(player.ok).toBe(true);
    expect(player.compiled?.hosts).toEqual([]);

    for (const preset of COMPUTER_PRESETS) {
      const res = compileShipScript(preset.script);
      expect(res.ok, `${preset.name}: ${res.error}`).toBe(true);
      expect(res.compiled?.hosts).toEqual([]);
    }
  });

  it("rejects forbidden Turing-complete constructs and network ops", () => {
    const withLoop = compileShipScript(`
      step = (state) => {
        while (true) { }
        return { thrust: [0,0,0], fire: false }
      }
    `);
    expect(withLoop.ok).toBe(false);

    const withNetwork = compileShipScript(`
      step = (state) => {
        httpRequest("https://example.com")
        return { thrust: [0,0,0], fire: false }
      }
    `);
    expect(withNetwork.ok).toBe(false);
  });

  it("simulates ships flying inside the sphere, firing, and transmitting radio messages", async () => {
    const sim = new BattleSimulation(
      DEFAULT_PLAYER_SCRIPT,
      COMPUTER_PRESETS[0].script,
    );
    sim.start();

    // Run 30 AI ticks + physics steps
    for (let i = 0; i < 30; i++) {
      await sim.runAiTick();
      for (let f = 0; f < 4; f++) {
        sim.stepFrame(0.025, false);
      }
    }

    const snap = sim.getSnapshot();
    expect(snap.tick).toBeGreaterThanOrEqual(30);
    expect(snap.structures.length).toBeGreaterThanOrEqual(10);
    expect(snap.blueStats.total).toBe(8); // 5 combatants + 3 suicide drones
    expect(snap.redStats.total).toBe(8);
    expect(snap.blueStats.scriptErrors).toBe(0);
    expect(snap.redStats.scriptErrors).toBe(0);

    // Every living unit must stay within perimeter and outside structures it cannot fly over
    for (const unit of snap.ships) {
      if (!unit.alive) continue;
      const r = Math.hypot(unit.pos[0], unit.pos[1]);
      expect(r).toBeLessThanOrEqual(ARENA_RADIUS + 0.01);
      for (const st of snap.structures) {
        if (unit.role === "drone" && st.height < unit.altitude) continue;
        const dx = Math.max(Math.abs(unit.pos[0] - st.pos[0]) - st.w / 2, 0);
        const dy = Math.max(Math.abs(unit.pos[1] - st.pos[1]) - st.h / 2, 0);
        expect(Math.hypot(dx, dy)).toBeGreaterThanOrEqual(unit.radius - 0.5);
      }
    }

    // Ships should have engaged with weapons or radio transmissions (run longer if needed to cross R=1200)
    for (let i = 0; i < 40; i++) {
      await sim.runAiTick();
      for (let f = 0; f < 4; f++) {
        sim.stepFrame(0.025, false);
      }
    }
    const later = sim.getSnapshot();
    const totalActivity =
      later.blueStats.shotsFired +
      later.redStats.shotsFired +
      later.blueStats.transmissionsSent +
      later.redStats.transmissionsSent;
    expect(totalActivity).toBeGreaterThan(0);
  });
});
