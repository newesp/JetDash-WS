import { RacerFlag, type RacerSnapshot } from '@jetdash/protocol';
import {
  BASE_SPEED_X,
  BOOST_DURATION_SEC,
  FIXED_DT,
  INVULNERABLE_DURATION_SEC,
  KNOCKBACK_DURATION_SEC,
  START_INVULNERABLE_DURATION_SEC,
  STUN_DURATION_SEC,
} from '../constants.js';
import type { CourseIndex } from '../course/course-index.js';
import type { HazardEntity } from '../course/types.js';
import { stepRacerKinematics } from '../simulation/match-simulation.js';
import type { RacerInput, RacerState } from '../simulation/types.js';

export interface PredictedRacerPose {
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly energy: number;
  readonly jetting: boolean;
}

interface MutablePredictedRacerPose {
  x: number;
  y: number;
  vx: number;
  vy: number;
  energy: number;
  jetting: boolean;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function copyState(src: RacerState, dst: RacerState): void {
  dst.isBot = src.isBot;
  dst.nickname = src.nickname;
  dst.x = src.x;
  dst.y = src.y;
  dst.vx = src.vx;
  dst.vy = src.vy;
  dst.energy = src.energy;
  dst.stars = src.stars;
  dst.coinBoostProgress = src.coinBoostProgress;
  dst.stomps = src.stomps;
  dst.hazardHits = src.hazardHits;
  dst.lastHitHazardId = src.lastHitHazardId;
  dst.sameHazardHitCount = src.sameHazardHitCount;
  dst.jetting = src.jetting;
  dst.onSurface = src.onSurface;
  dst.boostTimer = src.boostTimer;
  dst.stunTimer = src.stunTimer;
  dst.knockbackTimer = src.knockbackTimer;
  dst.invulnTimer = src.invulnTimer;
  dst.stompSlowTimer = src.stompSlowTimer;
  dst.finished = src.finished;
  dst.finishTimeMs = src.finishTimeMs;
  dst.rank = src.rank;
  dst.lastProcessedInputSeq = src.lastProcessedInputSeq;
}

/**
 * Client-side prediction, server reconciliation, fixed-timestep render interpolation,
 * and exponential visual error smoothing (eliminates 20 Hz stair-stepping and snap jitter).
 */
export class ClientPredictor {
  private readonly pendingInputs: RacerInput[] = [];
  private readonly prevState: RacerState;
  private readonly state: RacerState;
  private readonly poseScratch: MutablePredictedRacerPose;
  private readonly renderPoseScratch: MutablePredictedRacerPose;
  private readonly baseSpeedX: number;
  private readonly courseIndex: CourseIndex | undefined;
  private readonly hazardsScratch: HazardEntity[] = [];
  private elapsedSec = 0;
  private visualOffsetX = 0;
  private visualOffsetY = 0;

  public constructor(
    initialState: RacerState,
    baseSpeedX = BASE_SPEED_X,
    courseIndex?: CourseIndex,
  ) {
    this.baseSpeedX = baseSpeedX;
    this.courseIndex = courseIndex;
    this.state = { ...initialState };
    this.prevState = { ...initialState };
    this.poseScratch = {
      x: initialState.x,
      y: initialState.y,
      vx: initialState.vx,
      vy: initialState.vy,
      energy: initialState.energy,
      jetting: initialState.jetting,
    };
    this.renderPoseScratch = { ...this.poseScratch };
  }

  public get pendingInputCount(): number {
    return this.pendingInputs.length;
  }

  public get openingShieldRemainingSec(): number {
    return Math.max(0, START_INVULNERABLE_DURATION_SEC - this.elapsedSec);
  }

  public get pose(): PredictedRacerPose {
    this.poseScratch.x = this.state.x;
    this.poseScratch.y = this.state.y;
    this.poseScratch.vx = this.state.vx;
    this.poseScratch.vy = this.state.vy;
    this.poseScratch.energy = this.state.energy;
    this.poseScratch.jetting = this.state.jetting;
    return this.poseScratch;
  }

  public applyInput(input: RacerInput, dt = FIXED_DT): PredictedRacerPose {
    copyState(this.state, this.prevState);
    this.pendingInputs.push(input);
    this.elapsedSec += dt;
    this.state.lastProcessedInputSeq = input.inputSeq;
    stepRacerKinematics(
      this.state,
      input.jetpackHeld,
      dt,
      this.baseSpeedX,
      this.courseIndex,
      this.hazardsScratch,
      this.elapsedSec <= START_INVULNERABLE_DURATION_SEC,
    );
    return this.pose;
  }

