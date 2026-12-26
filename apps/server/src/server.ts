import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import {
  DEFAULT_SPEED_PRESET,
  HEADER_MSG_TYPE_OFFSET,
  MsgType,
  PacketFramer,
  ServerErrorCode,
  encodePacket,
  writePacketSeq,
  type ProtocolMessage,
} from '@jetdash/protocol';
import { WebSocket, WebSocketServer, type RawData } from 'ws';
import type { GameRoomConfig } from './game-room.js';
import { LeaderboardStore, type LeaderboardEntry } from './leaderboard.js';
import { createLogger, type LogLevel } from './logger.js';
import { RoomManager, type ActiveSession, type RoomStats } from './room-manager.js';

export interface JetDashServerOptions {
  readonly port?: number | undefined;
  readonly corsOrigin?: string | undefined;
  readonly logLevel?: LogLevel | undefined;
  readonly silentLogs?: boolean | undefined;
  readonly roomConfig?: Partial<GameRoomConfig> | undefined;
}

export interface JetDashServerHandle {
  start(): Promise<{ port: number }>;
  close(): Promise<void>;
  getLeaderboard(): readonly LeaderboardEntry[];
  getStats(): RoomStats;
}

const MAX_SNAPSHOT_BUFFERED_BYTES = 64 * 1024;

