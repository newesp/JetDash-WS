import {
  MatchEventType,
  RacerFlag,
  type MatchEventMessage,
  type MatchResultEntry,
  type MatchSnapshotMessage,
  type RacerSnapshot,
} from '@jetdash/protocol';
import {
  AERIAL_KNOCKBACK_VY,
  BASE_SPEED_X,
  BOOST_DURATION_SEC,
  BOOST_SPEED_MULTIPLIER,
  CEILING_Y,
  COINS_PER_BOOST,
  COIN_BOOST_DURATION_SEC,
  COIN_ENERGY_GAIN,
  DEFAULT_COURSE_LENGTH_M,
  ENERGY_DRAIN_PER_SEC,
  ENERGY_REGEN_AIR_PER_SEC,
  ENERGY_REGEN_GROUND_PER_SEC,
  FIXED_DT,
  FIXED_DT_MS,
  GRAVITY,
  GROUND_Y,
  HAZARD_COIN_DROP,
  HAZARD_TOP_SNAP_TOLERANCE,
  INVULNERABLE_DURATION_SEC,
  JETPACK_ACCEL,
  KNOCKBACK_BOUNCE_VY,
  KNOCKBACK_DURATION_SEC,
  KNOCKBACK_REPEAT_DURATION_SEC,
  KNOCKBACK_SPEED_X,
  MAX_VY,
  MIN_VY,
  NO_HIT_BONUS,
  RACER_HALF_W,
  RACER_HEIGHT,
  RANK_BONUSES,
  START_INVULNERABLE_DURATION_SEC,
  STAR_SCORE_VALUE,
  STOMP_BOUNCE_VY,
  STOMP_INVULN_DURATION_SEC,
  STOMP_MIN_FALL_VY,
  STOMP_SCORE_VALUE,
  STOMP_SLOW_DURATION_SEC,
  STOMP_VICTIM_SLOW_MULTIPLIER,
  STUN_DURATION_SEC,
  STUN_SPEED_MULTIPLIER,
  TAKEOFF_IMPULSE_VY,
} from '../constants.js';
import { generateCourse } from '../course/course-generator.js';
import { CourseIndex } from '../course/course-index.js';
import type {
  BoostPadEntity,
  CourseLayout,
  HazardEntity,
  HazardKind,
  StarEntity,
} from '../course/types.js';
import type { RacerInput, RacerSetup, RacerState, SimulationEvent } from './types.js';

export type RacerGrade = 'S' | 'A' | 'B' | 'C';

export interface SolidHazardHit {
  readonly hazardId: number;
  readonly kind: HazardKind;
  readonly inflictedDamage: boolean;
}

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

export function computeRacerFlags(racer: RacerState): number {
  let flags = 0;
  if (racer.jetting) {
    flags |= RacerFlag.JETTING;
  }
  if (racer.boostTimer > 0) {
    flags |= RacerFlag.BOOSTED;
  }
  if (racer.stunTimer > 0 || racer.stompSlowTimer > 0) {
    flags |= RacerFlag.STUNNED;
  }
  if (racer.finished) {
    flags |= RacerFlag.FINISHED;
  }
  if (racer.knockbackTimer > 0) {
    flags |= RacerFlag.KNOCKBACK;
  }
  return flags;
}

export function computeRacerScore(
  rank: number,
  stars: number,
  stomps = 0,
  hazardHits = 0,
  finished = true,
): number {
  const rankBonus = RANK_BONUSES[rank - 1] ?? 100;
  const noHitBonus = finished && hazardHits === 0 ? NO_HIT_BONUS : 0;
  return rankBonus + stars * STAR_SCORE_VALUE + stomps * STOMP_SCORE_VALUE + noHitBonus;
}

export function computeRacerGrade(score: number, rank: number): RacerGrade {
  if (score >= 1650 || (rank === 1 && score >= 1500)) {
    return 'S';
  }
  if (score >= 1200) {
    return 'A';
  }
  if (score >= 800) {
    return 'B';
  }
  return 'C';
}

