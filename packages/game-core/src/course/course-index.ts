import type { BoostPadEntity, CourseLayout, HazardEntity, StarEntity } from './types.js';

interface PositionedSpan {
  readonly x: number;
  readonly width?: number;
  readonly radius?: number;
}

function getRightEdge(item: PositionedSpan): number {
  if (item.width !== undefined) {
    return item.x + item.width;
  }
  return item.x + (item.radius ?? 0);
}

function getLeftEdge(item: PositionedSpan): number {
  return item.radius !== undefined ? item.x - item.radius : item.x;
}

function queryByRange<T extends PositionedSpan>(
  items: readonly T[],
  maxSpan: number,
  minX: number,
  maxX: number,
  out: T[] = [],
): T[] {
  out.length = 0;
  if (items.length === 0 || maxX < minX) {
    return out;
  }

  // Binary search first element whose x could overlap [minX, maxX].
  const searchFloor = minX - maxSpan;
  let lo = 0;
  let hi = items.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    const item = items[mid];
    if (item !== undefined && item.x < searchFloor) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }

  for (let i = lo; i < items.length; i += 1) {
    const item = items[i];
    if (item === undefined) {
      break;
    }
    const left = getLeftEdge(item);
    if (left > maxX) {
      break;
    }
    if (getRightEdge(item) >= minX) {
      out.push(item);
    }
  }
  return out;
}

/**
 * Spatial index over sorted Course entities supporting O(log N + K) range queries
 * for both authoritative collision checks and client viewport culling.
 */
export class CourseIndex {
  public readonly layout: CourseLayout;
  private readonly maxHazardSpan: number;
  private readonly maxBoostPadSpan: number;
  private readonly maxStarSpan: number;

  public constructor(layout: CourseLayout) {
    this.layout = layout;
    this.maxHazardSpan = layout.hazards.reduce((acc, h) => Math.max(acc, h.width), 0);
    this.maxBoostPadSpan = layout.boostPads.reduce((acc, b) => Math.max(acc, b.width), 0);
    this.maxStarSpan = layout.stars.reduce((acc, s) => Math.max(acc, s.radius), 0);
  }

  public queryHazards(minX: number, maxX: number, out: HazardEntity[] = []): HazardEntity[] {
    return queryByRange(this.layout.hazards, this.maxHazardSpan, minX, maxX, out);
  }

  public queryBoostPads(minX: number, maxX: number, out: BoostPadEntity[] = []): BoostPadEntity[] {
    return queryByRange(this.layout.boostPads, this.maxBoostPadSpan, minX, maxX, out);
  }

  public queryStars(minX: number, maxX: number, out: StarEntity[] = []): StarEntity[] {
    return queryByRange(this.layout.stars, this.maxStarSpan, minX, maxX, out);
  }
}
