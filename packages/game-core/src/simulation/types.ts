import type { CharacterId, MatchEventMessage } from '@jetdash/protocol';

export interface RacerSetup {
  readonly racerId: number;
  readonly characterId: CharacterId;
  readonly isBot: boolean;
  readonly nickname: string;
}

export interface RacerInput {
  readonly inputSeq: number;
  readonly jetpackHeld: boolean;
}

export interface RacerState {
  readonly racerId: number;
  readonly characterId: CharacterId;
  isBot: boolean;
  nickname: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  energy: number;
  stars: number;
  coinBoostProgress: number;
  stomps: number;
  hazardHits: number;
  lastHitHazardId: number;
  sameHazardHitCount: number;
  jetting: boolean;
  onSurface: boolean;
  boostTimer: number;
  stunTimer: number;
  knockbackTimer: number;
  invulnTimer: number;
  stompSlowTimer: number;
  finished: boolean;
  finishTimeMs: number;
  rank: number;
  lastProcessedInputSeq: number;
}

export type SimulationEvent =
  | {
      readonly kind: 'stomp';
      readonly attackerRacerId: number;
      readonly victimRacerId: number;
    }
  | {
      readonly kind: 'starCollected';
      readonly racerId: number;
      readonly starId: number;
      readonly totalStars: number;
    }
  | {
      readonly kind: 'boostPad';
      readonly racerId: number;
      readonly boostPadId: number;
    }
  | {
      readonly kind: 'hazardHit';
      readonly racerId: number;
      readonly hazardId: number;
      readonly coinsDropped: number;
    }
  | {
      readonly kind: 'coinBoost';
      readonly racerId: number;
      readonly totalStars: number;
    }
  | {
      readonly kind: 'racerFinished';
      readonly racerId: number;
      readonly rank: number;
      readonly finishTimeMs: number;
    };

export type MatchEventPayload = Omit<MatchEventMessage, 'kind'>;
