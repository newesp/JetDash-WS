import type {
  CharacterId,
  MatchEventTypeValue,
  MatchPhaseValue,
  ProtocolErrorCode,
  ServerErrorCodeValue,
  SpeedPresetValue,
} from './constants.js';
import {
  CHARACTER_COUNT,
  MatchEventType,
  MatchPhase,
  ServerErrorCode,
  SpeedPreset,
} from './constants.js';

export interface RacerProfile {
  readonly racerId: number;
  readonly characterId: CharacterId;
  readonly isBot: boolean;
  readonly nickname: string;
}

export interface RacerSnapshot {
  readonly racerId: number;
  readonly lastProcessedInputSeq: number;
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly energy: number;
  readonly stars: number;
  readonly flags: number;
}

export interface MatchResultEntry {
  readonly racerId: number;
  readonly characterId: CharacterId;
  readonly isBot: boolean;
  readonly nickname: string;
  readonly rank: number;
  readonly finishTimeMs: number;
  readonly stars: number;
  readonly score: number;
  readonly stomps?: number;
  readonly hazardHits?: number;
}

export interface JoinRoomMessage {
  readonly kind: 'joinRoom';
  readonly nickname: string;
  readonly characterId: CharacterId;
  readonly reconnectToken: string;
  /** Empty = public quick match; 'CREATE' = create private room; code = join private room. */
  readonly roomCode?: string;
  /** Desired room speed preset (defaults to FAST if omitted). */
  readonly speedPreset?: SpeedPresetValue;
}

export interface StartMatchMessage {
  readonly kind: 'startMatch';
}

export interface PlayerInputMessage {
  readonly kind: 'playerInput';
  readonly inputSeq: number;
  readonly jetpackHeld: boolean;
}

export interface PingMessage {
  readonly kind: 'ping';
  readonly clientTimeMs: number;
}

export interface RematchRequestMessage {
  readonly kind: 'rematchRequest';
}

export interface WelcomeMessage {
  readonly kind: 'welcome';
  readonly roomId: string;
  readonly racerId: number;
  readonly reconnectToken: string;
  readonly reconnected: boolean;
  readonly courseSeed: number;
  readonly courseLengthM: number;
  readonly serverTimeMs: number;
  readonly speedPreset?: SpeedPresetValue;
}

export interface RoomStateMessage {
  readonly kind: 'roomState';
  readonly phase: MatchPhaseValue;
  readonly countdownMs: number;
  readonly courseSeed: number;
  readonly courseLengthM: number;
  readonly racers: readonly RacerProfile[];
  /** Non-empty for private friend rooms (e.g. '7K2P'). */
  readonly roomCode: string;
  /** Racer ID of the private room host (0 for public auto-start rooms). */
  readonly hostRacerId: number;
  readonly speedPreset?: SpeedPresetValue;
}

export interface MatchSnapshotMessage {
  readonly kind: 'matchSnapshot';
  readonly serverTick: number;
  readonly elapsedMs: number;
  readonly racers: readonly RacerSnapshot[];
}

export interface MatchEventMessage {
  readonly kind: 'matchEvent';
  readonly eventType: MatchEventTypeValue;
  readonly actorRacerId: number;
  readonly targetId: number;
  readonly value: number;
}

export interface MatchResultMessage {
  readonly kind: 'matchResult';
  readonly elapsedMs: number;
  readonly entries: readonly MatchResultEntry[];
}

export interface PongMessage {
  readonly kind: 'pong';
  readonly clientTimeMs: number;
  readonly serverTimeMs: number;
}

export interface ErrorMessage {
  readonly kind: 'error';
  readonly code: ServerErrorCodeValue;
  readonly message: string;
}

export type ProtocolMessage =
  | JoinRoomMessage
  | PlayerInputMessage
  | PingMessage
  | RematchRequestMessage
  | StartMatchMessage
  | WelcomeMessage
  | RoomStateMessage
  | MatchSnapshotMessage
  | MatchEventMessage
  | MatchResultMessage
  | PongMessage
  | ErrorMessage;

export interface PacketFrame {
  readonly version: number;
  readonly seq: number;
  readonly message: ProtocolMessage;
}

export type DecodeResult =
  | { readonly ok: true; readonly frame: PacketFrame; readonly bytesConsumed: number }
  | { readonly ok: false; readonly error: ProtocolErrorCode };

export function isCharacterId(value: number): value is CharacterId {
  return Number.isInteger(value) && value >= 0 && value < CHARACTER_COUNT;
}

export function isMatchPhase(value: number): value is MatchPhaseValue {
  return (
    value === MatchPhase.WAITING ||
    value === MatchPhase.COUNTDOWN ||
    value === MatchPhase.RACING ||
    value === MatchPhase.FINISHED
  );
}

export function isSpeedPreset(value: number): value is SpeedPresetValue {
  return value === SpeedPreset.SLOW || value === SpeedPreset.NORMAL || value === SpeedPreset.FAST;
}

export function isMatchEventType(value: number): value is MatchEventTypeValue {
  return (
    value === MatchEventType.STOMP ||
    value === MatchEventType.STAR_COLLECTED ||
    value === MatchEventType.BOOST_PAD ||
    value === MatchEventType.HAZARD_HIT ||
    value === MatchEventType.RACER_FINISHED ||
    value === MatchEventType.COIN_BOOST
  );
}

export function isServerErrorCode(value: number): value is ServerErrorCodeValue {
  return (
    value === ServerErrorCode.INVALID_PACKET ||
    value === ServerErrorCode.ROOM_FULL ||
    value === ServerErrorCode.INVALID_RECONNECT ||
    value === ServerErrorCode.NOT_IN_ROOM ||
    value === ServerErrorCode.ROOM_NOT_FOUND ||
    value === ServerErrorCode.NOT_HOST
  );
}
