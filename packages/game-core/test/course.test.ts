import { describe, expect, it } from 'vitest';
import {
  CEILING_Y,
  CourseIndex,
  SAFE_FINISH_ZONE_M,
  SAFE_START_ZONE_M,
  SeededRng,
  generateCourse,
} from '../src/index.js';

describe('SeededRng & Course generation', () => {
  it('generates identical Course layouts for the same seed and differs across seeds', () => {
    const first = generateCourse(20261224, 1400);
    const second = generateCourse(20261224, 1400);
    const other = generateCourse(99999, 1400);

    expect(first).toEqual(second);
    expect(first.hazards).not.toEqual(other.hazards);
    expect(first.stars.length).toBeGreaterThanOrEqual(70);
  });

  it('keeps start/finish zones safe and leaves >= 4 m vertical clearance at every hazard', () => {
    const course = generateCourse(42, 1400);

    for (const hazard of course.hazards) {
      expect(hazard.x).toBeGreaterThanOrEqual(SAFE_START_ZONE_M);
      expect(hazard.x + hazard.width).toBeLessThanOrEqual(course.lengthM - SAFE_FINISH_ZONE_M);

      if (hazard.kind === 'groundBarrier') {
        const topClearance = CEILING_Y - hazard.height;
        expect(topClearance).toBeGreaterThanOrEqual(4);
      } else {
        const bottomClearance = hazard.y;
        expect(bottomClearance).toBeGreaterThanOrEqual(4);
      }
    }
  });

  it('matches linear scan results in CourseIndex O(log N) range queries', () => {
    const course = generateCourse(1337, 1400);
    const index = new CourseIndex(course);
    const rng = new SeededRng(7);

    for (let i = 0; i < 40; i += 1) {
      const minX = rng.nextRange(-50, 1450);
      const maxX = minX + rng.nextRange(5, 220);

      const expectedHazards = course.hazards.filter((h) => h.x + h.width >= minX && h.x <= maxX);
      const expectedPads = course.boostPads.filter((b) => b.x + b.width >= minX && b.x <= maxX);
      const expectedStars = course.stars.filter(
        (s) => s.x + s.radius >= minX && s.x - s.radius <= maxX,
      );

      expect(index.queryHazards(minX, maxX)).toEqual(expectedHazards);
      expect(index.queryBoostPads(minX, maxX)).toEqual(expectedPads);
      expect(index.queryStars(minX, maxX)).toEqual(expectedStars);
    }
  });
});