function rawDataToUint8Array(data: RawData): Uint8Array | undefined {
  if (Buffer.isBuffer(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
  if (data instanceof ArrayBuffer) {
    return new Uint8Array(data);
  }
  if (Array.isArray(data)) {
    const merged = Buffer.concat(data);
    return new Uint8Array(merged.buffer, merged.byteOffset, merged.byteLength);
  }
  return undefined;
}

export function createJetDashServer(options: JetDashServerOptions = {}): JetDashServerHandle {
  const port = options.port ?? 3001;
  const corsOrigin = options.corsOrigin ?? '*';
  const logger = createLogger({ level: options.logLevel, silent: options.silentLogs });
  const leaderboard = new LeaderboardStore();
  const roomManager = new RoomManager(leaderboard, logger, options.roomConfig);

  const setCorsHeaders = (res: ServerResponse): void => {
    res.setHeader('Access-Control-Allow-Origin', corsOrigin);
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  };

  const sendJson = (res: ServerResponse, statusCode: number, body: unknown): void => {
    setCorsHeaders(res);
    res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(body));
  };

  const httpServer = createServer((req: IncomingMessage, res: ServerResponse) => {
    if (req.method === 'OPTIONS') {
      setCorsHeaders(res);
      res.writeHead(204);
      res.end();
      return;
    }

    const requestUrl = new URL(req.url ?? '/', 'http://localhost');
    if (req.method === 'GET' && requestUrl.pathname === '/health') {
      const stats = roomManager.getStats();
      const rawCommit = process.env['RENDER_GIT_COMMIT'] ?? process.env['GIT_COMMIT'] ?? 'local';
      sendJson(res, 200, {
        status: 'ok',
        commit: rawCommit.slice(0, 7),
        uptimeSec: Math.floor(process.uptime()),
        activeRooms: stats.activeRooms,
        connectedPlayers: stats.connectedPlayers,
      });
      return;
    }

    if (req.method === 'GET' && requestUrl.pathname === '/leaderboard') {
      const limitParam = Number(requestUrl.searchParams.get('limit') ?? '20');
      const limit = Number.isFinite(limitParam) ? Math.max(1, Math.min(20, limitParam)) : 20;
      sendJson(res, 200, {
        entries: leaderboard.getTop(limit),
      });
      return;
    }

    sendJson(res, 404, { error: 'Not Found' });
  });

  const wss = new WebSocketServer({
    server: httpServer,
    path: '/ws',
    maxPayload: 8192,
  });

  wss.on('connection', (socket: WebSocket) => {
    const connectionId = randomUUID();
    const framer = new PacketFramer();
    let outboundSeq = 0;
    let session: ActiveSession | undefined;

    const sendPacket = (message: ProtocolMessage): void => {
      if (socket.readyState !== WebSocket.OPEN) {
        return;
      }
      if (message.kind === 'matchSnapshot' && socket.bufferedAmount > MAX_SNAPSHOT_BUFFERED_BYTES) {
        return;
      }
      outboundSeq = (outboundSeq + 1) >>> 0;
      const frame = encodePacket(message, outboundSeq);
      socket.send(frame, { binary: true });
    };

    const sendEncoded = (template: Uint8Array, canMutate: boolean): void => {
      if (socket.readyState !== WebSocket.OPEN) {
        return;
      }
      if (
        template[HEADER_MSG_TYPE_OFFSET] === MsgType.MATCH_SNAPSHOT &&
        socket.bufferedAmount > MAX_SNAPSHOT_BUFFERED_BYTES
      ) {
        return;
      }
      outboundSeq = (outboundSeq + 1) >>> 0;
      const frame = canMutate ? template : template.slice();
      writePacketSeq(frame, outboundSeq);
      socket.send(frame, { binary: true });
    };

    const sink = { id: connectionId, send: sendPacket, sendEncoded };

    socket.on('message', (data: RawData, isBinary: boolean) => {
      if (!isBinary) {
        sendPacket({
          kind: 'error',
          code: ServerErrorCode.INVALID_PACKET,
          message: 'Binary WebSocket frames are required',
        });
        return;
      }

      const bytes = rawDataToUint8Array(data);
      if (bytes === undefined) {
        sendPacket({
          kind: 'error',
          code: ServerErrorCode.INVALID_PACKET,
          message: 'Unsupported frame payload',
        });
        return;
      }

      const results = framer.push(bytes);
      for (const result of results) {
        if (!result.ok) {
          logger.warn('ws.decode_error', { connectionId, error: result.error });
          sendPacket({
            kind: 'error',
            code: ServerErrorCode.INVALID_PACKET,
            message: `Invalid packet: ${result.error}`,
          });
          continue;
        }

        const msg = result.frame.message;
        switch (msg.kind) {
          case 'ping':
            sendPacket({
              kind: 'pong',
              clientTimeMs: msg.clientTimeMs,
              serverTimeMs: Date.now(),
            });
            break;
          case 'joinRoom': {
            if (session !== undefined) {
              session.room.handleDisconnect(session.racerId);
              session = undefined;
            }
            const joined = roomManager.joinOrReconnect(
              sink,
              msg.nickname,
              msg.characterId,
              msg.reconnectToken,
              msg.roomCode ?? '',
              msg.speedPreset ?? DEFAULT_SPEED_PRESET,
            );
            if (!joined.ok) {
              sendPacket({
                kind: 'error',
                code: joined.code,
                message: joined.message,
              });
              break;
            }
            session = joined.session;
            break;
          }
          case 'playerInput':
            if (session === undefined) {
              sendPacket({
                kind: 'error',
                code: ServerErrorCode.NOT_IN_ROOM,
                message: 'Join a Room before sending input',
              });
              break;
            }
            session.room.handleInput(session.racerId, msg.inputSeq, msg.jetpackHeld);
            break;
          case 'rematchRequest':
            if (session === undefined) {
              sendPacket({
                kind: 'error',
                code: ServerErrorCode.NOT_IN_ROOM,
                message: 'Join a Room before requesting rematch',
              });
              break;
            }
            session.room.handleRematch(session.racerId);
            break;
          case 'startMatch':
            if (session === undefined) {
              sendPacket({
                kind: 'error',
                code: ServerErrorCode.NOT_IN_ROOM,
                message: 'Join a Room before starting a match',
              });
              break;
            }
            session.room.handleStartMatch(session.racerId);
            break;
          default:
            sendPacket({
              kind: 'error',
              code: ServerErrorCode.INVALID_PACKET,
              message: `Unexpected client message: ${msg.kind}`,
            });
            break;
        }
      }
    });

    socket.on('close', () => {
      if (session !== undefined) {
        session.room.handleDisconnect(session.racerId);
        session = undefined;
      }
      roomManager.pruneEmptyRooms();
    });

    socket.on('error', (err: Error) => {
      logger.warn('ws.socket_error', { connectionId, message: err.message });
    });
  });

  return {
    start(): Promise<{ port: number }> {
      return new Promise((resolve, reject) => {
        httpServer.once('error', reject);
        httpServer.listen(port, () => {
          httpServer.off('error', reject);
          const addr = httpServer.address();
          const boundPort = typeof addr === 'object' && addr !== null ? addr.port : port;
          logger.info('server.started', { port: boundPort, wsPath: '/ws' });
          resolve({ port: boundPort });
        });
      });
    },

    close(): Promise<void> {
      return new Promise((resolve) => {
        roomManager.destroyAll();
        for (const client of wss.clients) {
          client.terminate();
        }
        wss.close(() => {
          httpServer.close(() => {
            logger.info('server.stopped');
            resolve();
          });
        });
      });
    },

    getLeaderboard(): readonly LeaderboardEntry[] {
      return leaderboard.getTop();
    },

    getStats(): RoomStats {
      return roomManager.getStats();
    },
  };
}