function computeHorizontalVelocity(racer: RacerState, baseSpeedX = BASE_SPEED_X): number {
  if (racer.knockbackTimer > 0) {
    return KNOCKBACK_SPEED_X;
  }
  let speedMultiplier = 1;
  if (racer.boostTimer > 0) {
    speedMultiplier *= BOOST_SPEED_MULTIPLIER;
  }
  if (racer.stunTimer > 0) {
    speedMultiplier *= STUN_SPEED_MULTIPLIER;
  } else if (racer.stompSlowTimer > 0) {
    speedMultiplier *= STOMP_VICTIM_SLOW_MULTIPLIER;
  }
  return baseSpeedX * speedMultiplier;
}

/**
 * Pure deterministic per-racer kinematics & solid obstacle resolution shared
 * between server authority and client-side input prediction.
 */
export function stepRacerKinematics(
  racer: RacerState,
  jetpackHeld: boolean,
  dt: number,
  baseSpeedX = BASE_SPEED_X,
  courseIndex?: CourseIndex,
  hazardsScratch?: HazardEntity[],
  openingShieldActive = false,
): SolidHazardHit | null {
  if (racer.finished) {
    racer.jetting = false;
    racer.vx = 0;
    racer.vy = 0;
    return null;
  }

  const prevX = racer.x;
  const prevY = racer.y;
  const wasOnSurface = racer.onSurface || racer.y <= GROUND_Y + 0.08;

  racer.boostTimer = Math.max(0, racer.boostTimer - dt);
  racer.stunTimer = Math.max(0, racer.stunTimer - dt);
  racer.knockbackTimer = Math.max(0, racer.knockbackTimer - dt);
  racer.invulnTimer = Math.max(0, racer.invulnTimer - dt);
  racer.stompSlowTimer = Math.max(0, racer.stompSlowTimer - dt);

  const inKnockback = racer.knockbackTimer > 0;
  const canThrust = !inKnockback && jetpackHeld && racer.energy > 0;
  racer.jetting = canThrust;

  if (canThrust) {
    if (wasOnSurface && racer.vy < TAKEOFF_IMPULSE_VY) {
      // Snappy arcade jump impulse on takeoff so players immediately clear oncoming hurdles.
      racer.vy = TAKEOFF_IMPULSE_VY;
    } else {
      racer.vy += (JETPACK_ACCEL - GRAVITY) * dt;
    }
    racer.energy = Math.max(0, racer.energy - ENERGY_DRAIN_PER_SEC * dt);
  } else {
    racer.vy -= GRAVITY * dt;
    if (!jetpackHeld || inKnockback) {
      const regenRate = wasOnSurface ? ENERGY_REGEN_GROUND_PER_SEC : ENERGY_REGEN_AIR_PER_SEC;
      racer.energy = Math.min(1, racer.energy + regenRate * dt);
    }
  }

  racer.vy = clamp(racer.vy, MIN_VY, MAX_VY);
  racer.y += racer.vy * dt;
  racer.onSurface = false;

  if (racer.y <= GROUND_Y) {
    racer.y = GROUND_Y;
    racer.onSurface = true;
    if (racer.vy < 0) {
      racer.vy = 0;
    }
  } else if (racer.y + RACER_HEIGHT > CEILING_Y) {
    racer.y = CEILING_Y - RACER_HEIGHT;
    if (racer.vy > 0) {
      racer.vy = 0;
    }
  }

  racer.vx = computeHorizontalVelocity(racer, baseSpeedX);
  racer.x = Math.max(0, racer.x + racer.vx * dt);

  if (courseIndex === undefined) {
    return null;
  }

  // Solid obstacle resolution (never disappears; ground pipes support top landing + front knockback).
  const queryMinX = Math.min(prevX, racer.x) - RACER_HALF_W;
  const queryMaxX = Math.max(prevX, racer.x) + RACER_HALF_W;
  const hazards = courseIndex.queryHazards(queryMinX, queryMaxX, hazardsScratch);

  let hitResult: SolidHazardHit | null = null;
  for (let i = 0; i < hazards.length; i += 1) {
    const hazard = hazards[i];
    if (hazard === undefined) {
      continue;
    }

    const hazardLeft = hazard.x;
    const hazardRight = hazard.x + hazard.width;
    const hazardBottom = hazard.y;
    const hazardTop = hazard.y + hazard.height;
    const racerMinX = racer.x - RACER_HALF_W;
    const racerMaxX = racer.x + RACER_HALF_W;

    if (hazard.kind === 'groundBarrier') {
      // 1. Mario-style solid top landing: stand/run on top of pipes & stone blocks.
      const overlapsTopX = racerMaxX > hazardLeft + 0.08 && racerMinX < hazardRight - 0.08;
      if (
        overlapsTopX &&
        prevY >= hazardTop - HAZARD_TOP_SNAP_TOLERANCE &&
        racer.y <= hazardTop &&
        racer.vy <= 0
      ) {
        racer.y = hazardTop;
        racer.vy = 0;
        racer.onSurface = true;
        continue;
      }

      // 2. Solid body collision (front knockback, or clean slide-off if dropping down the right edge).
      if (openingShieldActive) {
        continue;
      }
      const overlapsX =
        racerMaxX > hazardLeft &&
        racerMinX < hazardRight &&
        Math.max(prevX, racer.x) + RACER_HALF_W > hazardLeft;
      const overlapsY = racer.y < hazardTop - 0.15;
      if (overlapsX && overlapsY) {
        if (prevX - RACER_HALF_W >= hazardRight - 0.35) {
          racer.x = hazardRight + RACER_HALF_W;
          continue;
        }

        const inflictedDamage = racer.invulnTimer <= 0;
        if (racer.lastHitHazardId === hazard.id) {
          racer.sameHazardHitCount += 1;
        } else {
          racer.lastHitHazardId = hazard.id;
          racer.sameHazardHitCount = 1;
        }
        const antiStuckAssist = racer.sameHazardHitCount >= 2;
        racer.x = Math.max(0, hazardLeft - RACER_HALF_W);
        racer.vy = Math.max(racer.vy, antiStuckAssist ? TAKEOFF_IMPULSE_VY : KNOCKBACK_BOUNCE_VY);
        if (antiStuckAssist) {
          racer.energy = Math.min(1, racer.energy + 0.3);
        }
        racer.knockbackTimer = inflictedDamage
          ? KNOCKBACK_DURATION_SEC
          : Math.max(racer.knockbackTimer, KNOCKBACK_REPEAT_DURATION_SEC);
        if (inflictedDamage) {
          racer.stunTimer = STUN_DURATION_SEC;
          racer.invulnTimer = INVULNERABLE_DURATION_SEC;
          racer.boostTimer = 0;
        }
        racer.vx = KNOCKBACK_SPEED_X;
        hitResult = { hazardId: hazard.id, kind: hazard.kind, inflictedDamage };
        break;
      }
      continue;
    }

    // Solid aerial hazard: electric spiky block — solid on all sides and always pushes racer clear.
    if (openingShieldActive) {
      continue;
    }
    const overlapsAerialX = racerMaxX > hazardLeft + 0.08 && racerMinX < hazardRight - 0.08;
    const overlapsAerialY =
      racer.y < hazardTop - 0.08 && racer.y + RACER_HEIGHT > hazardBottom + 0.08;
    if (overlapsAerialX && overlapsAerialY) {
      const inflictedDamage = racer.invulnTimer <= 0;
      if (prevY + RACER_HEIGHT <= hazardBottom + 0.45) {
        racer.y = Math.max(GROUND_Y, hazardBottom - RACER_HEIGHT);
        racer.vy = Math.min(racer.vy, AERIAL_KNOCKBACK_VY);
      } else if (prevY >= hazardTop - 0.45) {
        racer.y = Math.min(CEILING_Y - RACER_HEIGHT, hazardTop);
        racer.vy = Math.max(racer.vy, KNOCKBACK_BOUNCE_VY);
      } else if (prevX - RACER_HALF_W >= hazardRight - 0.35) {
        racer.x = hazardRight + RACER_HALF_W;
      } else {
        racer.x = Math.max(0, hazardLeft - RACER_HALF_W);
        racer.vy = Math.min(racer.vy, AERIAL_KNOCKBACK_VY);
      }
      racer.knockbackTimer = inflictedDamage
        ? KNOCKBACK_DURATION_SEC
        : Math.max(racer.knockbackTimer, KNOCKBACK_REPEAT_DURATION_SEC);
      if (inflictedDamage) {
        racer.stunTimer = STUN_DURATION_SEC;
        racer.invulnTimer = INVULNERABLE_DURATION_SEC;
        racer.boostTimer = 0;
      }
      racer.vx = KNOCKBACK_SPEED_X;
      hitResult = { hazardId: hazard.id, kind: hazard.kind, inflictedDamage };
      break;
    }
  }

  return hitResult;
}

