import { MatchPhase, type CharacterId } from '@jetdash/protocol';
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

export interface RoomStats {
  readonly activeRooms: number;
  readonly connectedPlayers: number;
}

export class RoomManager {
  private readonly rooms = new Map<string, GameRoom>();
  private readonly config: GameRoomConfig;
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
    this.config = { ...DEFAULT_ROOM_CONFIG, ...config };
  }

  public joinOrReconnect(
    sink: ClientSink,
    nickname: string,
    characterId: CharacterId,
    reconnectToken: string,
  ): ActiveSession {
    this.pruneEmptyRooms();

    if (reconnectToken.length > 0) {
      for (const room of this.rooms.values()) {
        if (room.hasReconnectToken(reconnectToken)) {
          const outcome = room.reconnectPlayer(sink, reconnectToken);
          if (outcome !== undefined) {
            return { room, ...outcome };
          }
        }
      }
    }

    let targetRoom: GameRoom | undefined;
    for (const room of this.rooms.values()) {
      if (room.canAcceptNewPlayer) {
        targetRoom = room;
        break;
      }
    }

    if (targetRoom === undefined) {
      const roomId = `room-${String(this.nextRoomSeq)}`;
      this.nextRoomSeq += 1;
      targetRoom = new GameRoom(roomId, this.config, this.leaderboard, this.logger);
      this.rooms.set(roomId, targetRoom);
    }

    const outcome = targetRoom.addPlayer(sink, nickname, characterId);
    return { room: targetRoom, ...outcome };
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
      if (room.connectedHumanCount === 0 && room.currentPhase === MatchPhase.FINISHED) {
        room.destroy();
        this.rooms.delete(roomId);
      }
    }
  }

  public destroyAll(): void {
    for (const room of this.rooms.values()) {
      room.destroy();
    }
    this.rooms.clear();
  }
}
