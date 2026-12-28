import { describe, expect, it } from "vitest";
import { compileShipScript } from "../src/safescript/engine.ts";
import {
  COMPUTER_PRESETS,
  DEFAULT_PLAYER_SCRIPT,
  MEDIEVAL_FLAGSHIP_SCRIPT,
  SPACE_FLAGSHIP_SCRIPT,
} from "../src/safescript/presets.ts";
import {
  ARENA_RADIUS,
  BattleSimulation,
  COMBATANTS_PER_TEAM,
  DRONES_PER_TEAM,
  FLOOR_HEIGHT,
  GRENADES_PER_COMBATANT,
  MAG_SIZE,
  MAP_PRESETS,
  RESERVE_AMMO,
  SENSOR_RANGE,
  TANKS_PER_TEAM,
  TRUCKS_PER_TEAM,
  getBuildingWallSegments,
} from "../src/sim/engine.ts";
import { LLMS_TXT } from "../worker/llmsTxt.ts";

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
    expect(snap.blueStats.total).toBe(27); // 15 combatants + 9 drones + 1 tank + 2 trucks
    expect(snap.redStats.total).toBe(27);
    expect(snap.blueStats.tanksAlive).toBe(1);
    expect(snap.blueStats.trucksAlive).toBe(2);
    expect(snap.blueStats.scriptErrors).toBe(0);
    expect(snap.redStats.scriptErrors).toBe(0);

    // Every living unit must stay within perimeter and outside solid obstacles (combatants can enter buildings!)
    for (const unit of snap.ships) {
      if (!unit.alive) continue;
      const r = Math.hypot(unit.pos[0], unit.pos[1]);
      expect(r).toBeLessThanOrEqual(ARENA_RADIUS + 0.01);
      for (const st of snap.structures) {
        if (st.kind === "building") {
          if (unit.role === "tank" || unit.role === "truck") {
            const dx = Math.max(Math.abs(unit.pos[0] - st.pos[0]) - st.w / 2, 0);
            const dy = Math.max(Math.abs(unit.pos[1] - st.pos[1]) - st.h / 2, 0);
            expect(Math.hypot(dx, dy)).toBeGreaterThanOrEqual(unit.radius - 1);
          } else if (unit.role === "drone") {
            const enclosedTop =
              (st.baseAlt ?? 0) +
              ((st.floors ?? 1) >= 2
                ? ((st.floors ?? 2) - 1) * (st.floorHeight ?? FLOOR_HEIGHT) + 6
                : st.height + 6);
            if (unit.altitude > enclosedTop) continue;
            const dx = Math.max(Math.abs(unit.pos[0] - st.pos[0]) - st.w / 2, 0);
            const dy = Math.max(Math.abs(unit.pos[1] - st.pos[1]) - st.h / 2, 0);
            expect(Math.hypot(dx, dy)).toBeGreaterThanOrEqual(unit.radius - 0.5);
          } else {
            const wallSegs = getBuildingWallSegments(st, unit.floor, false);
            for (const seg of wallSegs) {
              const dx = Math.max(Math.abs(unit.pos[0] - seg.cx) - seg.w / 2, 0);
              const dy = Math.max(Math.abs(unit.pos[1] - seg.cy) - seg.h / 2, 0);
              expect(Math.hypot(dx, dy)).toBeGreaterThanOrEqual(unit.radius - 0.5);
            }
          }
        } else {
          if (unit.altitude >= (st.baseAlt ?? 0) + st.height) continue;
          const dx = Math.max(Math.abs(unit.pos[0] - st.pos[0]) - st.w / 2, 0);
          const dy = Math.max(Math.abs(unit.pos[1] - st.pos[1]) - st.h / 2, 0);
          expect(Math.hypot(dx, dy)).toBeGreaterThanOrEqual(unit.radius - 0.5);
        }
      }
    }

    // Ships should have engaged with weapons or radio transmissions (run longer to cross 2x map R=4920)
    for (let i = 0; i < 60; i++) {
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
  }, 15000);

  it("randomizes structure locations each round with valid spacing and spawn clearance", () => {
    const sim = new BattleSimulation(
      DEFAULT_PLAYER_SCRIPT,
      COMPUTER_PRESETS[0].script,
    );
    const round1Pos = sim.structures.map((s) => `${s.id}:${s.pos[0]},${s.pos[1]}`);
    expect(sim.structures.length).toBeGreaterThanOrEqual(10);

    sim.reset(2);
    const round2Pos = sim.structures.map((s) => `${s.id}:${s.pos[0]},${s.pos[1]}`);
    expect(round2Pos).not.toEqual(round1Pos);

    // Every structure must be inside arena and clear of all spawn positions
    for (const st of sim.structures) {
      expect(
        Math.hypot(Math.abs(st.pos[0]) + st.w / 2, Math.abs(st.pos[1]) + st.h / 2),
      ).toBeLessThanOrEqual(ARENA_RADIUS);
      for (const u of sim.ships) {
        const dx = Math.max(Math.abs(u.pos[0] - st.pos[0]) - st.w / 2, 0);
        const dy = Math.max(Math.abs(u.pos[1] - st.pos[1]) - st.h / 2, 0);
        expect(Math.hypot(dx, dy)).toBeGreaterThanOrEqual(50);
      }
    }
  });

  it("supports entering buildings, climbing floors, limited ammo reloading, and frag grenades", async () => {
    const script = `
      step = (state) => {
        me = state.self
        if me.role == "drone" { return { move: [0, 0] } }
        return {
          move: [0, 0],
          fire: { aim: [1, 0] },
          grenade: me.grenades > 0 && state.tick == 1 ? { target: [me.pos[0] + 220, me.pos[1]] } : null,
          floor: "up"
        }
      }
    `;
    const sim = new BattleSimulation(script, script);
    sim.start();

    const building = sim.structures.find((s) => s.kind === "building" && (s.stairs?.length ?? 0) > 0)!;
    expect(building).toBeDefined();
    const stair = building.stairs!.find((s) => s.fromFloor === 0)!;

    // Place Blue-1 on the ground-floor stairwell inside the building
    const unit = sim.ships.find((s) => s.id === "blue-c1")!;
    unit.pos = [stair.pos[0], stair.pos[1]];
    unit.buildingId = building.id;
    unit.cooldown = 0;

    expect(unit.ammo).toBe(MAG_SIZE);
    expect(unit.reserveAmmo).toBe(RESERVE_AMMO);
    expect(unit.grenades).toBe(GRENADES_PER_COMBATANT);

    // Tick 1: should climb to floor 1, fire 1 bullet, and throw 1 grenade
    await sim.runAiTick();
    expect(unit.floor).toBe(1);
    expect(unit.ammo).toBe(MAG_SIZE - 1);
    expect(unit.grenades).toBe(GRENADES_PER_COMBATANT - 1);
    expect(sim.grenades.length).toBeGreaterThanOrEqual(1);

    // Advance physics so combatant climbs smoothly to floor 1 altitude (baseAlt + FLOOR_HEIGHT) & grenade detonates
    for (let i = 0; i < 65; i++) {
      sim.stepFrame(0.025, false);
    }
    expect(unit.altitude).toBeCloseTo((building.baseAlt ?? 0) + FLOOR_HEIGHT, 1);
    expect(sim.grenades.length).toBe(0); // fuse expired & detonated

    // Drain remaining magazine and verify auto-reload refills magazine from reserve
    unit.ammo = 1;
    unit.cooldown = 0;
    unit.energy = 100;
    await sim.runAiTick();
    expect(unit.ammo).toBe(0);
    expect(unit.reloadTimer).toBeGreaterThan(0);

    for (let i = 0; i < 80; i++) {
      sim.stepFrame(0.025, false);
    }
    expect(unit.reloadTimer).toBe(0);
    expect(unit.ammo).toBe(MAG_SIZE);
    expect(unit.reserveAmmo).toBe(RESERVE_AMMO - MAG_SIZE);
  });

  it("lets combatants sprint for a limited time using stamina and recharge when resting", async () => {
    const sprintScript = `
      step = (state) => {
        me = state.self
        if me.role == "drone" { return { move: [0, 0] } }
        return { move: [1, 0], sprint: me.stamina > 0 }
      }
    `;
    const sim = new BattleSimulation(sprintScript, sprintScript);
    sim.structures = [];
    sim.start();
    const unit = sim.ships.find((s) => s.id === "blue-c1")!;
    expect(unit.stamina).toBe(100);

    await sim.runAiTick();
    expect(unit.sprinting).toBe(true);

    // Run 1.5s of sprinting -> speed should exceed normal max (142) and stamina should drop
    for (let i = 0; i < 60; i++) {
      sim.stepFrame(0.025, false);
    }
    expect(Math.hypot(unit.vel[0], unit.vel[1])).toBeGreaterThan(165);
    expect(unit.stamina).toBeLessThan(65);

    // Run until stamina exhausts (~2s more)
    for (let i = 0; i < 100; i++) {
      sim.stepFrame(0.025, false);
    }
    expect(unit.sprinting).toBe(false);
    expect(unit.sprintExhausted).toBe(true);

    // Rest without sprinting -> stamina recovers
    for (let i = 0; i < 80; i++) {
      sim.stepFrame(0.025, false);
    }
    expect(unit.stamina).toBeGreaterThanOrEqual(25);
    expect(unit.sprintExhausted).toBe(false);
  });

  it("lets combatants crouch for slower movement and steady stance", async () => {
    const crouchScript = `
      step = (state) => {
        me = state.self
        if me.role == "drone" { return { move: [0, 0] } }
        return { move: [1, 0], crouch: true }
      }
    `;
    const sim = new BattleSimulation(crouchScript, crouchScript);
    sim.structures = [];
    sim.start();
    const unit = sim.ships.find((s) => s.id === "blue-c1")!;

    await sim.runAiTick();
    expect(unit.crouching).toBe(true);
    expect(unit.sprinting).toBe(false);

    for (let i = 0; i < 60; i++) {
      sim.stepFrame(0.025, false);
    }
    const speed = Math.hypot(unit.vel[0], unit.vel[1]);
    expect(speed).toBeGreaterThan(40);
    expect(speed).toBeLessThanOrEqual(72); // ~68 u/s max crouched speed
  });

  it("lets FPV drones fly in full 3D (climb over 3-story buildings and dive)", async () => {
    const fly3dScript = `
      step = (state) => {
        me = state.self
        if me.role != "drone" { return { move: [0, 0] } }
        targetAlt = state.tick <= 15 ? me.groundAlt + 210 : me.groundAlt + 22
        return { move: [1, 0], targetAltitude: targetAlt }
      }
    `;
    const sim = new BattleSimulation(fly3dScript, fly3dScript);
    sim.terrainFeatures = [];
    sim.start();
    const drone = sim.ships.find((s) => s.id === "blue-d1")!;

    // Climb over 3-story rooftops (> 175u)
    for (let t = 0; t < 15; t++) {
      await sim.runAiTick();
      for (let f = 0; f < 4; f++) sim.stepFrame(0.025, false);
    }
    expect(
      drone.altitude - sim.getGroundHeight(drone.pos[0], drone.pos[1]),
    ).toBeGreaterThan(175);

    // Dive down toward ground targets (< 50u above local terrain)
    for (let t = 0; t < 20; t++) {
      await sim.runAiTick();
      for (let f = 0; f < 4; f++) sim.stepFrame(0.025, false);
    }
    expect(
      drone.altitude - sim.getGroundHeight(drone.pos[0], drone.pos[1]),
    ).toBeLessThan(50);

    // Verify a drone can enter the open airspace directly above a 3-story rooftop (baseAlt + Floor 2 = 112u)
    const tower = sim.structures.find((s) => s.kind === "building" && s.floors === 3)!;
    expect(tower).toBeDefined();
    const rooftopSniperAlt = (tower.baseAlt ?? 0) + 112 + 18;
    drone.pos = [tower.pos[0], tower.pos[1]];
    drone.altitude = rooftopSniperAlt;
    drone.targetAltitude = rooftopSniperAlt;
    drone.vel = [0, 0];
    sim.stepFrame(0.025, false);
    // Must NOT be shoved outside the building footprint while diving onto the open rooftop!
    expect(Math.abs(drone.pos[0] - tower.pos[0])).toBeLessThan(5);
    expect(Math.abs(drone.pos[1] - tower.pos[1])).toBeLessThan(5);
  });

  it("ends a stalled round early on stalemate instead of waiting 180s", async () => {
    const idleScript = `
      step = (state) => {
        return { move: [0, 0], fire: false }
      }
    `;
    const sim = new BattleSimulation(idleScript, idleScript);
    sim.start();

    // Advance 30 seconds of complete inactivity
    for (let i = 0; i < 600; i++) {
      sim.stepFrame(0.05, false);
      if (sim.status === "finished") break;
    }
    expect(sim.status).toBe("finished");
    expect(sim.elapsed).toBeLessThan(35);
    expect(sim.summary?.stalemate).toBe(true);
  });

  it("loads all tactical biome map presets (Casbah, City, Dunes, Forest) + random inside arena and clear of spawns", () => {
    const sim = new BattleSimulation(
      DEFAULT_PLAYER_SCRIPT,
      COMPUTER_PRESETS[0].script,
    );
    for (const preset of MAP_PRESETS) {
      sim.setMap(preset.id);
      expect(sim.mapId).toBe(preset.id);
      expect(sim.structures.length, preset.name).toBeGreaterThanOrEqual(10);
      expect(sim.terrainFeatures.length, preset.name).toBeGreaterThanOrEqual(4);
      for (const st of sim.structures) {
        expect(
          Math.hypot(Math.abs(st.pos[0]) + st.w / 2, Math.abs(st.pos[1]) + st.h / 2),
          `${preset.name}:${st.id} inside arena`,
        ).toBeLessThanOrEqual(ARENA_RADIUS);
        for (const u of sim.ships) {
          const dx = Math.max(Math.abs(u.pos[0] - st.pos[0]) - st.w / 2, 0);
          const dy = Math.max(Math.abs(u.pos[1] - st.pos[1]) - st.h / 2, 0);
          expect(
            Math.hypot(dx, dy),
            `${preset.name}:${st.id} clear of ${u.id}`,
          ).toBeGreaterThanOrEqual(45);
        }
      }
      if (preset.id === "casbah") {
        expect(sim.structures.filter((s) => s.kind === "building").length).toBeGreaterThanOrEqual(16);
      } else if (preset.id === "forest") {
        expect(sim.trees.length).toBeGreaterThanOrEqual(60);
      }
    }
  });

  it("models authentic ground elevation on biome maps and lets combatants follow slopes", async () => {
    const sim = new BattleSimulation(
      DEFAULT_PLAYER_SCRIPT,
      COMPUTER_PRESETS[0].script,
    );

    // Desert Dunes: high sand dune crests vs sunken desert wadis
    sim.setMap("dunes");
    expect(sim.getGroundHeight(-400, -1750)).toBeGreaterThan(70);
    expect(sim.getGroundHeight(-1450, 620)).toBeLessThan(-35);

    // Forest: elevated woodland hills vs sunken mossy ravines
    sim.setMap("forest");
    expect(sim.getGroundHeight(-650, -1600)).toBeGreaterThan(50);
    expect(sim.getGroundHeight(-1500, 950)).toBeLessThan(-25);

    // Casbah: elevated north citadel terrace vs sunken central souk
    sim.setMap("casbah");
    expect(sim.getGroundHeight(0, -1500)).toBeGreaterThan(35);
    expect(sim.getGroundHeight(0, 0)).toBeLessThan(-10);

    // Combatant moving onto elevated dune smoothly follows terrain height
    sim.setMap("dunes");
    sim.start();
    const unit = sim.ships.find((s) => s.id === "blue-c1")!;
    unit.pos = [-400, -1750];
    unit.vel = [0, 0];
    for (let i = 0; i < 40; i++) {
      sim.stepFrame(0.025, false);
    }
    expect(unit.altitude).toBeCloseTo(sim.getGroundHeight(-400, -1750), 1);

    // Long-range downhill shot with explicit targetAltitude must use real horizontal distance
    const shootScript = `
      step = (state) => {
        me = state.self
        if me.id != "blue-c1" { return { move: [0, 0] } }
        e = state.sensors.enemies[0]
        if e == null { return { move: [0, 0] } }
        dx = e.pos[0] - me.pos[0]
        dy = e.pos[1] - me.pos[1]
        return { move: [0, 0], crouch: true, fire: { aim: [dx, dy], targetAltitude: e.altitude + 18 } }
      }
    `;
    const sim2 = new BattleSimulation(shootScript, shootScript);
    sim2.setMap("dunes");
    sim2.start();
    const shooter = sim2.ships.find((s) => s.id === "blue-c1")!;
    const target = sim2.ships.find((s) => s.id === "red-c1")!;
    for (const s of sim2.ships) {
      if (s.team === "red" && s.id !== "red-c1") s.alive = false;
    }
    shooter.pos = [-400, -1750];
    shooter.altitude = sim2.getGroundHeight(-400, -1750);
    shooter.cooldown = 0;
    target.pos = [-400, -850]; // 900u south, lower down the dune slope
    target.altitude = sim2.getGroundHeight(-400, -850);
    await sim2.runAiTick();
    expect(sim2.projectiles.length).toBe(1);
    const p = sim2.projectiles[0];
    const expectedVz = ((target.altitude + 18 - (shooter.altitude + 14)) / 900) * 1100;
    // Should be close to true 900u pitch (within dispersion), nowhere near the old buggy 350u pitch!
    expect(Math.abs(p.vz - expectedVz)).toBeLessThan(45);

    // Solid wall must block frag grenade blast damage
    const wall = sim2.structures.find((s) => s.kind === "wall")!;
    expect(wall).toBeDefined();
    target.hp = 100;
    const horizWall = wall.w >= wall.h;
    target.pos = horizWall
      ? [wall.pos[0], wall.pos[1] + wall.h / 2 + 28]
      : [wall.pos[0] + wall.w / 2 + 28, wall.pos[1]];
    target.altitude = wall.baseAlt ?? 0;
    sim2.grenades.push({
      id: "test-g1",
      ownerId: shooter.id,
      team: "blue",
      pos: horizWall
        ? [wall.pos[0], wall.pos[1] - wall.h / 2 - 28]
        : [wall.pos[0] - wall.w / 2 - 28, wall.pos[1]],
      vel: [0, 0],
      altitude: (wall.baseAlt ?? 0) + 4,
      vz: 0,
      age: 1.39,
      fuse: 1.4,
    });
    sim2.stepFrame(0.025, false);
    expect(target.hp).toBe(100); // Shielded by wall!
  });

  it("spawns 1 tank, 2 trucks, 1-in-5 AT rocket troopers per side, and separates stacked units", async () => {
    const atScript = `
      step = (state) => {
        me = state.self
        if me.role == "combatant" && me.rockets > 0 {
          tanks = filter((e) => e.role == "tank", state.sensors.enemies)
          if tanks.length > 0 {
            t = tanks[0]
            return { move: [0, 0], rocket: { aim: [t.pos[0] - me.pos[0], t.pos[1] - me.pos[1]] } }
          }
        }
        return { move: [0, 0] }
      }
    `;
    const sim = new BattleSimulation(atScript, atScript);
    sim.structures = [];
    sim.start();

    const blueAt = sim.ships.filter((s) => s.team === "blue" && s.role === "combatant" && s.rockets > 0);
    expect(blueAt.length).toBe(3); // 1 in 5 of 15 soldiers

    // Place Blue AT trooper in line of sight of Red Tank and fire rocket
    const at = blueAt[0];
    const redTank = sim.ships.find((s) => s.id === "red-t1")!;
    at.pos = [0, 0];
    at.altitude = sim.getGroundHeight(0, 0);
    redTank.pos = [320, 0];
    redTank.altitude = sim.getGroundHeight(320, 0);
    const startHp = redTank.hp;

    await sim.runAiTick();
    expect(at.rockets).toBe(2);
    expect(sim.projectiles.some((p) => p.kind === "rocket")).toBe(true);

    for (let i = 0; i < 40; i++) {
      sim.stepFrame(0.025, false);
    }
    expect(redTank.hp).toBeLessThan(startHp - 150);

    // Anti-stacking: two combatants placed on the exact same spot must be pushed apart
    const c1 = sim.ships.find((s) => s.id === "blue-c2")!;
    const c2 = sim.ships.find((s) => s.id === "blue-c3")!;
    c1.pos = [-400, 300];
    c2.pos = [-400, 300];
    c1.altitude = sim.getGroundHeight(-400, 300);
    c2.altitude = c1.altitude;
    sim.stepFrame(0.025, false);
    expect(Math.hypot(c1.pos[0] - c2.pos[0], c1.pos[1] - c2.pos[1])).toBeGreaterThanOrEqual(
      c1.radius + c2.radius,
    );

    // Fast truck mountMode (only when stopped & in mountMode), dismounting, and vehicle crushing enemy soldiers
    const mountScript = `
      step = (state) => {
        me = state.self
        if me.id == "blue-c2" {
          if me.mounted { return { dismount: state.tick >= 6, fire: { aim: [1, 0] } } }
          return { mount: "blue-v1" }
        }
        if me.id == "blue-v1" {
          if state.tick == 1 { return { move: [1, 0], mountMode: false, fire: { aim: [1, 0] } } }
          if state.tick <= 3 { return { move: [0, 0], mountMode: true, fire: { aim: [1, 0] } } }
          return { move: [1, 0], mountMode: false, fire: { aim: [1, 0] } }
        }
        return { move: [0, 0] }
      }
    `;
    const simM = new BattleSimulation(mountScript, mountScript);
    simM.structures = [];
    simM.start();
    const rider = simM.ships.find((s) => s.id === "blue-c2")!;
    const truck = simM.ships.find((s) => s.id === "blue-v1")!;
    rider.pos = [truck.pos[0] + 60, truck.pos[1]];

    // Tick 1: truck is NOT in mountMode -> mount rejected; truck cannot fire by itself
    await simM.runAiTick();
    expect(rider.mountedInId ?? null).toBeNull();
    expect(truck.shotsFired).toBe(0);

    // Tick 2: truck enters stationary mountMode; Tick 3: rider boards!
    truck.vel = [0, 0];
    await simM.runAiTick();
    expect(truck.mountMode).toBe(true);
    await simM.runAiTick();
    expect(rider.mountedInId).toBe(truck.id);
    expect(truck.passengers).toContain(rider.id);

    // Tick 4: exit mountMode and drive fast -> neither truck nor mounted soldier can fire!
    await simM.runAiTick();
    expect(truck.shotsFired).toBe(0);
    expect(rider.shotsFired).toBe(0);
    for (let i = 0; i < 60; i++) simM.stepFrame(0.025, false);
    expect(Math.hypot(truck.vel[0], truck.vel[1])).toBeGreaterThan(250);
    expect(Math.hypot(rider.pos[0] - truck.pos[0], rider.pos[1] - truck.pos[1])).toBeLessThan(1);

    // Enemy soldier directly in front of fast-moving truck gets crushed!
    const victim = simM.ships.find((s) => s.id === "red-c1")!;
    victim.pos = [truck.pos[0] + 20, truck.pos[1]];
    victim.altitude = simM.getGroundHeight(victim.pos[0], victim.pos[1]);
    simM.stepFrame(0.025, false);
    expect(victim.alive).toBe(false);

    // Tick 6: dismount cleanly beside truck
    simM.tick = 5;
    await simM.runAiTick();
    expect(rider.mountedInId).toBeNull();
    expect(truck.passengers?.length ?? 0).toBe(0);

    // High-speed vehicle collision into a wall causes OBB nose-flush stop, recoil & HP damage
    const hpBeforeCrash = truck.hp;
    const wallX = truck.pos[0] + 92;
    simM.structures = [
      {
        id: "crash-wall",
        name: "Crash Wall",
        kind: "wall",
        pos: [wallX, truck.pos[1]],
        w: 40,
        h: 200,
        height: 40,
        baseAlt: truck.altitude - 5,
        radius: 102,
      },
    ];
    truck.vel = [260, 0];
    truck.heading = [1, 0];
    simM.stepFrame(0.025, false);
    expect(truck.hp).toBeLessThan(hpBeforeCrash);
    expect(truck.vel[0]).toBeLessThan(0); // recoiled backward off the wall!
    expect(truck.pos[0]).toBeLessThanOrEqual(wallX - 20 - 79.5); // front bumper flush, never inside wall!

    // Friendly vehicle crush: fast-moving friendly truck squashes an unmounted teammate
    simM.structures = [];
    const friendlyVictim = simM.ships.find((s) => s.id === "blue-c3")!;
    truck.vel = [220, 0];
    truck.heading = [1, 0];
    friendlyVictim.pos = [truck.pos[0] + 18, truck.pos[1]];
    friendlyVictim.altitude = simM.getGroundHeight(friendlyVictim.pos[0], friendlyVictim.pos[1]);
    simM.stepFrame(0.025, false);
    expect(friendlyVictim.alive).toBe(false);

    // Friendly fire: a blue bullet hitting a blue teammate damages them
    const shooter = simM.ships.find((s) => s.id === "blue-c4")!;
    const friendlyTarget = simM.ships.find((s) => s.id === "blue-c5")!;
    friendlyTarget.pos = [shooter.pos[0] + 45, shooter.pos[1]];
    friendlyTarget.altitude = simM.getGroundHeight(friendlyTarget.pos[0], friendlyTarget.pos[1]);
    const ffHpBefore = friendlyTarget.hp;
    simM.projectiles.push({
      id: "ff-test-bullet",
      team: "blue",
      ownerId: shooter.id,
      pos: [shooter.pos[0] + 30, shooter.pos[1]],
      vel: [1200, 0],
      altitude: friendlyTarget.altitude + 18,
      vz: 0,
      age: 0,
      maxAge: 1,
      kind: "bullet",
      damage: 25,
    });
    simM.stepFrame(0.025, false);
    expect(friendlyTarget.hp).toBeLessThan(ffHpBefore);

    // Living tank cannot pass through a destroyed truck wreck (solid OBB collision + recoil)
    const blueTank = simM.ships.find((s) => s.id === "blue-t1")!;
    truck.alive = false;
    truck.hp = 0;
    truck.vel = [0, 0];
    truck.heading = [1, 0];
    truck.pos = [400, 0];
    truck.altitude = simM.getGroundHeight(400, 0);
    blueTank.pos = [200, 0];
    blueTank.altitude = simM.getGroundHeight(200, 0);
    blueTank.heading = [1, 0];
    blueTank.vel = [110, 0];
    simM.stepFrame(0.025, false);
    expect(blueTank.vel[0]).toBeLessThan(0); // recoiled off the dead truck wreck
    expect(blueTank.pos[0]).toBeLessThanOrEqual(truck.pos[0] - 82 - 112 - 19); // never inside wreck!

    // Steep slope regression: grounded tank must still collide with a truck wreck when terrain rises >34u across 200u
    simM.terrainFeatures = [
      { id: "steep-hill", cx: 800, cy: 0, w: 800, h: 1000, elevation: 90, blend: 400 },
    ];
    truck.pos = [400, 0];
    truck.altitude = simM.getGroundHeight(400, 0);
    blueTank.pos = [200, 0];
    blueTank.altitude = simM.getGroundHeight(200, 0);
    expect(Math.abs(truck.altitude - blueTank.altitude)).toBeGreaterThan(40);
    blueTank.heading = [1, 0];
    blueTank.vel = [110, 0];
    simM.stepFrame(0.025, false);
    expect(blueTank.vel[0]).toBeLessThan(0);
    expect(blueTank.pos[0]).toBeLessThanOrEqual(truck.pos[0] - 82 - 112 - 19);
  });

  it("compiles and runs Medieval era (Knights, Archers, Cavalry, Catapults, Hawks) with zero script errors", async () => {
    const compiled = compileShipScript(MEDIEVAL_FLAGSHIP_SCRIPT);
    expect(compiled.ok, compiled.error).toBe(true);

    const sim = new BattleSimulation(MEDIEVAL_FLAGSHIP_SCRIPT, MEDIEVAL_FLAGSHIP_SCRIPT);
    sim.setEra("medieval");
    expect(sim.era).toBe("medieval");
    expect(sim.streetlights.length).toBe(0);
    expect(sim.ships.some((s) => s.unitClass === "knight")).toBe(true);
    expect(sim.ships.some((s) => s.unitClass === "archer")).toBe(true);
    expect(sim.ships.some((s) => s.unitClass === "cavalry")).toBe(true);
    expect(sim.ships.some((s) => s.unitClass === "catapult")).toBe(true);
    expect(sim.ships.some((s) => s.unitClass === "hawk")).toBe(true);

    sim.start();
    for (let t = 0; t < 20; t++) {
      await sim.runAiTick();
      for (let f = 0; f < 4; f++) sim.stepFrame(0.025, false);
    }
    expect(sim.getTeamTelemetry("blue").scriptErrors).toBe(0);
    expect(sim.getTeamTelemetry("red").scriptErrors).toBe(0);
  });

  it("compiles and runs Space 3D era (Starfighters, Bombers, Frigates, Cruisers) in full zero-G 3D", async () => {
    const compiled = compileShipScript(SPACE_FLAGSHIP_SCRIPT);
    expect(compiled.ok, compiled.error).toBe(true);

    const sim = new BattleSimulation(SPACE_FLAGSHIP_SCRIPT, SPACE_FLAGSHIP_SCRIPT);
    sim.setEra("space");
    expect(sim.era).toBe("space");
    expect(sim.terrainFeatures.length).toBe(0);
    expect(sim.trees.length).toBe(0);
    expect(sim.structures.every((s) => s.name.startsWith("Asteroid"))).toBe(true);
    expect(sim.ships.some((s) => s.altitude < -100)).toBe(true);
    expect(sim.ships.some((s) => s.altitude > 100)).toBe(true);

    sim.start();
    for (let t = 0; t < 20; t++) {
      await sim.runAiTick();
      for (let f = 0; f < 4; f++) sim.stepFrame(0.025, false);
    }
    expect(sim.getTeamTelemetry("blue").scriptErrors).toBe(0);
    expect(sim.getTeamTelemetry("red").scriptErrors).toBe(0);

    // Space 3D vertical separation: cruisers at different altitudes pass above/below without colliding
    const cr1 = sim.ships.find((s) => s.id === "blue-cr1")!;
    const cr2 = sim.ships.find((s) => s.id === "blue-cr2")!;
    cr1.alive = true;
    cr2.alive = true;
    cr1.pos = [0, 0];
    cr1.altitude = 220;
    cr1.heading = [1, 0];
    cr1.vel = [60, 0];
    cr1.thrust = [0, 0];
    cr2.pos = [0, 0];
    cr2.altitude = -220;
    cr2.heading = [1, 0];
    cr2.vel = [0, 0];
    cr2.thrust = [0, 0];
    sim.stepFrame(0.025, false);
    expect(cr1.vel[0]).toBeGreaterThan(0);
    expect(Math.hypot(cr1.pos[0] - cr2.pos[0], cr1.pos[1] - cr2.pos[1])).toBeLessThan(10);
  });

  it("lets tanks and trucks deflect bullets and shield infantry taking cover behind them", () => {
    const sim = new BattleSimulation(DEFAULT_PLAYER_SCRIPT, DEFAULT_PLAYER_SCRIPT);
    sim.terrainFeatures = [];
    sim.structures = [];
    sim.start();

    const tank = sim.ships.find((s) => s.id === "blue-t1")!;
    const shieldedInf = sim.ships.find((s) => s.id === "blue-c2")!;
    const redShooter = sim.ships.find((s) => s.id === "red-c1")!;

    tank.pos = [0, 0];
    tank.altitude = 0;
    tank.heading = [0, 1];
    const tankHpBefore = tank.hp;

    shieldedInf.pos = [-120, 0];
    shieldedInf.altitude = 0;
    const infHpBefore = shieldedInf.hp;

    // Fire a rifle bullet from +160 toward the soldier at -120, directly through the tank at [0, 0]
    sim.projectiles.push({
      id: "cover-test-bullet",
      ownerId: redShooter.id,
      team: "red",
      kind: "bullet",
      damage: 25,
      pos: [120, 0],
      vel: [-1200, 0],
      altitude: 22,
      vz: 0,
      age: 0,
      maxAge: 1,
    });

    for (let i = 0; i < 8; i++) sim.stepFrame(0.025, false);

    // Bullet was stopped by the tank hull: soldier behind it is untouched AND tank armor shrugged off the bullet!
    expect(sim.projectiles.length).toBe(0);
    expect(shieldedInf.hp).toBe(infHpBefore);
    expect(tank.hp).toBe(tankHpBefore);
  });

  it("keeps worker/llmsTxt.ts in sync with engine arena, sensor, and unit constants", () => {
    expect(LLMS_TXT).toContain(`arenaRadius (${ARENA_RADIUS})`);
    expect(LLMS_TXT).toContain(`Arena radius: \`${ARENA_RADIUS}\``);
    expect(LLMS_TXT).toContain(`Sensor range: \`${SENSOR_RANGE}u\``);
    expect(LLMS_TXT).toContain(`within ${SENSOR_RANGE}u`);
    expect(LLMS_TXT).toContain(`0..${COMBATANTS_PER_TEAM - 1}`);
    expect(LLMS_TXT).toContain(
      `${COMBATANTS_PER_TEAM}..${COMBATANTS_PER_TEAM + DRONES_PER_TEAM - 1}`,
    );
    expect(LLMS_TXT).toContain(
      `\`${COMBATANTS_PER_TEAM + DRONES_PER_TEAM}\`: \`${TANKS_PER_TEAM}\` Main Battle Tank`,
    );
    expect(LLMS_TXT).toContain(
      `${COMBATANTS_PER_TEAM + DRONES_PER_TEAM + TANKS_PER_TEAM}..${
        COMBATANTS_PER_TEAM + DRONES_PER_TEAM + TANKS_PER_TEAM + TRUCKS_PER_TEAM - 1
      }`,
    );
    expect(LLMS_TXT).not.toContain("2460");
    expect(LLMS_TXT).not.toContain("1600u");
    expect(LLMS_TXT).not.toContain("1040u");
  });
});