export function simulationEventToMessage(event: SimulationEvent): MatchEventMessage {
  switch (event.kind) {
    case 'stomp':
      return {
        kind: 'matchEvent',
        eventType: MatchEventType.STOMP,
        actorRacerId: event.attackerRacerId,
        targetId: event.victimRacerId,
        value: 0,
      };
    case 'starCollected':
      return {
        kind: 'matchEvent',
        eventType: MatchEventType.STAR_COLLECTED,
        actorRacerId: event.racerId,
        targetId: event.starId,
        value: event.totalStars,
      };
    case 'boostPad':
      return {
        kind: 'matchEvent',
        eventType: MatchEventType.BOOST_PAD,
        actorRacerId: event.racerId,
        targetId: event.boostPadId,
        value: 0,
      };
    case 'hazardHit':
      return {
        kind: 'matchEvent',
        eventType: MatchEventType.HAZARD_HIT,
        actorRacerId: event.racerId,
        targetId: event.hazardId,
        value: event.coinsDropped,
      };
    case 'coinBoost':
      return {
        kind: 'matchEvent',
        eventType: MatchEventType.COIN_BOOST,
        actorRacerId: event.racerId,
        targetId: event.totalStars,
        value: Math.round(COIN_BOOST_DURATION_SEC * 1000),
      };
    case 'racerFinished':
      return {
        kind: 'matchEvent',
        eventType: MatchEventType.RACER_FINISHED,
        actorRacerId: event.racerId,
        targetId: event.rank,
        value: event.finishTimeMs,
      };
    default: {
      const _exhaustive: never = event;
      throw new Error(`Unhandled simulation event: ${JSON.stringify(_exhaustive)}`);
    }
  }
}

