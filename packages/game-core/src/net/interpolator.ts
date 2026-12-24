import type { MatchSnapshotMessage, RacerSnapshot } from '@jetdash/protocol';

interface TimedSnapshot {
  readonly serverTimeMs: number;
  readonly receivedAtMs: number;
  readonly snapshot: MatchSnapshotMessage;
}

interface MutableRacerSnapshot {
  racerId: number;
  lastProcessedInputSeq: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  energy: number;
  stars: number;
  flags: number;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Buffers authoritative snapshots and interpolates along the server's elapsedMs
 * timeline (filtering out network arrival jitter) for silky-smooth remote Racers.
 */
export class SnapshotInterpolator {
  private readonly buffer: TimedSnapshot[] = [];
  private readonly sampleOut = new Map<number, RacerSnapshot>();
  private readonly beforeByIdScratch = new Map<number, RacerSnapshot>();
  private readonly racerScratch = new Map<number, MutableRacerSnapshot>();
  private readonly maxBufferSize: number;
  private readonly interpolationDelayMs: number;
  private estimatedOffsetMs: number | null = null;

  public constructor(interpolationDelayMs = 140, maxBufferSize = 20) {
    this.interpolationDelayMs = interpolationDelayMs;
    this.maxBufferSize = maxBufferSize;
  }

  public get bufferedCount(): number {
    return this.buffer.length;
  }

  public push(snapshot: MatchSnapshotMessage, receivedAtMs: number): void {
    const serverTimeMs = snapshot.elapsedMs;
    const measuredOffset = receivedAtMs - serverTimeMs;
    if (this.estimatedOffsetMs === null) {
      this.estimatedOffsetMs = measuredOffset;
    } else {
      // Gently track clock drift while filtering out TCP/WS packet arrival jitter.
      this.estimatedOffsetMs += (measuredOffset - this.estimatedOffsetMs) * 0.1;
    }

    const last = this.buffer[this.buffer.length - 1];
    if (last !== undefined && serverTimeMs <= last.serverTimeMs) {
      return;
    }

    this.buffer.push({ serverTimeMs, receivedAtMs, snapshot });
    if (this.buffer.length > this.maxBufferSize) {
      this.buffer.shift();
    }
  }

  public clear(): void {
    this.buffer.length = 0;
    this.sampleOut.clear();
    this.beforeByIdScratch.clear();
    this.racerScratch.clear();
    this.estimatedOffsetMs = null;
  }

  public sample(nowMs: number): Map<number, RacerSnapshot> {
    this.sampleOut.clear();
    const first = this.buffer[0];
    if (first === undefined || this.estimatedOffsetMs === null) {
      return this.sampleOut;
    }

    const renderServerMs = nowMs - this.estimatedOffsetMs - this.interpolationDelayMs;
    if (this.buffer.length === 1 || renderServerMs <= first.serverTimeMs) {
      for (const racer of first.snapshot.racers) {
        this.sampleOut.set(racer.racerId, racer);
      }
      return this.sampleOut;
    }

    const last = this.buffer[this.buffer.length - 1];
    if (last === undefined || renderServerMs >= last.serverTimeMs) {
      const target = last ?? first;
      // Gently extrapolate up to 80 ms if a packet is slightly late so motion never freezes.
      const extraSec = Math.min(0.08, Math.max(0, (renderServerMs - target.serverTimeMs) / 1000));
      for (const racer of target.snapshot.racers) {
        this.writeRacer(
          racer.racerId,
          racer.lastProcessedInputSeq,
          racer.x + racer.vx * extraSec,
          Math.max(0, racer.y + racer.vy * extraSec),
          racer.vx,
          racer.vy,
          racer.energy,
          racer.stars,
          racer.flags,
        );
      }
      return this.sampleOut;
    }

    let before = first;
    let after = last;
    for (let i = 0; i < this.buffer.length - 1; i += 1) {
      const a = this.buffer[i];
      const b = this.buffer[i + 1];
      if (
        a !== undefined &&
        b !== undefined &&
        a.serverTimeMs <= renderServerMs &&
        renderServerMs <= b.serverTimeMs
      ) {
        before = a;
        after = b;
        break;
      }
    }

    const span = after.serverTimeMs - before.serverTimeMs;
    const t = span > 0 ? (renderServerMs - before.serverTimeMs) / span : 1;

    this.beforeByIdScratch.clear();
    for (const r of before.snapshot.racers) {
      this.beforeByIdScratch.set(r.racerId, r);
    }

    for (const rAfter of after.snapshot.racers) {
      const rBefore = this.beforeByIdScratch.get(rAfter.racerId);
      if (rBefore === undefined) {
        this.sampleOut.set(rAfter.racerId, rAfter);
        continue;
      }
      this.writeRacer(
        rAfter.racerId,
        rAfter.lastProcessedInputSeq,
        lerp(rBefore.x, rAfter.x, t),
        lerp(rBefore.y, rAfter.y, t),
        lerp(rBefore.vx, rAfter.vx, t),
        lerp(rBefore.vy, rAfter.vy, t),
        lerp(rBefore.energy, rAfter.energy, t),
        rAfter.stars,
        rAfter.flags,
      );
    }

    return this.sampleOut;
  }

  private writeRacer(
    racerId: number,
    lastProcessedInputSeq: number,
    x: number,
    y: number,
    vx: number,
    vy: number,
    energy: number,
    stars: number,
    flags: number,
  ): void {
    let slot = this.racerScratch.get(racerId);
    if (slot === undefined) {
      slot = {
        racerId,
        lastProcessedInputSeq,
        x,
        y,
        vx,
        vy,
        energy,
        stars,
        flags,
      };
      this.racerScratch.set(racerId, slot);
    } else {
      slot.lastProcessedInputSeq = lastProcessedInputSeq;
      slot.x = x;
      slot.y = y;
      slot.vx = vx;
      slot.vy = vy;
      slot.energy = energy;
      slot.stars = stars;
      slot.flags = flags;
    }
    this.sampleOut.set(racerId, slot);
  }
}
