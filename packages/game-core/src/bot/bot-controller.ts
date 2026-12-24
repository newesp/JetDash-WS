import type { CourseIndex } from '../course/course-index.js';
import { SeededRng } from '../rng/seeded-rng.js';
import type { RacerState } from '../simulation/types.js';

interface BotProfile {
  readonly preferredLowAltitude: number;
  readonly lookaheadM: number;
  readonly hopThreshold: number;
}

/**
 * Deterministic server-side AI controller that backfills empty Match slots and
 * gracefully takes over disconnected human Racers after the grace period.
 */
export class BotController {
  private readonly rng: SeededRng;
  private readonly profiles = new Map<number, BotProfile>();

  public constructor(seed: number) {
    this.rng = new SeededRng(seed);
  }

  private getProfile(racerId: number): BotProfile {
    const existing = this.profiles.get(racerId);
    if (existing !== undefined) {
      return existing;
    }
    const profile: BotProfile = {
      preferredLowAltitude: this.rng.nextRange(0.2, 1.4),
      lookaheadM: this.rng.nextRange(55, 95),
      hopThreshold: this.rng.nextRange(0.12, 0.25),
    };
    this.profiles.set(racerId, profile);
    return profile;
  }

  public decideJetpack(racer: RacerState, courseIndex: CourseIndex): boolean {
    if (racer.finished || racer.stunTimer > 0 || racer.energy <= 0.05) {
      return false;
    }

    const profile = this.getProfile(racer.racerId);
    const hazards = courseIndex.queryHazards(racer.x + 2, racer.x + profile.lookaheadM);
    const upcomingHazard = hazards[0];

    if (upcomingHazard !== undefined) {
      if (upcomingHazard.kind === 'groundBarrier') {
        const targetY = upcomingHazard.height + 1.6;
        return racer.y < targetY;
      }
      // Stay safely under aerial lasers.
      return racer.y < 1.2 && racer.vy < -2 && racer.energy > 0.4;
    }

    const stars = courseIndex.queryStars(racer.x + 3, racer.x + 28);
    const targetStar = stars[0];
    if (targetStar !== undefined && targetStar.y > racer.y + 1.4 && racer.energy > 0.25) {
      return true;
    }

    if (racer.y < profile.preferredLowAltitude && racer.energy > 0.65) {
      return this.rng.nextFloat() < profile.hopThreshold;
    }

    return false;
  }
}