export interface MatchSimulationOptions {
  readonly courseSeed: number;
  readonly courseLengthM?: number;
  readonly baseSpeedX?: number;
  readonly racers: readonly RacerSetup[];
}

export class MatchSimulation {
  public readonly course: CourseLayout;
  public readonly courseIndex: CourseIndex;
  public readonly baseSpeedX: number;
  public readonly racers: RacerState[];
  private readonly racersById = new Map<number, RacerState>();
  private readonly collectedStarIds = new Set<number>();
  private readonly triggeredBoostPads = new Map<number, number>();
  private readonly padsScratch: BoostPadEntity[] = [];
  private readonly hazardsScratch: HazardEntity[] = [];
  private readonly starsScratch: StarEntity[] = [];
  private readonly finishersScratch: RacerState[] = [];
  private currentTick = 0;
  private currentElapsedMs = 0;
  private finishedCount = 0;

  public constructor(options: MatchSimulationOptions) {
    this.baseSpeedX = options.baseSpeedX ?? BASE_SPEED_X;
    this.course = generateCourse(
      options.courseSeed,
      options.courseLengthM ?? DEFAULT_COURSE_LENGTH_M,
    );
    this.courseIndex = new CourseIndex(this.course);
    this.racers = options.racers.map((setup) => {
      const state: RacerState = {
        racerId: setup.racerId,
        characterId: setup.characterId,
        isBot: setup.isBot,
        nickname: setup.nickname,
        x: 0,
        y: GROUND_Y,
        vx: this.baseSpeedX,
        vy: 0,
        energy: 1,
        stars: 0,
        coinBoostProgress: 0,
        stomps: 0,
        hazardHits: 0,
        lastHitHazardId: 0,
        sameHazardHitCount: 0,
        jetting: false,
        onSurface: true,
        boostTimer: 0,
        stunTimer: 0,
        knockbackTimer: 0,
        invulnTimer: START_INVULNERABLE_DURATION_SEC,
        stompSlowTimer: 0,
        finished: false,
        finishTimeMs: 0,
        rank: 0,
        lastProcessedInputSeq: 0,
      };
      this.racersById.set(state.racerId, state);
      return state;
    });
  }

  public get tick(): number {
    return this.currentTick;
  }

  public get elapsedMs(): number {
    return this.currentElapsedMs;
  }

  public get allFinished(): boolean {
    return this.racers.length > 0 && this.finishedCount === this.racers.length;
  }

