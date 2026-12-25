import { randomInt } from 'node:crypto';
import {
  DEFAULT_SPEED_PRESET,
  MatchPhase,
  ServerErrorCode,
  type CharacterId,
  type ServerErrorCodeValue,
  type SpeedPresetValue,
} from '@jetdash/protocol';
import {
  DEFAULT_ROOM_CONFIG,
  GameRoom,
  type ClientSink,
  type GameRoomConfig,
} from './game-room.js';
import type { LeaderboardStore } from './leaderboard.js';
import type { Logger } from './logger.js';

export interface ActiveSession {
  readonly room: GameRoom;
  readonly racerId: number;
  readonly reconnectToken: string;
  readonly reconnected: boolean;
}

export type JoinRoomResult =
  | { readonly ok: true; readonly session: ActiveSession }
  | { readonly ok: false; readonly code: ServerErrorCodeValue; readonly message: string };

export interface RoomStats {
  readonly activeRooms: number;
  readonly connectedPlayers: number;
}

const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function sanitizeRoomCode(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 12);
}

export class RoomManager {
  private readonly rooms = new Map<string, GameRoom>();
  private readonly roomsByCode = new Map<string, GameRoom>();
  private readonly config: GameRoomConfig;
  private readonly courseLengthOverride: number | undefined;
  private readonly leaderboard: LeaderboardStore;
  private readonly logger: Logger;
  private nextRoomSeq = 1;

  public constructor(
    leaderboard: LeaderboardStore,
    logger: Logger,
    config: Partial<GameRoomConfig> = {},
  ) {
    this.leaderboard = leaderboard;
    this.logger = logger;
    this.courseLengthOverride = config.courseLengthM;
    this.config = { ...DEFAULT_ROOM_CONFIG, ...config };
  }

  public joinOrReconnect(
    sink: ClientSink,
    nickname: string,
    characterId: CharacterId,
    reconnectToken: string,
    rawRoomCode = '',
    speedPreset: SpeedPresetValue = DEFAULT_SPEED_PRESET,
  ): JoinRoomResult {
    this.pruneEmptyRooms();

    if (reconnectToken.length > 0) {
      for (const room of this.rooms.values()) {
        if (room.hasReconnectToken(reconnectToken)) {
          const outcome = room.reconnectPlayer(sink, reconnectToken);
          if (outcome !== undefined) {
            return { ok: true, session: { room, ...outcome } };
          }
        }
      }
    }

    const normalizedCode = sanitizeRoomCode(rawRoomCode);

    // Private friend room flow: 'CREATE' allocates a fresh 4-char code; any other code joins/creates it.
    if (normalizedCode.length > 0) {
      let targetRoom: GameRoom | undefined;
      if (normalizedCode === 'CREATE') {
        const freshCode = this.generateUniqueRoomCode();
        targetRoom = this.createRoom(freshCode, speedPreset);
      } else {
        targetRoom = this.roomsByCode.get(normalizedCode);
        if (targetRoom !== undefined && !targetRoom.canAcceptNewPlayer) {
          return {
            ok: false,
            code: ServerErrorCode.ROOM_FULL,
            message: `房間 ${normalizedCode} 正在比賽中或已滿`,
          };
        }
        targetRoom ??= this.createRoom(normalizedCode, speedPreset);
      }

      const outcome = targetRoom.addPlayer(sink, nickname, characterId);
      return { ok: true, session: { room: targetRoom, ...outcome } };
    }

    // Public Quick Match flow: match only into public rooms with the same speed preset.
    let targetRoom: GameRoom | undefined;
    for (const room of this.rooms.values()) {
      if (!room.isPrivate && room.canAcceptNewPlayer && room.speedPreset === speedPreset) {
        targetRoom = room;
        break;
      }
    }

    targetRoom ??= this.createRoom('', speedPreset);

    const outcome = targetRoom.addPlayer(sink, nickname, characterId);
    return { ok: true, session: { room: targetRoom, ...outcome } };
  }

  public getStats(): RoomStats {
    let connectedPlayers = 0;
    for (const room of this.rooms.values()) {
      connectedPlayers += room.connectedHumanCount;
    }
    return {
      activeRooms: this.rooms.size,
      connectedPlayers,
    };
  }

  public pruneEmptyRooms(): void {
    for (const [roomId, room] of this.rooms) {
      const canPrune =
        room.connectedHumanCount === 0 &&
        (room.currentPhase === MatchPhase.FINISHED || room.currentPhase === MatchPhase.WAITING);
      if (canPrune) {
        room.destroy();
        this.rooms.delete(roomId);
        if (room.roomCode.length > 0 && this.roomsByCode.get(room.roomCode) === room) {
          this.roomsByCode.delete(room.roomCode);
        }
      }
    }
  }

  public destroyAll(): void {
    for (const room of this.rooms.values()) {
      room.destroy();
    }
    this.rooms.clear();
    this.roomsByCode.clear();
  }

  private createRoom(roomCode: string, speedPreset: SpeedPresetValue): GameRoom {
    const roomId = roomCode.length > 0 ? `priv-${roomCode}` : `room-${String(this.nextRoomSeq)}`;
    this.nextRoomSeq += 1;
    const room = new GameRoom(
      roomId,
      this.config,
      this.leaderboard,
      this.logger,
      roomCode,
      () => {
        this.pruneEmptyRooms();
      },
      speedPreset,
      this.courseLengthOverride,
    );
    this.rooms.set(roomId, room);
    if (roomCode.length > 0) {
      this.roomsByCode.set(roomCode, room);
    }
    return room;
  }

  private generateUniqueRoomCode(): string {
    for (let attempt = 0; attempt < 32; attempt += 1) {
      let code = '';
      for (let i = 0; i < 4; i += 1) {
        code += ROOM_CODE_ALPHABET[randomInt(0, ROOM_CODE_ALPHABET.length)] ?? 'A';
      }
      if (!this.roomsByCode.has(code)) {
        return code;
      }
    }
    return `R${String(this.nextRoomSeq)}`;
  }
}
