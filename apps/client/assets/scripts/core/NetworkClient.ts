import type { ClientEndpoints } from '../config';
import {
  DEFAULT_SPEED_PRESET,
  PacketFramer,
  encodePacket,
  type CharacterId,
  type ProtocolMessage,
  type SpeedPresetValue,
} from '../vendor/protocol/index';

export type ConnectionState =
  'idle' | 'connecting' | 'waking' | 'connected' | 'reconnecting' | 'offline';

export interface LeaderboardEntryDto {
  readonly nickname: string;
  readonly characterId: CharacterId;
  readonly score: number;
  readonly stars: number;
  readonly finishTimeMs: number;
  readonly isBot: boolean;
}

export interface NetworkClientCallbacks {
  readonly onStateChange: (state: ConnectionState, rttMs: number) => void;
  readonly onMessage: (message: ProtocolMessage) => void;
}

/**
 * Binary WebSocket + HTTP client with Render free-tier cold-start detection,
 * PacketFramer stream decoding, RTT ping loop, and token-based reconnect.
 */
export class NetworkClient {
  private readonly endpoints: ClientEndpoints;
  private readonly callbacks: NetworkClientCallbacks;
  private readonly framer = new PacketFramer();
  private ws: WebSocket | null = null;
  private seq = 0;
  private state: ConnectionState = 'idle';
  private rttMs = 0;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private wakeTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private manualClose = false;
  private lastReconnectToken = '';
  private lastNickname = '';
  private lastCharacterId: CharacterId = 0;
  private lastSpeedPreset: SpeedPresetValue = DEFAULT_SPEED_PRESET;

  public constructor(endpoints: ClientEndpoints, callbacks: NetworkClientCallbacks) {
    this.endpoints = endpoints;
    this.callbacks = callbacks;
  }

  public get connectionState(): ConnectionState {
    return this.state;
  }

  public get currentRttMs(): number {
    return this.rttMs;
  }

  public get reconnectToken(): string {
    return this.lastReconnectToken;
  }

  public setSessionToken(token: string): void {
    this.lastReconnectToken = token;
  }

  public async connect(): Promise<void> {
    this.manualClose = false;
    this.clearTimers();
    this.setState('connecting');

    // Detect Render free-tier cold start if /health takes longer than 2.5s.
    this.wakeTimer = setTimeout(() => {
      if (this.state === 'connecting') {
        this.setState('waking');
      }
    }, 2500);

    try {
      await fetch(`${this.endpoints.apiBaseUrl}/health`, { method: 'GET' });
    } catch {
      // Proceed to WebSocket attempt even if health probe fails temporarily.
    } finally {
      if (this.wakeTimer !== null) {
        clearTimeout(this.wakeTimer);
        this.wakeTimer = null;
      }
    }

    if (this.manualClose) {
      return;
    }

    this.openSocket();
  }

  public joinRoom(
    nickname: string,
    characterId: CharacterId,
    reconnectToken = '',
    roomCode = '',
    speedPreset: SpeedPresetValue = DEFAULT_SPEED_PRESET,
  ): void {
    this.lastNickname = nickname;
    this.lastCharacterId = characterId;
    this.lastReconnectToken = reconnectToken;
    this.lastSpeedPreset = speedPreset;
    this.send({
      kind: 'joinRoom',
      nickname,
      characterId,
      reconnectToken,
      roomCode,
      speedPreset,
    });
  }

  public sendStartMatch(): void {
    this.send({ kind: 'startMatch' });
  }

  public leaveRoom(): void {
    this.lastReconnectToken = '';
    this.lastNickname = '';
    if (this.ws !== null) {
      this.ws.close();
      this.ws = null;
    }
    this.openSocket();
  }

  public sendInput(inputSeq: number, jetpackHeld: boolean): void {
    this.send({ kind: 'playerInput', inputSeq, jetpackHeld });
  }

  public sendRematch(): void {
    this.send({ kind: 'rematchRequest' });
  }

  public async fetchLeaderboard(limit = 5): Promise<LeaderboardEntryDto[]> {
    try {
      const res = await fetch(`${this.endpoints.apiBaseUrl}/leaderboard?limit=${String(limit)}`, {
        method: 'GET',
      });
      if (!res.ok) {
        return [];
      }
      const data = (await res.json()) as { readonly entries?: readonly LeaderboardEntryDto[] };
      return data.entries !== undefined ? [...data.entries] : [];
    } catch {
      return [];
    }
  }

  public disconnect(): void {
    this.manualClose = true;
    this.clearTimers();
    if (this.ws !== null) {
      this.ws.close();
      this.ws = null;
    }
    this.framer.reset();
    this.setState('idle');
  }

  private openSocket(): void {
    if (this.ws !== null) {
      this.ws.close();
      this.ws = null;
    }
    this.framer.reset();

    const socket = new WebSocket(this.endpoints.wsUrl);
    socket.binaryType = 'arraybuffer';
    this.ws = socket;

    socket.onopen = (): void => {
      if (this.ws !== socket) {
        return;
      }
      this.setState('connected');
      this.startPingLoop();
      if (this.lastReconnectToken.length > 0 && this.lastNickname.length > 0) {
        this.joinRoom(
          this.lastNickname,
          this.lastCharacterId,
          this.lastReconnectToken,
          '',
          this.lastSpeedPreset,
        );
      }
    };

    socket.onmessage = (event: MessageEvent): void => {
      if (!(event.data instanceof ArrayBuffer)) {
        return;
      }
      const results = this.framer.push(new Uint8Array(event.data));
      for (const result of results) {
        if (!result.ok) {
          continue;
        }
        const message = result.frame.message;
        if (message.kind === 'pong') {
          this.rttMs = Math.max(1, Math.round(Date.now() - message.clientTimeMs));
          this.callbacks.onStateChange(this.state, this.rttMs);
          continue;
        }
        if (message.kind === 'welcome') {
          this.lastReconnectToken = message.reconnectToken;
        }
        this.callbacks.onMessage(message);
      }
    };

    socket.onclose = (): void => {
      if (this.ws !== socket) {
        return;
      }
      this.ws = null;
      this.stopPingLoop();
      if (this.manualClose) {
        return;
      }
      this.setState('reconnecting');
      this.reconnectTimer = setTimeout(() => {
        this.reconnectTimer = null;
        this.openSocket();
      }, 2000);
    };

    socket.onerror = (): void => {
      if (this.ws !== socket) {
        return;
      }
      this.setState(this.manualClose ? 'idle' : 'offline');
    };
  }

  private send(message: ProtocolMessage): void {
    if (this.ws === null || this.ws.readyState !== WebSocket.OPEN) {
      return;
    }
    this.seq = (this.seq + 1) >>> 0;
    const frame = encodePacket(message, this.seq);
    this.ws.send(frame);
  }

  private startPingLoop(): void {
    this.stopPingLoop();
    this.send({ kind: 'ping', clientTimeMs: Date.now() });
    this.pingTimer = setInterval(() => {
      this.send({ kind: 'ping', clientTimeMs: Date.now() });
    }, 2000);
  }

  private stopPingLoop(): void {
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private clearTimers(): void {
    this.stopPingLoop();
    if (this.wakeTimer !== null) {
      clearTimeout(this.wakeTimer);
      this.wakeTimer = null;
    }
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private setState(next: ConnectionState): void {
    this.state = next;
    this.callbacks.onStateChange(next, this.rttMs);
  }
}
