import { describe, expect, it } from 'vitest';
import {
  BASE_SPEED_X,
  COINS_PER_BOOST,
  COIN_ENERGY_GAIN,
  ClientPredictor,
  CourseIndex,
  FIXED_DT,
  HAZARD_COIN_DROP,
  KNOCKBACK_SPEED_X,
  MatchSimulation,
  NO_HIT_BONUS,
  RACER_HALF_W,
  RACER_HEIGHT,
  RANK_BONUSES,
  START_INVULNERABLE_DURATION_SEC,
  STAR_SCORE_VALUE,
  SnapshotInterpolator,
  TAKEOFF_IMPULSE_VY,
  computeRacerGrade,
  generateCourse,
  stepRacerKinematics,
  type BoostPadEntity,
  type HazardEntity,
  type RacerInput,
  type RacerSetup,
  type StarEntity,
} from '../src/index.js';

const twoRacers: readonly RacerSetup[] = [
  { racerId: 1, characterId: 0, isBot: false, nickname: 'Bunny' },
  { racerId: 2, characterId: 1, isBot: false, nickname: 'Bear' },
];

describe('MatchSimulation & networking helpers', () => {
  it('produces bit-identical snapshots across two runs with the same seed and inputs', () => {
    const simA = new MatchSimulation({ courseSeed: 555, courseLengthM: 600, racers: twoRacers });
    const simB = new MatchSimulation({ courseSeed: 555, courseLengthM: 600, racers: twoRacers });

    for (let tick = 1; tick <= 60; tick += 1) {
      const inputs = new Map<number, RacerInput>([
        [1, { inputSeq: tick, jetpackHeld: tick % 8 < 4 }],
        [2, { inputSeq: tick, jetpackHeld: tick % 10 < 3 }],
      ]);
      const eventsA = simA.step(inputs);
      const eventsB = simB.step(inputs);
      expect(eventsA).toEqual(eventsB);
      expect(simA.toSnapshot()).toEqual(simB.toSnapshot());
    }
  });

  it('drains Jetpack Energy while thrusting and regenerates faster on ground than in air', () => {
    const sim = new MatchSimulation({ courseSeed: 1, courseLengthM: 1000, racers: [twoRacers[0]] });
    const racer = sim.racers[0];
    expect(racer).toBeDefined();
    if (racer === undefined) {
      return;
    }

    for (let i = 0; i < 60; i += 1) {
      stepRacerKinematics(racer, true, FIXED_DT);
    }
    expect(racer.energy).toBe(0);
    expect(racer.jetting).toBe(false);

    // Measure air regen while high in the air.
    racer.y = 8;
    racer.vy = 0;
    const energyBeforeAir = racer.energy;
    stepRacerKinematics(racer, false, FIXED_DT);
    const airDelta = racer.energy - energyBeforeAir;

    // Measure ground regen.
    racer.y = 0;
    racer.vy = 0;
    const energyBeforeGround = racer.energy;
    stepRacerKinematics(racer, false, FIXED_DT);
    const groundDelta = racer.energy - energyBeforeGround;

    expect(groundDelta).toBeGreaterThan(airDelta);

    // Snappy takeoff impulse on frame 1 from ground.
    racer.energy = 1;
    racer.y = 0;
    racer.vy = 0;
    stepRacerKinematics(racer, true, FIXED_DT);
    expect(racer.vy).toBeGreaterThanOrEqual(TAKEOFF_IMPULSE_VY);
  });

  it('blocks solidly on ground barriers with knockback, drops coins, and allows Mario-style top landing', () => {
    const sim = new MatchSimulation({
      courseSeed: 42,
      courseLengthM: 3000,
      racers: [twoRacers[0]],
    });
    const racer = sim.racers[0];
    const groundHazard = sim.course.hazards.find((h) => h.kind === 'groundBarrier');
    const pad = sim.course.boostPads[0];
    expect(racer).toBeDefined();
    expect(groundHazard).toBeDefined();
    expect(pad).toBeDefined();
    if (racer === undefined || groundHazard === undefined || pad === undefined) {
      return;
    }

    // During opening 3s shield, obstacles do NOT knock back or damage the racer.
    racer.stars = 5;
    racer.x = groundHazard.x - RACER_HALF_W - 0.3;
    racer.y = 0;
    const shieldEvents = sim.step(new Map([[1, { inputSeq: 1, jetpackHeld: false }]]));
    expect(shieldEvents.some((e) => e.kind === 'hazardHit')).toBe(false);
    expect(racer.vx).toBeGreaterThan(0);
    expect(racer.knockbackTimer).toBe(0);
    expect(racer.stars).toBe(5);

    // Advance past the 3s opening shield.
    while (sim.elapsedMs <= START_INVULNERABLE_DURATION_SEC * 1000) {
      sim.step(new Map());
    }

    // Place right before a boost pad.
    racer.invulnTimer = 0;
    racer.boostTimer = 0;
    racer.knockbackTimer = 0;
    racer.x = pad.x - BASE_SPEED_X * FIXED_DT + 0.5;
    racer.y = 0;
    const boostEvents = sim.step(new Map([[1, { inputSeq: 2, jetpackHeld: false }]]));
    expect(boostEvents.some((e) => e.kind === 'boostPad')).toBe(true);
    expect(racer.vx).toBeGreaterThan(BASE_SPEED_X);

    // Move right before a ground hazard with 5 coins held and no invulnerability.
    racer.invulnTimer = 0;
    racer.boostTimer = 0;
    racer.knockbackTimer = 0;
    racer.stars = 5;
    racer.x = groundHazard.x - RACER_HALF_W - 0.3;
    racer.y = 0;
    const hitEvents1 = sim.step(new Map([[1, { inputSeq: 3, jetpackHeld: false }]]));
    const hazardHitEvent = hitEvents1.find((e) => e.kind === 'hazardHit');
    expect(hazardHitEvent).toBeDefined();
    if (hazardHitEvent?.kind === 'hazardHit') {
      expect(hazardHitEvent.coinsDropped).toBe(HAZARD_COIN_DROP);
    }
    // Must not pass through the solid pipe; pushed back to left edge with negative knockback vx.
    expect(racer.x).toBeLessThanOrEqual(groundHazard.x - RACER_HALF_W + 0.001);
    expect(racer.vx).toBe(KNOCKBACK_SPEED_X);
    expect(racer.stunTimer).toBeGreaterThan(0);
    expect(racer.stars).toBe(5 - HAZARD_COIN_DROP);

    // Repeating contact during invulnTimer still blocks solidly without double-dropping coins,
    // and triggers anti-stuck bounce + energy refill on the 2nd hit on the same pipe.
    racer.knockbackTimer = 0;
    racer.energy = 0.2;
    racer.x = groundHazard.x - RACER_HALF_W - 0.2;
    racer.y = 0;
    const hitEvents2 = sim.step(new Map([[1, { inputSeq: 4, jetpackHeld: false }]]));
    expect(hitEvents2.some((e) => e.kind === 'hazardHit')).toBe(false);
    expect(racer.x).toBeLessThanOrEqual(groundHazard.x - RACER_HALF_W + 0.001);
    expect(racer.stars).toBe(5 - HAZARD_COIN_DROP);
    expect(racer.vy).toBeGreaterThanOrEqual(TAKEOFF_IMPULSE_VY);
    expect(racer.energy).toBeGreaterThan(0.45);

    // Top landing on the solid pipe: racer stands safely on top without damage.
    racer.invulnTimer = 0;
    racer.stunTimer = 0;
    racer.knockbackTimer = 0;
    racer.x = groundHazard.x + groundHazard.width * 0.5 - BASE_SPEED_X * FIXED_DT * 0.5;
    racer.y = groundHazard.height + 0.05;
    racer.vy = -4;
    const landEvents = sim.step(new Map([[1, { inputSeq: 5, jetpackHeld: false }]]));
    expect(landEvents.some((e) => e.kind === 'hazardHit')).toBe(false);
    expect(racer.y).toBeCloseTo(groundHazard.height, 4);
    expect(racer.vy).toBe(0);
    expect(racer.onSurface).toBe(true);
  });

  it('restores energy on coin pickup and triggers Coin Boost every 10 coins', () => {
    const sim = new MatchSimulation({
      courseSeed: 42,
      courseLengthM: 1400,
      racers: [twoRacers[0]],
    });
    const racer = sim.racers[0];
    expect(racer).toBeDefined();
    if (racer === undefined) {
      return;
    }

    const stars = sim.course.stars.slice(0, COINS_PER_BOOST);
    expect(stars).toHaveLength(COINS_PER_BOOST);

    let coinBoostTriggered = false;
    for (let i = 0; i < stars.length; i += 1) {
      const star = stars[i];
      if (star === undefined) {
        continue;
      }
      racer.energy = 0.4;
      racer.boostTimer = 0;
      racer.x = star.x - BASE_SPEED_X * FIXED_DT;
      racer.y = Math.max(0, star.y - RACER_HEIGHT * 0.5);
      const events = sim.step(new Map([[1, { inputSeq: i + 1, jetpackHeld: false }]]));
      expect(events.some((e) => e.kind === 'starCollected')).toBe(true);
      if (i === 0) {
        expect(racer.energy).toBeGreaterThanOrEqual(0.4 + COIN_ENERGY_GAIN - 0.001);
      }
      if (events.some((e) => e.kind === 'coinBoost')) {
        coinBoostTriggered = true;
      }
    }

    expect(racer.stars).toBe(COINS_PER_BOOST);
    expect(coinBoostTriggered).toBe(true);
    expect(racer.boostTimer).toBeGreaterThan(0);
  });

  it('supports custom baseSpeedX presets and computes S/A/B/C grades accurately', () => {
    const slowSim = new MatchSimulation({
      courseSeed: 7,
      courseLengthM: 900,
      baseSpeedX: 18,
      racers: [twoRacers[0]],
    });
    slowSim.step(new Map());
    expect(slowSim.racers[0]?.vx).toBe(18);
    expect(slowSim.racers[0]?.x).toBeCloseTo(18 * FIXED_DT, 4);

    expect(computeRacerGrade(1700, 1)).toBe('S');
    expect(computeRacerGrade(1300, 2)).toBe('A');
    expect(computeRacerGrade(900, 3)).toBe('B');
    expect(computeRacerGrade(600, 5)).toBe('C');
  });

  it('collects each Star only once across competing Racers', () => {
    const sim = new MatchSimulation({ courseSeed: 42, courseLengthM: 3000, racers: twoRacers });
    const star = sim.course.stars[0];
    const [r1, r2] = sim.racers;
    expect(star).toBeDefined();
    expect(r1).toBeDefined();
    expect(r2).toBeDefined();
    if (star === undefined || r1 === undefined || r2 === undefined) {
      return;
    }

    r1.x = star.x - BASE_SPEED_X * FIXED_DT;
    r1.y = Math.max(0, star.y - RACER_HEIGHT * 0.5);
    r2.x = star.x - BASE_SPEED_X * FIXED_DT;
    r2.y = r1.y;

    const events = sim.step(new Map());
    const starEvents = events.filter((e) => e.kind === 'starCollected');
    expect(starEvents).toHaveLength(1);
    expect(r1.stars + r2.stars).toBe(1);
  });

  it('protects racers from stomp during the first 3 seconds, then triggers stomp afterward', () => {
    const sim = new MatchSimulation({ courseSeed: 42, courseLengthM: 3000, racers: twoRacers });
    const [attacker, victim] = sim.racers;
    expect(attacker).toBeDefined();
    expect(victim).toBeDefined();
    if (attacker === undefined || victim === undefined) {
      return;
    }

    expect(victim.invulnTimer).toBe(START_INVULNERABLE_DURATION_SEC);

    // During opening 3s invulnerability, overlapping racers do NOT stomp each other.
    victim.x = 20;
    victim.y = 0;
    victim.vy = 0;
    attacker.x = 20;
    attacker.y = RACER_HEIGHT * 0.9;
    attacker.vy = -4;

    const earlyEvents = sim.step(new Map());
    expect(earlyEvents.some((e) => e.kind === 'stomp')).toBe(false);
    expect(victim.stompSlowTimer).toBe(0);

    // After the 3s spawn protection expires, stomp triggers normally.
    while (sim.elapsedMs <= START_INVULNERABLE_DURATION_SEC * 1000) {
      sim.step(new Map());
    }
    victim.invulnTimer = 0;
    victim.x = 20;
    victim.y = 0;
    victim.vy = 0;
    attacker.x = 20;
    attacker.y = RACER_HEIGHT * 0.9;
    attacker.vy = -4;

    const events = sim.step(new Map());
    expect(events).toContainEqual({
      kind: 'stomp',
      attackerRacerId: 1,
      victimRacerId: 2,
    });
    expect(attacker.vy).toBeGreaterThan(0);
    expect(victim.stompSlowTimer).toBeGreaterThan(0);
  });

  it('assigns ranks and computes scores upon crossing the finish line', () => {
    const sim = new MatchSimulation({ courseSeed: 1, courseLengthM: 100, racers: twoRacers });
    const [r1, r2] = sim.racers;
    expect(r1).toBeDefined();
    expect(r2).toBeDefined();
    if (r1 === undefined || r2 === undefined) {
      return;
    }

    r1.x = 99;
    r1.stars = 3;
    r2.x = 80;

    const step1 = sim.step(new Map());
    expect(step1.some((e) => e.kind === 'racerFinished' && e.racerId === 1 && e.rank === 1)).toBe(
      true,
    );
    expect(sim.allFinished).toBe(false);

    while (!sim.allFinished) {
      sim.step(new Map());
    }
    const results = sim.computeResults();
    expect(results[0]?.racerId).toBe(1);
    expect(results[0]?.rank).toBe(1);
    expect(results[0]?.score).toBe(RANK_BONUSES[0] + 3 * STAR_SCORE_VALUE + NO_HIT_BONUS);
    expect(results[1]?.racerId).toBe(2);
    expect(results[1]?.rank).toBe(2);
  });

  it('reconciles predicted inputs and interpolates remote snapshots', () => {
    const sim = new MatchSimulation({ courseSeed: 1, courseLengthM: 1000, racers: [twoRacers[0]] });
    const baseState = sim.racers[0];
    expect(baseState).toBeDefined();
    if (baseState === undefined) {
      return;
    }

    const predictor = new ClientPredictor(baseState, BASE_SPEED_X, sim.courseIndex);
    predictor.applyInput({ inputSeq: 1, jetpackHeld: true });
    predictor.applyInput({ inputSeq: 2, jetpackHeld: true });
    expect(predictor.pendingInputCount).toBe(2);

    // Server acknowledges input 1 with matching state.
    sim.step(new Map([[1, { inputSeq: 1, jetpackHeld: true }]]));
    const snap1 = sim.toSnapshot().racers[0];
    expect(snap1).toBeDefined();
    if (snap1 === undefined) {
      return;
    }

    const reconciled = predictor.reconcile(snap1);
    expect(predictor.pendingInputCount).toBe(1);
    expect(reconciled.x).toBeGreaterThan(snap1.x);

    const smoothPose = predictor.sampleRenderPose(0.5, 0.016);
    expect(smoothPose.x).toBeGreaterThan(0);

    const interpolator = new SnapshotInterpolator(100);
    interpolator.push(
      {
        kind: 'matchSnapshot',
        serverTick: 1,
        elapsedMs: 100,
        racers: [
          {
            racerId: 1,
            lastProcessedInputSeq: 1,
            x: 10,
            y: 2,
            vx: 28,
            vy: 0,
            energy: 1,
            stars: 0,
            flags: 0,
          },
        ],
      },
      1100,
    );
    interpolator.push(
      {
        kind: 'matchSnapshot',
        serverTick: 2,
        elapsedMs: 200,
        racers: [
          {
            racerId: 1,
            lastProcessedInputSeq: 2,
            x: 20,
            y: 4,
            vx: 28,
            vy: 0,
            energy: 0.8,
            stars: 1,
            flags: 0,
          },
        ],
      },
      1200,
    );

    const sampled = interpolator.sample(1250);
    const mid = sampled.get(1);
    expect(mid?.x).toBeCloseTo(15, 5);
    expect(mid?.y).toBeCloseTo(3, 5);

    // Subsequent sample with advancing timestamp updates the reused snapshot slot cleanly.
    const sampledLater = interpolator.sample(1275);
    const later = sampledLater.get(1);
    expect(later?.x).toBeCloseTo(17.5, 5);
    expect(later?.y).toBeCloseTo(3.5, 5);
  });

  it('smoothly absorbs large high-RTT backward collision corrections without single-frame snap', () => {
    const sim = new MatchSimulation({ courseSeed: 1, courseLengthM: 1000, racers: [twoRacers[0]] });
    const baseState = sim.racers[0];
    expect(baseState).toBeDefined();
    if (baseState === undefined) {
      return;
    }

    const predictor = new ClientPredictor(baseState, BASE_SPEED_X, sim.courseIndex);
    // Simulate ~500 ms of unacknowledged forward flight (10 ticks @ 20 Hz).
    for (let seq = 1; seq <= 10; seq += 1) {
      predictor.applyInput({ inputSeq: seq, jetpackHeld: false });
    }
    const beforeReconcileX = predictor.sampleRenderPose(1, 0).x;
    expect(beforeReconcileX).toBeGreaterThan(13);

    // Server reports the racer hit an obstacle ~12 m behind predicted position with knockback+stun.
    const serverBehindX = Math.max(0, beforeReconcileX - 12);
    predictor.reconcile({
      racerId: 1,
      lastProcessedInputSeq: 10,
      x: serverBehindX,
      y: 0,
      vx: KNOCKBACK_SPEED_X,
      vy: 0,
      energy: 0.9,
      stars: 0,
      flags: 0x04 | 0x10,
    });

    // Immediately after reconcile, render pose should NOT snap back by 12 m in a single frame.
    const immediateRenderX = predictor.sampleRenderPose(1, 0.016).x;
    expect(beforeReconcileX - immediateRenderX).toBeLessThan(2.5);

    // Over ~0.5 s of frames, render pose smoothly converges toward the authoritative X.
    let convergedX = immediateRenderX;
    for (let frame = 0; frame < 30; frame += 1) {
      convergedX = predictor.sampleRenderPose(1, 0.016).x;
    }
    expect(Math.abs(convergedX - serverBehindX)).toBeLessThan(1.5);
  });

  it('keeps opening 3s shield aligned with server elapsedMs across repeated high-RTT reconciles', () => {
    const sim = new MatchSimulation({
      courseSeed: 42,
      courseLengthM: 1400,
      racers: [twoRacers[0]],
    });
    const baseState = sim.racers[0];
    expect(baseState).toBeDefined();
    if (baseState === undefined) {
      return;
    }

    const predictor = new ClientPredictor(baseState, BASE_SPEED_X, sim.courseIndex);
    for (let seq = 1; seq <= 12; seq += 1) {
      predictor.applyInput({ inputSeq: seq, jetpackHeld: false });
    }

    // Reconcile 10 consecutive snapshots at ~0.5s server elapsedMs with ~10 unacked inputs.
    for (let snap = 1; snap <= 10; snap += 1) {
      predictor.reconcile(
        {
          racerId: 1,
          lastProcessedInputSeq: 2,
          x: snap * 1.4,
          y: 0,
          vx: BASE_SPEED_X,
          vy: 0,
          energy: 1,
          stars: 0,
          flags: 0,
        },
        FIXED_DT,
        snap * 50,
      );
    }

    // At 500ms server elapsedMs + 10 pending ticks (500ms), ~2.0s of opening shield must remain.
    expect(predictor.openingShieldRemainingSec).toBeCloseTo(2.0, 2);
  });

  it('reuses caller-supplied output arrays cleanly in CourseIndex range queries', () => {
    const course = generateCourse(123, 1000);
    const index = new CourseIndex(course);

    const hazardOut: HazardEntity[] = [];
    const firstHazards = index.queryHazards(0, 400, hazardOut);
    expect(firstHazards).toBe(hazardOut);
    const firstHazardCount = hazardOut.length;
    expect(firstHazardCount).toBeGreaterThan(0);

    const emptyHazards = index.queryHazards(9999, 10000, hazardOut);
    expect(emptyHazards).toBe(hazardOut);
    expect(hazardOut).toHaveLength(0);

    const padOut: BoostPadEntity[] = [];
    index.queryBoostPads(0, 1000, padOut);
    expect(padOut.length).toBeGreaterThan(0);
    index.queryBoostPads(9999, 10000, padOut);
    expect(padOut).toHaveLength(0);

    const starOut: StarEntity[] = [];
    index.queryStars(0, 1000, starOut);
    expect(starOut.length).toBeGreaterThan(0);
    index.queryStars(9999, 10000, starOut);
    expect(starOut).toHaveLength(0);
  });
});
