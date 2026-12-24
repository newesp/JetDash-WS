export type HazardKind = 'groundBarrier' | 'aerialLaser';

export interface HazardEntity {
  readonly id: number;
  readonly kind: HazardKind;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface BoostPadEntity {
  readonly id: number;
  readonly x: number;
  readonly width: number;
}

export interface StarEntity {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly radius: number;
}

export interface CourseLayout {
  readonly seed: number;
  readonly lengthM: number;
  readonly hazards: readonly HazardEntity[];
  readonly boostPads: readonly BoostPadEntity[];
  readonly stars: readonly StarEntity[];
}
