import type { CourseIndex } from '../course/course-index.js';
import type { HazardEntity, StarEntity } from '../course/types.js';
import { SeededRng } from '../rng/seeded-rng.js';
import type { RacerState } from '../simulation/types.js';

interface BotProfile {
  readonly preferredLowAltitude: number;
  readonly lookaheadM: number;
  readonly hopThreshold: number;
  readonly starGreed: number;
}

/**
 * Deterministic server-side AI controller tuned for readable 28 m/s arcade physics.
 */
export class BotController {
  private readonly rng: SeededRng;
  private readonly profiles = new Map<number, BotProfile>();
  private readonly hazardsScratch: HazardEntity[] = [];
  private readonly starsScratch: StarEntity[] = [];

  public constructor(seed: number) {
    this.rng = new SeededRng(seed);
  }

  private getProfile(racerId: number): BotProfile {
    const existing = this.profiles.get(racerId);
    if (existing !== undefined) {
      return existing;
    }
    const profile: BotProfile = {
      preferredLowAltitude: this.rng.nextRange(0.2, 1.2),
      lookaheadM: this.rng.nextRange(22, 38),
      hopThreshold: this.rng.nextRange(0.08, 0.2),
      starGreed: this.rng.nextRange(0.45, 0.9),
    };
    this.profiles.set(racerId, profile);
    return profile;
  }

  public decideJetpack(racer: RacerState, courseIndex: CourseIndex): boolean {
    if (racer.finished || racer.knockbackTimer > 0 || racer.energy <= 0.05) {
      return false;
    }

    const profile = this.getProfile(racer.racerId);
    const hazards = courseIndex.queryHazards(
      racer.x - 0.5,
      racer.x + profile.lookaheadM,
      this.hazardsScratch,
    );
    const upcomingHazard = hazards[0];

    if (upcomingHazard !== undefined) {
      if (upcomingHazard.kind === 'groundBarrier') {
        const distToHazard = upcomingHazard.x - racer.x;
        const clearance = distToHazard < 8 ? 2.1 : 1.7;
        const targetY = upcomingHazard.height + clearance;
        return racer.y < targetY;
      }
      // Stay comfortably beneath aerial lasers.
      return racer.y < 1.0 && racer.vy < -3 && racer.energy > 0.45;
    }

    // Reserve energy if another ground pipe is approaching soon so the bot never runs dry in front of it.
    const distantHazards = courseIndex.queryHazards(
      racer.x + profile.lookaheadM,
      racer.x + profile.lookaheadM + 18,
      this.hazardsScratch,
    );
    const hasUpcomingPipe = distantHazards.some((h) => h.kind === 'groundBarrier');
    if (hasUpcomingPipe && racer.energy < 0.45) {
      return false;
    }

    const stars = courseIndex.queryStars(racer.x + 2, racer.x + 18, this.starsScratch);
    const targetStar = stars[0];
    if (
      targetStar !== undefined &&
      targetStar.y > racer.y + 1.2 &&
      racer.energy > 0.25 &&
      this.rng.nextFloat() < profile.starGreed
    ) {
      return true;
    }

    if (racer.y < profile.preferredLowAltitude && racer.energy > 0.72) {
      return this.rng.nextFloat() < profile.hopThreshold;
    }

    return false;
  }
}
