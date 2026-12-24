import {
  CEILING_Y,
  DEFAULT_COURSE_LENGTH_M,
  SAFE_FINISH_ZONE_M,
  SAFE_START_ZONE_M,
  STAR_DEFAULT_RADIUS,
} from '../constants.js';
import { SeededRng } from '../rng/seeded-rng.js';
import type { BoostPadEntity, CourseLayout, HazardEntity, StarEntity } from './types.js';

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Generates a deterministic, varied, guaranteed-passable Course from a 32-bit seed
 * using 6 arcade set-piece patterns with generous Star ribbons and clear flight lines.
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

  const addStar = (x: number, y: number): void => {
    if (x < 22 || x > lengthM - 25) {
      return;
    }
    const clampedY = round2(Math.max(1.2, Math.min(CEILING_Y - 1.6, y)));
    stars.push({
      id: starId,
      x: round2(x),
      y: clampedY,
      radius: STAR_DEFAULT_RADIUS,
    });
    starId += 1;
  };

  const addGroundBarrier = (x: number, height: number, width = 2.0): void => {
    if (x < SAFE_START_ZONE_M || x + width > endZoneStart) {
      return;
    }
    hazards.push({
      id: hazardId,
      kind: 'groundBarrier',
      x: round2(x),
      y: 0,
      width,
      height: round2(Math.min(4.0, Math.max(2.0, height))),
    });
    hazardId += 1;
  };

  const addAerialLaser = (x: number, y: number, height: number, width = 1.5): void => {
    if (x < SAFE_START_ZONE_M || x + width > endZoneStart) {
      return;
    }
    const safeY = round2(Math.max(4.6, y));
    const safeH = round2(Math.min(CEILING_Y - safeY, Math.max(3.2, height)));
    hazards.push({
      id: hazardId,
      kind: 'aerialLaser',
      x: round2(x),
      y: safeY,
      width,
      height: safeH,
    });
    hazardId += 1;
  };

  const addBoostPad = (x: number, width = 6.5): void => {
    if (x < 25 || x + width > endZoneStart) {
      return;
    }
    boostPads.push({ id: boostPadId, x: round2(x), width });
    boostPadId += 1;
  };

  // Warmup welcome ribbon of 5 golden stars right after launch!
  for (let i = 0; i < 5; i += 1) {
    addStar(24 + i * 5.2, 1.8 + Math.sin((i / 4) * Math.PI) * 2.2);
  }

  let cursorX = SAFE_START_ZONE_M;
  let lastPattern = -1;

  while (cursorX < endZoneStart - 16) {
    // Pick a varied set-piece pattern without immediately repeating the previous one.
    let pattern = rng.nextInt(0, 6);
    if (pattern === lastPattern) {
      pattern = (pattern + 1) % 6;
    }
    lastPattern = pattern;

    switch (pattern) {
      case 0: {
        // Pattern 1: Classic Hurdle + 6-Star Rainbow Arc
        const bx = cursorX + 12;
        const h = rng.nextRange(2.7, 3.5);
        addGroundBarrier(bx, h, 2.0);
        for (let i = 0; i < 6; i += 1) {
          const t = i / 5;
          const sx = bx - 10 + i * 4.5;
          const sy = 2.0 + Math.sin(t * Math.PI) * (h + 2.6);
          addStar(sx, sy);
        }
        cursorX += rng.nextRange(38, 46);
        break;
      }

      case 1: {
        // Pattern 2: Laser Tunnel + Boost Pad + 7-Star Ground Sprint
        const lx1 = cursorX + 10;
        const lx2 = cursorX + 26;
        addAerialLaser(lx1, 5.2, 4.4);
        addAerialLaser(lx2, 5.4, 4.2);
        addBoostPad(cursorX + 15, 7.0);
        for (let i = 0; i < 7; i += 1) {
          addStar(cursorX + 6 + i * 4.2, 1.5);
        }
        cursorX += rng.nextRange(48, 56);
        break;
      }

      case 2: {
        // Pattern 3: Slalom Rhythm Wave (Ground -> Laser -> Ground) + 9-Star Sine Ribbon
        const gx1 = cursorX + 8;
        const lx = cursorX + 28;
        const gx2 = cursorX + 48;
        addGroundBarrier(gx1, 2.8, 1.9);
        addAerialLaser(lx, 5.2, 4.5);
        addGroundBarrier(gx2, 3.1, 1.9);
        for (let i = 0; i < 9; i += 1) {
          const sx = cursorX + 4 + i * 5.8;
          const phase = (i / 8) * Math.PI * 2;
          const sy = 4.2 + Math.cos(phase) * 2.5;
          addStar(sx, sy);
        }
        cursorX += rng.nextRange(64, 72);
        break;
      }

      case 3: {
        // Pattern 4: Risk/Reward Sky Highway (Low safe stars vs High 9-Star Jackpot)
        const bx = cursorX + 18;
        addGroundBarrier(bx, 3.3, 2.2);
        // Safe low entry/exit stars
        addStar(cursorX + 6, 1.6);
        addStar(cursorX + 10.5, 1.6);
        addStar(cursorX + 30, 1.6);
        // High sky-lane jackpot ribbon!
        for (let i = 0; i < 8; i += 1) {
          addStar(cursorX + 8 + i * 3.8, 7.4 + (i % 2 === 0 ? 0.5 : 0));
        }
        cursorX += rng.nextRange(46, 54);
        break;
      }

      case 4: {
        // Pattern 5: Boost Launchpad + High Parabola Over Twin Hurdles
        addBoostPad(cursorX + 4, 6.5);
        addGroundBarrier(cursorX + 20, 2.6, 1.9);
        addGroundBarrier(cursorX + 32, 3.2, 1.9);
        for (let i = 0; i < 7; i += 1) {
          const t = i / 6;
          const sx = cursorX + 14 + i * 4.4;
          const sy = 2.8 + Math.sin(t * Math.PI) * 5.4;
          addStar(sx, sy);
        }
        cursorX += rng.nextRange(52, 60);
        break;
      }

      default: {
        // Pattern 6: Ascending Staircase Hurdles + Stepping Stars
        const gx1 = cursorX + 10;
        const gx2 = cursorX + 32;
        addGroundBarrier(gx1, 2.2, 1.8);
        addGroundBarrier(gx2, 3.4, 2.0);
        for (let i = 0; i < 6; i += 1) {
          const sx = cursorX + 7 + i * 5.6;
          const sy = 3.6 + i * 0.65;
          addStar(sx, sy);
        }
        cursorX += rng.nextRange(50, 58);
        break;
      }
    }
  }

  // Final sprint celebration boost + 5 stars leading to the finish line!
  if (lengthM > 200) {
    addBoostPad(endZoneStart - 12, 7.0);
    for (let i = 0; i < 5; i += 1) {
      addStar(endZoneStart + 8 + i * 7.0, 2.2 + (i % 2) * 1.4);
    }
  }

  hazards.sort((a, b) => a.x - b.x);
  boostPads.sort((a, b) => a.x - b.x);
  stars.sort((a, b) => a.x - b.x);

  return {
    seed: normalizedSeed,
    lengthM,
    hazards,
    boostPads,
    stars,
  };
}
