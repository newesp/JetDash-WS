import {
  CEILING_Y,
  DEFAULT_COURSE_LENGTH_M,
  SAFE_FINISH_ZONE_M,
  SAFE_START_ZONE_M,
} from '../constants.js';
import { SeededRng } from '../rng/seeded-rng.js';
import type { BoostPadEntity, CourseLayout, HazardEntity, StarEntity } from './types.js';

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Generates a deterministic, guaranteed-passable Course from a 32-bit seed.
 * Each chunk spawns at most one Hazard (groundBarrier OR aerialLaser) so vertical
 * clearance is always >= 4 m.
 */
export function generateCourse(seed: number, lengthM = DEFAULT_COURSE_LENGTH_M): CourseLayout {
  const normalizedSeed = seed >>> 0;
  const rng = new SeededRng(normalizedSeed);
  const hazards: HazardEntity[] = [];
  const boostPads: BoostPadEntity[] = [];
  const stars: StarEntity[] = [];

  let hazardId = 1;
  let boostPadId = 1;
  let starId = 1;

  const endZoneStart = Math.max(SAFE_START_ZONE_M, lengthM - SAFE_FINISH_ZONE_M);
  let cursorX = SAFE_START_ZONE_M;
  let chunkIndex = 0;

  while (cursorX < endZoneStart) {
    const chunkGap = rng.nextRange(65, 95);
    const hazardX = round2(cursorX + rng.nextRange(10, 22));

    if (hazardX + 10 < endZoneStart) {
      const isGround = chunkIndex % 2 === 0 ? rng.nextFloat() < 0.65 : rng.nextFloat() < 0.35;
      if (isGround) {
        const height = round2(rng.nextRange(3.2, 4.2));
        hazards.push({
          id: hazardId,
          kind: 'groundBarrier',
          x: hazardX,
          y: 0,
          width: 2.2,
          height,
        });
        hazardId += 1;

        // Place a guiding 3-star arc over the ground barrier.
        if (rng.nextFloat() < 0.72) {
          const arcBaseY = Math.min(CEILING_Y - 2.5, height + 2.2);
          for (let i = -1; i <= 1; i += 1) {
            stars.push({
              id: starId,
              x: round2(hazardX + 1.1 + i * 6.5),
              y: round2(arcBaseY + (i === 0 ? 1.1 : 0)),
              radius: 0.8,
            });
            starId += 1;
          }
        }
      } else {
        const y = round2(rng.nextRange(5.5, 7.2));
        const height = round2(Math.min(CEILING_Y - y, rng.nextRange(4.2, 5.0)));
        hazards.push({
          id: hazardId,
          kind: 'aerialLaser',
          x: hazardX,
          y,
          width: 1.6,
          height,
        });
        hazardId += 1;

        // Place a low reward star line safely under the aerial laser.
        if (rng.nextFloat() < 0.68) {
          for (let i = -1; i <= 1; i += 1) {
            stars.push({
              id: starId,
              x: round2(hazardX + 0.8 + i * 6.5),
              y: 1.6,
              radius: 0.8,
            });
            starId += 1;
          }
        }
      }

      // Periodically place a Boost Pad in the clear lane after a hazard.
      const padX = round2(hazardX + rng.nextRange(18, 28));
      if (chunkIndex % 3 === 1 && padX + 8 < cursorX + chunkGap && padX + 8 < endZoneStart) {
        boostPads.push({
          id: boostPadId,
          x: padX,
          width: 6.0,
        });
        boostPadId += 1;
      }
    }

    cursorX += chunkGap;
    chunkIndex += 1;
  }

  return {
    seed: normalizedSeed,
    lengthM,
    hazards,
    boostPads,
    stars,
  };
}
