import { afterEach, describe, expect, it } from 'vitest';
import {
  MatchPhase,
  PacketFramer,
  ServerErrorCode,
  SpeedPreset,
  encodePacket,
  type MatchSnapshotMessage,
  type ProtocolMessage,
  type RoomStateMessage,
} from '@jetdash/protocol';
import { WebSocket, type RawData } from 'ws';
import { createJetDashServer, type JetDashServerHandle } from '../src/server.js';

interface TestClient {
  readonly ws: WebSocket;
  readonly received: ProtocolMessage[];
  send(msg: ProtocolMessage): void;
  waitFor<T extends ProtocolMessage>(
    predicate: (msg: ProtocolMessage) => msg is T,
    timeoutMs?: number,
  ): Promise<T>;
  close(): Promise<void>;
}

function toUint8(data: RawData): Uint8Array {
  if (Buffer.isBuffer(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
  if (data instanceof ArrayBuffer) {
    return new Uint8Array(data);
  }
  const merged = Buffer.concat(data);
  return new Uint8Array(merged.buffer, merged.byteOffset, merged.byteLength);
}

async function connectClient(port: number): Promise<TestClient> {
  const ws = new WebSocket(`ws://127.0.0.1:${String(port)}/ws`);
  const framer = new PacketFramer();
  const received: ProtocolMessage[] = [];
  const waiters: ((msg: ProtocolMessage) => boolean)[] = [];
  let seq = 0;

  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => {
      resolve();
    });
    ws.once('error', reject);
  });

  ws.on('message', (data: RawData) => {
    const results = framer.push(toUint8(data));
    for (const res of results) {
      if (!res.ok) {
        continue;
      }
      const msg = res.frame.message;
      received.push(msg);
      for (let i = waiters.length - 1; i >= 0; i -= 1) {
        const checker = waiters[i];
        if (checker !== undefined && checker(msg)) {
          waiters.splice(i, 1);
        }
      }
    }
  });

  return {
    ws,
    received,
    send(msg: ProtocolMessage): void {
      seq += 1;
      ws.send(encodePacket(msg, seq), { binary: true });
    },
    waitFor<T extends ProtocolMessage>(
      predicate: (msg: ProtocolMessage) => msg is T,
      timeoutMs = 5000,
    ): Promise<T> {
      const existing = received.find(predicate);
      if (existing !== undefined) {
        return Promise.resolve(existing);
      }
      return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => {
          reject(new Error(`Timed out after ${String(timeoutMs)} ms waiting for message`));
        }, timeoutMs);
        waiters.push((msg) => {
          if (predicate(msg)) {
            clearTimeout(timer);
            resolve(msg);
            return true;
          }
          return false;
        });
      });
    },
    async close(): Promise<void> {
      if (ws.readyState === WebSocket.CLOSED) {
        return;
      }
      await new Promise<void>((resolve) => {
        ws.once('close', () => {
          resolve();
        });
        ws.close();
      });
    },
  };
}

