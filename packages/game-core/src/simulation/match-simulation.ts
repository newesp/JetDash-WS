import {
  MatchEventType,
  RacerFlag,
  type MatchEventMessage,
  type MatchResultEntry,
  type MatchSnapshotMessage,
  type RacerSnapshot,
} from '@jetdash/protocol';
import {
  BASE_SPEED_X,
  BOOST_DURATION_SEC,
  BOOST_SPEED_MULTIPLIER,
  CEILING_Y,
  DEFAULT_COURSE_LENGTH_M,
  ENERGY_DRAIN_PER_SEC,
  ENERGY_REGEN_AIR_PER_SEC,
  ENERGY_REGEN_GROUND_PER_SEC,
  FIXED_DT,
  FIXED_DT_MS,
  GRAVITY,
  GROUND_Y,
  HAZARD_HITBOX_MARGIN,
  INVULNERABLE_DURATION_SEC,
  JETPACK_ACCEL,
  MAX_VY,
  MIN_VY,
  RACER_HALF_W,
  RACER_HEIGHT,
  RANK_BONUSES,
  STAR_SCORE_VALUE,
  STOMP_BOUNCE_VY,
  STOMP_INVULN_DURATION_SEC,
  STOMP_MIN_FALL_VY,
  STOMP_SLOW_DURATION_SEC,
  STOMP_VICTIM_SLOW_MULTIPLIER,
  STUN_DURATION_SEC,
  STUN_SPEED_MULTIPLIER,
  TAKEOFF_IMPULSE_VY,
} from '../constants.js';
import { generateCourse } from '../course/course-generator.js';
import { CourseIndex } from '../course/course-index.js';
import type { BoostPadEntity, CourseLayout, HazardEntity, StarEntity } from '../course/types.js';
import type { RacerInput, RacerSetup, RacerState, SimulationEvent } from './types.js';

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
  return flags;
}

export function computeRacerScore(rank: number, stars: number): number {
  const rankBonus = RANK_BONUSES[rank - 1] ?? 100;
  return rankBonus + stars * STAR_SCORE_VALUE;
}

function computeHorizontalVelocity(racer: RacerState): number {
  let speedMultiplier = 1;
  if (racer.boostTimer > 0) {
    speedMultiplier *= BOOST_SPEED_MULTIPLIER;
  }
  if (racer.stunTimer > 0) {
    speedMultiplier *= STUN_SPEED_MULTIPLIER;
  } else if (racer.stompSlowTimer > 0) {
    speedMultiplier *= STOMP_VICTIM_SLOW_MULTIPLIER;
  }
  return BASE_SPEED_X * speedMultiplier;
}

/**
 * Pure deterministic per-racer kinematics step shared between server authority
 * and client-side input prediction.
 */
export function stepRacerKinematics(racer: RacerState, jetpackHeld: boolean, dt: number): void {
  if (racer.finished) {
    racer.jetting = false;
    racer.vx = 0;
    racer.vy = 0;
    return;
  }

  racer.boostTimer = Math.max(0, racer.boostTimer - dt);
  racer.stunTimer = Math.max(0, racer.stunTimer - dt);
  racer.invulnTimer = Math.max(0, racer.invulnTimer - dt);
  racer.stompSlowTimer = Math.max(0, racer.stompSlowTimer - dt);

  const canThrust = jetpackHeld && racer.energy > 0 && racer.stunTimer <= 0;
  racer.jetting = canThrust;

  if (canThrust) {
    if (racer.y <= GROUND_Y + 0.08 && racer.vy < TAKEOFF_IMPULSE_VY) {
      // Snappy arcade jump impulse on takeoff so players immediately clear oncoming hurdles.
      racer.vy = TAKEOFF_IMPULSE_VY;
    } else {
      racer.vy += (JETPACK_ACCEL - GRAVITY) * dt;
    }
    racer.energy = Math.max(0, racer.energy - ENERGY_DRAIN_PER_SEC * dt);
  } else {
    racer.vy -= GRAVITY * dt;
    if (!jetpackHeld) {
      const regenRate =
        racer.y <= GROUND_Y + 0.01 ? ENERGY_REGEN_GROUND_PER_SEC : ENERGY_REGEN_AIR_PER_SEC;
      racer.energy = Math.min(1, racer.energy + regenRate * dt);
    }
  }

  racer.vy = clamp(racer.vy, MIN_VY, MAX_VY);
  racer.y += racer.vy * dt;

  if (racer.y <= GROUND_Y) {
    racer.y = GROUND_Y;
    if (racer.vy < 0) {
      racer.vy = 0;
    }
  } else if (racer.y + RACER_HEIGHT > CEILING_Y) {
    racer.y = CEILING_Y - RACER_HEIGHT;
    if (racer.vy > 0) {
      racer.vy = 0;
    }
  }

  racer.vx = computeHorizontalVelocity(racer);
  racer.x += racer.vx * dt;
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
        value: 0,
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
  readonly racers: readonly RacerSetup[];
}

