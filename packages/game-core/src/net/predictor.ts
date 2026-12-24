import { RacerFlag, type RacerSnapshot } from '@jetdash/protocol';
import { FIXED_DT } from '../constants.js';
import { stepRacerKinematics } from '../simulation/match-simulation.js';
import type { RacerInput, RacerState } from '../simulation/types.js';

export interface PredictedRacerPose {
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly energy: number;
  readonly jetting: boolean;
}

/**
 * Client-side prediction and server reconciliation buffer for the local Racer.
 * Applies player input immediately, then replays unacknowledged inputs after each
 * authoritative MatchSnapshot arrives.
 */
export class ClientPredictor {
  private readonly pendingInputs: RacerInput[] = [];
  private state: RacerState;

  public constructor(initialState: RacerState) {
    this.state = { ...initialState };
  }

  public get pendingInputCount(): number {
    return this.pendingInputs.length;
  }

  public get pose(): PredictedRacerPose {
    return {
      x: this.state.x,
      y: this.state.y,
      vx: this.state.vx,
      vy: this.state.vy,
      energy: this.state.energy,
      jetting: this.state.jetting,
    };
  }

  public applyInput(input: RacerInput, dt = FIXED_DT): PredictedRacerPose {
    this.pendingInputs.push(input);
    this.state.lastProcessedInputSeq = input.inputSeq;
    stepRacerKinematics(this.state, input.jetpackHeld, dt);
    return this.pose;
  }

  public reconcile(authoritative: RacerSnapshot, dt = FIXED_DT): PredictedRacerPose {
    // Discard inputs already processed by the server.
    while (this.pendingInputs.length > 0) {
      const head = this.pendingInputs[0];
      if (head === undefined || head.inputSeq > authoritative.lastProcessedInputSeq) {
        break;
      }
      this.pendingInputs.shift();
    }

    this.state.x = authoritative.x;
    this.state.y = authoritative.y;
    this.state.vx = authoritative.vx;
    this.state.vy = authoritative.vy;
    this.state.energy = authoritative.energy;
    this.state.stars = authoritative.stars;
    this.state.lastProcessedInputSeq = authoritative.lastProcessedInputSeq;
    this.state.jetting = (authoritative.flags & RacerFlag.JETTING) !== 0;
    this.state.finished = (authoritative.flags & RacerFlag.FINISHED) !== 0;

    // Replay remaining unacknowledged inputs deterministically.
    for (const input of this.pendingInputs) {
      stepRacerKinematics(this.state, input.jetpackHeld, dt);
    }

    return this.pose;
  }
}