  public get hasAnyFinisher(): boolean {
    return this.finishedCount > 0;
  }

  public get allHumansFinished(): boolean {
    let hasHuman = false;
    for (let i = 0; i < this.racers.length; i += 1) {
      const r = this.racers[i];
      if (r !== undefined && !r.isBot) {
        hasHuman = true;
        if (!r.finished) {
          return false;
        }
      }
    }
    return hasHuman;
  }

  public getRacer(racerId: number): RacerState | undefined {
    return this.racersById.get(racerId);
  }

  public step(inputs: ReadonlyMap<number, RacerInput>): SimulationEvent[] {
    const events: SimulationEvent[] = [];
    this.currentTick += 1;
    this.currentElapsedMs += FIXED_DT_MS;
    const openingShieldActive = this.currentElapsedMs <= START_INVULNERABLE_DURATION_SEC * 1000;

    // 1. Advance kinematics and check course interactions.
    for (const racer of this.racers) {
      if (racer.finished) {
        continue;
      }

      const input = inputs.get(racer.racerId);
      const jetpackHeld = input?.jetpackHeld ?? false;
      if (input !== undefined && input.inputSeq > racer.lastProcessedInputSeq) {
        racer.lastProcessedInputSeq = input.inputSeq;
      }

      const hazardHit = stepRacerKinematics(
        racer,
        jetpackHeld,
        FIXED_DT,
        this.baseSpeedX,
        this.courseIndex,
        this.hazardsScratch,
        openingShieldActive,
      );

      if (hazardHit !== null && hazardHit.inflictedDamage) {
        const coinsDropped = Math.min(racer.stars, HAZARD_COIN_DROP);
        racer.stars -= coinsDropped;
        racer.hazardHits += 1;
        events.push({
          kind: 'hazardHit',
          racerId: racer.racerId,
          hazardId: hazardHit.hazardId,
          coinsDropped,
        });
      }

      const minX = racer.x - RACER_HALF_W;
      const maxX = racer.x + RACER_HALF_W;

      // Boost pads (only trigger near ground).
      if (racer.y <= GROUND_Y + 0.8 && racer.knockbackTimer <= 0) {
        const pads = this.courseIndex.queryBoostPads(minX, maxX, this.padsScratch);
        for (const pad of pads) {
          const cooldownKey = ((racer.racerId & 0xffff) << 16) | (pad.id & 0xffff);
          const lastTick = this.triggeredBoostPads.get(cooldownKey);
          if (lastTick === undefined || this.currentTick - lastTick >= 20) {
            this.triggeredBoostPads.set(cooldownKey, this.currentTick);
            racer.boostTimer = Math.max(racer.boostTimer, BOOST_DURATION_SEC);
            racer.vx = computeHorizontalVelocity(racer, this.baseSpeedX);
            events.push({ kind: 'boostPad', racerId: racer.racerId, boostPadId: pad.id });
          }
        }
      }

      // Coins / Stars (first racer to touch collects it -> restores energy + charges Coin Boost).
      const stars = this.courseIndex.queryStars(minX - 0.8, maxX + 0.8, this.starsScratch);
      for (const star of stars) {
        if (this.collectedStarIds.has(star.id)) {
          continue;
        }
        const centerY = racer.y + RACER_HEIGHT * 0.5;
        const dx = racer.x - star.x;
        const dy = centerY - star.y;
        const hitRadius = star.radius + RACER_HALF_W;
        if (dx * dx + dy * dy <= hitRadius * hitRadius) {
          this.collectedStarIds.add(star.id);
          racer.stars += 1;
          racer.energy = Math.min(1, racer.energy + COIN_ENERGY_GAIN);
          racer.coinBoostProgress += 1;
          events.push({
            kind: 'starCollected',
            racerId: racer.racerId,
            starId: star.id,
            totalStars: racer.stars,
          });
          if (racer.coinBoostProgress >= COINS_PER_BOOST) {
            racer.coinBoostProgress = 0;
            racer.boostTimer = Math.max(racer.boostTimer, COIN_BOOST_DURATION_SEC);
            racer.vx = computeHorizontalVelocity(racer, this.baseSpeedX);
            events.push({
              kind: 'coinBoost',
              racerId: racer.racerId,
              totalStars: racer.stars,
            });
          }
        }
      }
    }

    // 2. Pairwise Stomp checks across active racers (disabled during opening 3s shield).
    if (!openingShieldActive) {
      for (let i = 0; i < this.racers.length; i += 1) {
        const attacker = this.racers[i];
        if (attacker === undefined || attacker.finished || attacker.vy > STOMP_MIN_FALL_VY) {
          continue;
        }
        for (let j = 0; j < this.racers.length; j += 1) {
          if (i === j) {
            continue;
          }
          const victim = this.racers[j];
          if (victim === undefined || victim.finished || victim.invulnTimer > 0) {
            continue;
          }
          const horizontalOverlap = Math.abs(attacker.x - victim.x) <= RACER_HALF_W * 1.8;
          const headLow = victim.y + RACER_HEIGHT * 0.55;
          const headHigh = victim.y + RACER_HEIGHT * 1.15;
          if (horizontalOverlap && attacker.y >= headLow && attacker.y <= headHigh) {
            attacker.y = victim.y + RACER_HEIGHT;
            attacker.vy = STOMP_BOUNCE_VY;
            attacker.stomps += 1;
            victim.stompSlowTimer = STOMP_SLOW_DURATION_SEC;
            victim.invulnTimer = STOMP_INVULN_DURATION_SEC;
            victim.boostTimer = 0;
            victim.vx = computeHorizontalVelocity(victim, this.baseSpeedX);
            events.push({
              kind: 'stomp',
              attackerRacerId: attacker.racerId,
              victimRacerId: victim.racerId,
            });
            break;
          }
        }
      }
    }

    // 3. Finish line checks (ordered by progress for fair tie-breaking).
    this.finishersScratch.length = 0;
    for (let i = 0; i < this.racers.length; i += 1) {
      const r = this.racers[i];
      if (r !== undefined && !r.finished && r.x >= this.course.lengthM) {
        this.finishersScratch.push(r);
      }
    }
    if (this.finishersScratch.length > 1) {
      this.finishersScratch.sort((a, b) => b.x - a.x || a.racerId - b.racerId);
    }

    for (let i = 0; i < this.finishersScratch.length; i += 1) {
      const finisher = this.finishersScratch[i];
      if (finisher === undefined) {
        continue;
      }
      this.finishedCount += 1;
      finisher.finished = true;
      finisher.x = this.course.lengthM;
      finisher.vx = 0;
      finisher.vy = 0;
      finisher.jetting = false;
      finisher.finishTimeMs = this.currentElapsedMs;
      finisher.rank = this.finishedCount;
      events.push({
        kind: 'racerFinished',
        racerId: finisher.racerId,
        rank: finisher.rank,
        finishTimeMs: finisher.finishTimeMs,
      });
    }

    return events;
  }