export class MatchSimulation {
  public readonly course: CourseLayout;
  public readonly courseIndex: CourseIndex;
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
        vx: BASE_SPEED_X,
        vy: 0,
        energy: 1,
        stars: 0,
        jetting: false,
        boostTimer: 0,
        stunTimer: 0,
        invulnTimer: 0,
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

  public getRacer(racerId: number): RacerState | undefined {
    return this.racersById.get(racerId);
  }

  public step(inputs: ReadonlyMap<number, RacerInput>): SimulationEvent[] {
    const events: SimulationEvent[] = [];
    this.currentTick += 1;
    this.currentElapsedMs += FIXED_DT_MS;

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

      stepRacerKinematics(racer, jetpackHeld, FIXED_DT);

      const minX = racer.x - RACER_HALF_W;
      const maxX = racer.x + RACER_HALF_W;

      // Boost pads (only trigger near ground).
      if (racer.y <= GROUND_Y + 0.8) {
        const pads = this.courseIndex.queryBoostPads(minX, maxX, this.padsScratch);
        for (const pad of pads) {
          const cooldownKey = ((racer.racerId & 0xffff) << 16) | (pad.id & 0xffff);
          const lastTick = this.triggeredBoostPads.get(cooldownKey);
          if (lastTick === undefined || this.currentTick - lastTick >= 20) {
            this.triggeredBoostPads.set(cooldownKey, this.currentTick);
            racer.boostTimer = Math.max(racer.boostTimer, BOOST_DURATION_SEC);
            racer.vx = computeHorizontalVelocity(racer);
            events.push({ kind: 'boostPad', racerId: racer.racerId, boostPadId: pad.id });
          }
        }
      }

      // Hazards (respect invulnerability frames + arcade-forgiving inset margin).
      if (racer.invulnTimer <= 0) {
        const hMinX = minX + HAZARD_HITBOX_MARGIN;
        const hMaxX = maxX - HAZARD_HITBOX_MARGIN;
        const hazards = this.courseIndex.queryHazards(hMinX, hMaxX, this.hazardsScratch);
        for (const hazard of hazards) {
          const overlapsX =
            hMaxX > hazard.x + HAZARD_HITBOX_MARGIN &&
            hMinX < hazard.x + hazard.width - HAZARD_HITBOX_MARGIN;
          const overlapsY =
            racer.y + HAZARD_HITBOX_MARGIN < hazard.y + hazard.height - HAZARD_HITBOX_MARGIN &&
            racer.y + RACER_HEIGHT - HAZARD_HITBOX_MARGIN > hazard.y + HAZARD_HITBOX_MARGIN;
          if (overlapsX && overlapsY) {
            racer.stunTimer = STUN_DURATION_SEC;
            racer.invulnTimer = INVULNERABLE_DURATION_SEC;
            racer.boostTimer = 0;
            racer.vx = computeHorizontalVelocity(racer);
            events.push({ kind: 'hazardHit', racerId: racer.racerId, hazardId: hazard.id });
            break;
          }
        }
      }

      // Stars (first racer to touch collects it).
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
          events.push({
            kind: 'starCollected',
            racerId: racer.racerId,
            starId: star.id,
            totalStars: racer.stars,
          });
        }
      }
    }

    // 2. Pairwise Stomp checks across active racers.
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
          victim.stompSlowTimer = STOMP_SLOW_DURATION_SEC;
          victim.invulnTimer = STOMP_INVULN_DURATION_SEC;
          victim.boostTimer = 0;
          victim.vx = computeHorizontalVelocity(victim);
          events.push({
            kind: 'stomp',
            attackerRacerId: attacker.racerId,
            victimRacerId: victim.racerId,
          });
          break;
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
        score: computeRacerScore(rank, racer.stars),
      };
    });
  }
}
