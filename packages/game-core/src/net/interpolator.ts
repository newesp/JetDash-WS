import type { MatchSnapshotMessage, RacerSnapshot } from '@jetdash/protocol';

interface TimedSnapshot {
  readonly receivedAtMs: number;
  readonly snapshot: MatchSnapshotMessage;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Buffers authoritative snapshots and produces smooth interpolated poses
 * for remote Racers slightly behind real time.
 */
export class SnapshotInterpolator {
  private readonly buffer: TimedSnapshot[] = [];
  private readonly maxBufferSize: number;
  private readonly interpolationDelayMs: number;

  public constructor(interpolationDelayMs = 100, maxBufferSize = 16) {
    this.interpolationDelayMs = interpolationDelayMs;
    this.maxBufferSize = maxBufferSize;
  }

  public get bufferedCount(): number {
    return this.buffer.length;
  }

  public push(snapshot: MatchSnapshotMessage, receivedAtMs: number): void {
    this.buffer.push({ receivedAtMs, snapshot });
    if (this.buffer.length > this.maxBufferSize) {
      this.buffer.shift();
    }
  }

  public clear(): void {
    this.buffer.length = 0;
  }

  public sample(nowMs: number): Map<number, RacerSnapshot> {
    const out = new Map<number, RacerSnapshot>();
    const first = this.buffer[0];
    if (first === undefined) {
      return out;
    }

    const renderTimeMs = nowMs - this.interpolationDelayMs;
    if (this.buffer.length === 1 || renderTimeMs <= first.receivedAtMs) {
      for (const racer of first.snapshot.racers) {
        out.set(racer.racerId, racer);
      }
      return out;
    }

    const last = this.buffer[this.buffer.length - 1];
    if (last === undefined || renderTimeMs >= last.receivedAtMs) {
      const target = last ?? first;
      for (const racer of target.snapshot.racers) {
        out.set(racer.racerId, racer);
      }
      return out;
    }

    let before = first;
    let after = last;
    for (let i = 0; i < this.buffer.length - 1; i += 1) {
      const a = this.buffer[i];
      const b = this.buffer[i + 1];
      if (
        a !== undefined &&
        b !== undefined &&
        a.receivedAtMs <= renderTimeMs &&
        renderTimeMs <= b.receivedAtMs
      ) {
        before = a;
        after = b;
        break;
      }
    }

    const span = after.receivedAtMs - before.receivedAtMs;
    const t = span > 0 ? (renderTimeMs - before.receivedAtMs) / span : 1;

    const beforeById = new Map<number, RacerSnapshot>();
    for (const r of before.snapshot.racers) {
      beforeById.set(r.racerId, r);
    }

    for (const rAfter of after.snapshot.racers) {
      const rBefore = beforeById.get(rAfter.racerId);
      if (rBefore === undefined) {
        out.set(rAfter.racerId, rAfter);
        continue;
      }
      out.set(rAfter.racerId, {
        racerId: rAfter.racerId,
        lastProcessedInputSeq: rAfter.lastProcessedInputSeq,
        x: lerp(rBefore.x, rAfter.x, t),
        y: lerp(rBefore.y, rAfter.y, t),
        vx: lerp(rBefore.vx, rAfter.vx, t),
        vy: lerp(rBefore.vy, rAfter.vy, t),
        energy: lerp(rBefore.energy, rAfter.energy, t),
        stars: rAfter.stars,
        flags: rAfter.flags,
      });
    }

    return out;
  }
}