  public toSnapshot(): MatchSnapshotMessage {
    const racers: RacerSnapshot[] = this.racers.map((r) => ({
      racerId: r.racerId,
      lastProcessedInputSeq: r.lastProcessedInputSeq,
      x: r.x,
      y: r.y,
      vx: r.vx,
      vy: r.vy,
      energy: r.energy,
      stars: r.stars,
      flags: computeRacerFlags(r),
    }));

    return {
      kind: 'matchSnapshot',
      serverTick: this.currentTick,
      elapsedMs: this.currentElapsedMs,
      racers,
    };
  }

  public computeResults(): MatchResultEntry[] {
    const ordered = [...this.racers].sort((a, b) => {
      if (a.finished && b.finished) {
        return a.rank - b.rank;
      }
      if (a.finished !== b.finished) {
        return a.finished ? -1 : 1;
      }
      return b.x - a.x || a.racerId - b.racerId;
    });

    return ordered.map((racer, idx) => {
      const rank = racer.finished ? racer.rank : idx + 1;
      return {
        racerId: racer.racerId,
        characterId: racer.characterId,
        isBot: racer.isBot,
        nickname: racer.nickname,
        rank,
        finishTimeMs: racer.finished ? racer.finishTimeMs : this.currentElapsedMs,
        stars: racer.stars,
        score: computeRacerScore(rank, racer.stars, racer.stomps, racer.hazardHits, racer.finished),
        stomps: racer.stomps,
        hazardHits: racer.hazardHits,
      };
    });
  }
}