  public reconcile(
    authoritative: RacerSnapshot,
    dt = FIXED_DT,
    snapshotElapsedMs?: number,
  ): PredictedRacerPose {
    const oldX = this.state.x;
    const oldY = this.state.y;

    // Discard inputs already processed by the server.
    let ackCount = 0;
    while (ackCount < this.pendingInputs.length) {
      const head = this.pendingInputs[ackCount];
      if (head === undefined || head.inputSeq > authoritative.lastProcessedInputSeq) {
        break;
      }
      ackCount += 1;
    }
    if (ackCount > 0) {
      this.pendingInputs.splice(0, ackCount);
    }

    if (snapshotElapsedMs !== undefined) {
      this.elapsedSec = Math.max(0, snapshotElapsedMs / 1000);
    }

    this.state.x = authoritative.x;
    this.state.y = authoritative.y;
    this.state.vx = authoritative.vx;
    this.state.vy = authoritative.vy;
    this.state.energy = authoritative.energy;
    this.state.stars = authoritative.stars;
    this.state.lastProcessedInputSeq = authoritative.lastProcessedInputSeq;
    this.state.jetting = (authoritative.flags & RacerFlag.JETTING) !== 0;
    this.state.finished = (authoritative.flags & RacerFlag.FINISHED) !== 0;

    // Mirror active speed & knockback modifiers so replayed inputs match server speed.
    const isBoosted = (authoritative.flags & RacerFlag.BOOSTED) !== 0;
    const isStunned = (authoritative.flags & RacerFlag.STUNNED) !== 0;
    const isKnockback = (authoritative.flags & RacerFlag.KNOCKBACK) !== 0;
    this.state.boostTimer = isBoosted
      ? Math.max(this.state.boostTimer, BOOST_DURATION_SEC * 0.5)
      : 0;
    this.state.stunTimer = isStunned ? Math.max(this.state.stunTimer, STUN_DURATION_SEC * 0.5) : 0;
    this.state.knockbackTimer = isKnockback
      ? Math.max(this.state.knockbackTimer, KNOCKBACK_DURATION_SEC * 0.5)
      : 0;
    const openingShieldLeft = Math.max(0, START_INVULNERABLE_DURATION_SEC - this.elapsedSec);
    if (isKnockback || isStunned) {
      this.state.invulnTimer = Math.max(
        openingShieldLeft,
        this.state.invulnTimer,
        INVULNERABLE_DURATION_SEC * 0.5,
      );
    } else {
      this.state.invulnTimer = openingShieldLeft;
    }
    this.state.onSurface =
      authoritative.y <= 0.08 || (authoritative.vy === 0 && authoritative.y > 0);

    // Replay remaining unacknowledged inputs deterministically.
    if (this.pendingInputs.length === 0) {
      copyState(this.state, this.prevState);
    } else {
      for (const input of this.pendingInputs) {
        copyState(this.state, this.prevState);
        this.elapsedSec += dt;
        stepRacerKinematics(
          this.state,
          input.jetpackHeld,
          dt,
          this.baseSpeedX,
          this.courseIndex,
          this.hazardsScratch,
          this.elapsedSec <= START_INVULNERABLE_DURATION_SEC,
        );
      }
    }

    // Absorb reconciliation drift smoothly (including high-RTT collision disagreements)
    // instead of hard-snapping backward; only reset on extreme teleports/restarts.
    const dx = oldX - this.state.x;
    const dy = oldY - this.state.y;
    if (Math.abs(dx) < 28 && Math.abs(dy) < 12) {
      this.visualOffsetX = Math.max(-20, Math.min(20, this.visualOffsetX + dx));
      this.visualOffsetY = Math.max(-8, Math.min(8, this.visualOffsetY + dy));
    } else {
      this.visualOffsetX = 0;
      this.visualOffsetY = 0;
    }

    return this.pose;
  }

  /**
   * Produces a butter-smooth 60/120 fps render pose interpolated between the previous
   * and current fixed-timestep ticks, with exponential reconciliation error decay.
   */
  public sampleRenderPose(alpha: number, dt: number): PredictedRacerPose {
    const t = alpha < 0 ? 0 : alpha > 1 ? 1 : alpha;
    const clampedDt = Math.max(0, dt);
    const decayRateX = this.visualOffsetX > 3 ? 7 : 11;
    this.visualOffsetX *= Math.exp(-decayRateX * clampedDt);
    this.visualOffsetY *= Math.exp(-12 * clampedDt);
    if (Math.abs(this.visualOffsetX) < 0.002) {
      this.visualOffsetX = 0;
    }
    if (Math.abs(this.visualOffsetY) < 0.002) {
      this.visualOffsetY = 0;
    }

    this.renderPoseScratch.x = lerp(this.prevState.x, this.state.x, t) + this.visualOffsetX;
    this.renderPoseScratch.y = Math.max(
      0,
      lerp(this.prevState.y, this.state.y, t) + this.visualOffsetY,
    );
    this.renderPoseScratch.vx = this.state.vx;
    this.renderPoseScratch.vy = lerp(this.prevState.vy, this.state.vy, t);
    this.renderPoseScratch.energy = lerp(this.prevState.energy, this.state.energy, t);
    this.renderPoseScratch.jetting = this.state.jetting;
    return this.renderPoseScratch;
  }
}