describe('JetDash HTTP + WebSocket Server integration', () => {
  let server: JetDashServerHandle | undefined;

  afterEach(async () => {
    if (server !== undefined) {
      await server.close();
      server = undefined;
    }
  });

  it('serves /health and seeded /leaderboard endpoints', async () => {
    server = createJetDashServer({ port: 0, silentLogs: true });
    const { port } = await server.start();

    const healthRes = await fetch(`http://127.0.0.1:${String(port)}/health`);
    expect(healthRes.status).toBe(200);
    const healthJson = (await healthRes.json()) as { status: string; activeRooms: number };
    expect(healthJson.status).toBe('ok');
    expect(healthJson.activeRooms).toBe(0);

    const boardRes = await fetch(`http://127.0.0.1:${String(port)}/leaderboard?limit=5`);
    expect(boardRes.status).toBe(200);
    const boardJson = (await boardRes.json()) as { entries: unknown[] };
    expect(boardJson.entries).toHaveLength(5);
  });

  it('runs a full 2-human + 4-bot Match lifecycle and records human scores', async () => {
    server = createJetDashServer({
      port: 0,
      silentLogs: true,
      roomConfig: {
        countdownMs: 120,
        courseLengthM: 90,
        reconnectGraceMs: 500,
        matchMaxDurationMs: 10_000,
      },
    });
    const { port } = await server.start();

    const c1 = await connectClient(port);
    const c2 = await connectClient(port);

    try {
      c1.send({ kind: 'ping', clientTimeMs: 1234.5 });
      const pong = await c1.waitFor((m) => m.kind === 'pong');
      expect(pong.clientTimeMs).toBe(1234.5);

      c1.send({ kind: 'joinRoom', nickname: '麻糬飛俠', characterId: 0, reconnectToken: '' });
      const welcome1 = await c1.waitFor((m) => m.kind === 'welcome');
      expect(welcome1.reconnected).toBe(false);

      // All 6 racers (1 human + 5 bots) line up immediately during COUNTDOWN.
      const countdownState = await c1.waitFor(
        (m): m is RoomStateMessage => m.kind === 'roomState' && m.phase === MatchPhase.COUNTDOWN,
      );
      expect(countdownState.racers).toHaveLength(6);

      c2.send({ kind: 'joinRoom', nickname: '布丁仔', characterId: 3, reconnectToken: '' });
      const welcome2 = await c2.waitFor((m) => m.kind === 'welcome');
      expect(welcome2.roomId).toBe(welcome1.roomId);

      // Room transitions to RACING with 6 racers (2 humans + 4 bots).
      const racingState = await c1.waitFor(
        (m): m is RoomStateMessage => m.kind === 'roomState' && m.phase === MatchPhase.RACING,
      );
      expect(racingState.racers).toHaveLength(6);
      expect(racingState.racers.filter((r) => !r.isBot)).toHaveLength(2);
      expect(racingState.racers.filter((r) => r.isBot)).toHaveLength(4);

      c1.send({ kind: 'playerInput', inputSeq: 5, jetpackHeld: true });
      const ackSnapshot = await c1.waitFor(
        (m): m is MatchSnapshotMessage =>
          m.kind === 'matchSnapshot' &&
          m.racers.some((r) => r.racerId === welcome1.racerId && r.lastProcessedInputSeq >= 5),
      );
      expect(ackSnapshot.racers).toHaveLength(6);

      const result = await c1.waitFor((m) => m.kind === 'matchResult', 8000);
      expect(result.entries).toHaveLength(6);
      expect(result.entries[0]?.rank).toBe(1);

      const board = server.getLeaderboard();
      expect(board.some((entry) => entry.nickname === '麻糬飛俠')).toBe(true);
    } finally {
      await c1.close();
      await c2.close();
    }
  }, 12_000);

  it('reconnects a disconnected Racer within grace period and rejects malformed binary packets', async () => {
    server = createJetDashServer({
      port: 0,
      silentLogs: true,
      roomConfig: {
        countdownMs: 100,
        courseLengthM: 600,
        reconnectGraceMs: 1000,
      },
    });
    const { port } = await server.start();

    const c1 = await connectClient(port);
    try {
      // Malformed binary packet yields ERROR without dropping socket.
      c1.ws.send(
        new Uint8Array([0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08, 0x09, 0x0a, 0x0b]),
        {
          binary: true,
        },
      );
      const errMsg = await c1.waitFor((m) => m.kind === 'error');
      expect(errMsg.code).toBe(ServerErrorCode.INVALID_PACKET);

      c1.send({ kind: 'joinRoom', nickname: '重連達人', characterId: 2, reconnectToken: '' });
      const welcome1 = await c1.waitFor((m) => m.kind === 'welcome');
      await c1.waitFor((m) => m.kind === 'roomState' && m.phase === MatchPhase.RACING);

      // Disconnect mid-match, then reconnect with the issued reconnectToken.
      await c1.close();

      const c1Reconnected = await connectClient(port);
      try {
        c1Reconnected.send({
          kind: 'joinRoom',
          nickname: '重連達人',
          characterId: 2,
          reconnectToken: welcome1.reconnectToken,
        });
        const welcomeAgain = await c1Reconnected.waitFor((m) => m.kind === 'welcome');
        expect(welcomeAgain.reconnected).toBe(true);
        expect(welcomeAgain.racerId).toBe(welcome1.racerId);
        expect(welcomeAgain.roomId).toBe(welcome1.roomId);

        const snap = await c1Reconnected.waitFor((m) => m.kind === 'matchSnapshot');
        expect(snap.racers).toHaveLength(6);
      } finally {
        await c1Reconnected.close();
      }
    } finally {
      await c1.close();
    }
  });

  it('supports private friend rooms via roomCode and host-controlled start', async () => {
    server = createJetDashServer({
      port: 0,
      silentLogs: true,
      roomConfig: {
        countdownMs: 120,
        courseLengthM: 300,
        reconnectGraceMs: 500,
      },
    });
    const { port } = await server.start();

    const host = await connectClient(port);
    const friend = await connectClient(port);
    const publicPlayer = await connectClient(port);

    try {
      // Host creates a private friend room -> stays in WAITING without auto-countdown.
      host.send({
        kind: 'joinRoom',
        nickname: '房主小兔',
        characterId: 0,
        reconnectToken: '',
        roomCode: 'CREATE',
      });
      const hostWelcome = await host.waitFor((m) => m.kind === 'welcome');
      const hostWaiting = await host.waitFor(
        (m): m is RoomStateMessage => m.kind === 'roomState' && m.phase === MatchPhase.WAITING,
      );
      expect(hostWaiting.roomCode.length).toBeGreaterThanOrEqual(4);
      expect(hostWaiting.hostRacerId).toBe(hostWelcome.racerId);
      expect(hostWaiting.racers).toHaveLength(1);

      // Public quick match player must NOT be placed into the private room.
      publicPlayer.send({
        kind: 'joinRoom',
        nickname: '路人熊',
        characterId: 1,
        reconnectToken: '',
      });
      const pubWelcome = await publicPlayer.waitFor((m) => m.kind === 'welcome');
      expect(pubWelcome.roomId).not.toBe(hostWelcome.roomId);

      // Friend joins the exact private roomCode later -> lands in same room.
      friend.send({
        kind: 'joinRoom',
        nickname: '遠方朋友',
        characterId: 4,
        reconnectToken: '',
        roomCode: hostWaiting.roomCode,
      });
      const friendWelcome = await friend.waitFor((m) => m.kind === 'welcome');
      expect(friendWelcome.roomId).toBe(hostWelcome.roomId);

      const bothWaiting = await host.waitFor(
        (m): m is RoomStateMessage =>
          m.kind === 'roomState' && m.phase === MatchPhase.WAITING && m.racers.length === 2,
      );
      expect(bothWaiting.roomCode).toBe(hostWaiting.roomCode);

      // Non-host attempting to start receives NOT_HOST error.
      friend.send({ kind: 'startMatch' });
      const notHostErr = await friend.waitFor((m) => m.kind === 'error');
      expect(notHostErr.code).toBe(ServerErrorCode.NOT_HOST);

      // Host starts match -> both transition to RACING with 6 racers (2 humans + 4 bots).
      host.send({ kind: 'startMatch' });
      const friendRacing = await friend.waitFor(
        (m): m is RoomStateMessage => m.kind === 'roomState' && m.phase === MatchPhase.RACING,
      );
      expect(friendRacing.racers).toHaveLength(6);
      expect(friendRacing.racers.filter((r) => !r.isBot)).toHaveLength(2);
    } finally {
      await host.close();
      await friend.close();
      await publicPlayer.close();
    }
  }, 10_000);

  it('separates public matchmaking by speed preset and scales course length to ~50s', async () => {
    server = createJetDashServer({
      port: 0,
      silentLogs: true,
      roomConfig: {
        countdownMs: 300,
      },
    });
    const { port } = await server.start();

    const slowA = await connectClient(port);
    const slowB = await connectClient(port);
    const fastA = await connectClient(port);

    try {
      slowA.send({
        kind: 'joinRoom',
        nickname: '慢跑兔',
        characterId: 0,
        reconnectToken: '',
        speedPreset: SpeedPreset.SLOW,
      });
      const wSlowA = await slowA.waitFor((m) => m.kind === 'welcome');
      expect(wSlowA.speedPreset).toBe(SpeedPreset.SLOW);
      expect(wSlowA.courseLengthM).toBe(900);

      fastA.send({
        kind: 'joinRoom',
        nickname: '疾速狐',
        characterId: 3,
        reconnectToken: '',
        speedPreset: SpeedPreset.FAST,
      });
      const wFastA = await fastA.waitFor((m) => m.kind === 'welcome');
      expect(wFastA.speedPreset).toBe(SpeedPreset.FAST);
      expect(wFastA.courseLengthM).toBe(1400);
      expect(wFastA.roomId).not.toBe(wSlowA.roomId);

      slowB.send({
        kind: 'joinRoom',
        nickname: '悠閒熊',
        characterId: 1,
        reconnectToken: '',
        speedPreset: SpeedPreset.SLOW,
      });
      const wSlowB = await slowB.waitFor((m) => m.kind === 'welcome');
      expect(wSlowB.roomId).toBe(wSlowA.roomId);
    } finally {
      await slowA.close();
      await slowB.close();
      await fastA.close();
    }
  });

  it('abandons an empty all-bot match after reconnect grace period expires', async () => {
    server = createJetDashServer({
      port: 0,
      silentLogs: true,
      roomConfig: {
        countdownMs: 80,
        courseLengthM: 2000,
        reconnectGraceMs: 120,
      },
    });
    const { port } = await server.start();

    const solo = await connectClient(port);
    try {
      solo.send({ kind: 'joinRoom', nickname: '離線玩家', characterId: 0, reconnectToken: '' });
      await solo.waitFor((m) => m.kind === 'roomState' && m.phase === MatchPhase.RACING);
      expect(server.getStats().activeRooms).toBe(1);

      await solo.close();

      await new Promise((resolve) => {
        setTimeout(resolve, 260);
      });
      expect(server.getStats().activeRooms).toBe(0);
      expect(server.getStats().connectedPlayers).toBe(0);
    } finally {
      await solo.close();
    }
  });
});
