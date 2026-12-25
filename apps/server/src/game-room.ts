import { randomBytes, randomInt } from 'node:crypto';
import {
  BOT_DISPLAY_NAMES,
  BotController,
  DEFAULT_COURSE_LENGTH_M,
  FIXED_TICK_RATE,
  MAX_RACERS_PER_MATCH,
  MatchSimulation,
  simulationEventToMessage,
  type RacerInput,
  type RacerSetup,
} from '@jetdash/game-core';
import {
  CHARACTER_COUNT,
  DEFAULT_SPEED_PRESET,
  MatchPhase,
  ServerErrorCode,
  encodePacket,
  getSpeedPresetMetadata,
  isCharacterId,
  type CharacterId,
  type MatchPhaseValue,
  type ProtocolMessage,
  type RacerProfile,
  type SpeedPresetValue,
} from '@jetdash/protocol';
import type { LeaderboardStore } from './leaderboard.js';
import type { Logger } from './logger.js';

export interface ClientSink {
  readonly id: string;
  send(message: ProtocolMessage): void;
  sendEncoded?(template: Uint8Array, canMutate: boolean): void;
}

export interface GameRoomConfig {
  readonly maxRacers: number;
  readonly countdownMs: number;
  readonly courseLengthM: number;
  readonly reconnectGraceMs: number;
  readonly matchMaxDurationMs: number;
  readonly postFirstFinisherGraceMs: number;
  readonly postAllHumansFinishedGraceMs: number;
  readonly tickRate: number;
}

export const DEFAULT_ROOM_CONFIG: GameRoomConfig = {
  maxRacers: MAX_RACERS_PER_MATCH,
  countdownMs: 3000,
  courseLengthM: DEFAULT_COURSE_LENGTH_M,
  reconnectGraceMs: 10_000,
  matchMaxDurationMs: 90_000,
  postFirstFinisherGraceMs: 12_000,
  postAllHumansFinishedGraceMs: 2_500,
  tickRate: FIXED_TICK_RATE,
};

interface Participant {
  readonly racerId: number;
  characterId: CharacterId;
  nickname: string;
  isBot: boolean;
  reconnectToken: string;
  sink: ClientSink | undefined;
  connected: boolean;
  latestInput: { inputSeq: number; jetpackHeld: boolean };
  disconnectTimer: NodeJS.Timeout | undefined;
}

export interface JoinOutcome {
  readonly racerId: number;
  readonly reconnectToken: string;
  readonly reconnected: boolean;
}

export class GameRoom {
  public readonly roomId: string;
  public readonly roomCode: string;
  public readonly speedPreset: SpeedPresetValue;
  public readonly baseSpeedX: number;
  public readonly courseLengthM: number;
  private readonly config: GameRoomConfig;
  private readonly leaderboard: LeaderboardStore;
  private readonly logger: Logger;
  private readonly participants = new Map<number, Participant>();
  private readonly tokenToRacerId = new Map<string, number>();
  private readonly tickInputsScratch = new Map<number, RacerInput>();
  private readonly broadcastSinksScratch: ClientSink[] = [];
  private readonly onAbandoned: ((room: GameRoom) => void) | undefined;

  private nextRacerId = 1;
  private hostRacerId = 0;
  private phase: MatchPhaseValue = MatchPhase.WAITING;
  private courseSeed = randomInt(1, 0x7fffffff);
  private countdownTimer: NodeJS.Timeout | undefined;
  private countdownTickInterval: NodeJS.Timeout | undefined;
  private countdownEndsAtMs = 0;
  private tickInterval: NodeJS.Timeout | undefined;
  private simulation: MatchSimulation | undefined;
  private botController: BotController | undefined;
  private firstFinishElapsedMs: number | null = null;
  private allHumansFinishElapsedMs: number | null = null;
  private destroyed = false;

  public constructor(
    roomId: string,
    config: GameRoomConfig,
    leaderboard: LeaderboardStore,
    logger: Logger,
    roomCode = '',
    onAbandoned?: (room: GameRoom) => void,
    speedPreset: SpeedPresetValue = DEFAULT_SPEED_PRESET,
    courseLengthOverride?: number,
  ) {
    const presetMeta = getSpeedPresetMetadata(speedPreset);
    this.roomId = roomId;
    this.roomCode = roomCode;
    this.speedPreset = speedPreset;
    this.baseSpeedX = presetMeta.baseSpeedX;
    this.courseLengthM = courseLengthOverride ?? presetMeta.courseLengthM;
    this.config = config;
    this.leaderboard = leaderboard;
    this.logger = logger;
    this.onAbandoned = onAbandoned;
  }

  public get isPrivate(): boolean {
    return this.roomCode.length > 0;
  }

  public get currentPhase(): MatchPhaseValue {
    return this.phase;
  }

  public get humanCount(): number {
    let count = 0;
    for (const p of this.participants.values()) {
      if (!p.isBot) {
        count += 1;
      }
    }
    return count;
  }

  public get connectedHumanCount(): number {
    let count = 0;
    for (const p of this.participants.values()) {
      if (!p.isBot && p.connected) {
        count += 1;
      }
    }
    return count;
  }

  public get canAcceptNewPlayer(): boolean {
    return (
      !this.destroyed &&
      (this.phase === MatchPhase.WAITING || this.phase === MatchPhase.COUNTDOWN) &&
      this.humanCount < this.config.maxRacers
    );
  }

  public hasReconnectToken(token: string): boolean {
    if (token.length === 0 || this.destroyed) {
      return false;
    }
    const racerId = this.tokenToRacerId.get(token);
    if (racerId === undefined) {
      return false;
    }
    const participant = this.participants.get(racerId);
    return participant !== undefined && !participant.isBot;
  }

  public addPlayer(sink: ClientSink, nickname: string, characterId: CharacterId): JoinOutcome {
    if (this.participants.size >= this.config.maxRacers) {
      this.evictOneBot(characterId);
    }
    const racerId = this.nextRacerId;
    this.nextRacerId += 1;
    const reconnectToken = randomBytes(12).toString('hex');

    const participant: Participant = {
      racerId,
      characterId,
      nickname: sanitizeNickname(nickname, racerId),
      isBot: false,
      reconnectToken,
      sink,
      connected: true,
      latestInput: { inputSeq: 0, jetpackHeld: false },
      disconnectTimer: undefined,
    };

    this.participants.set(racerId, participant);
    this.tokenToRacerId.set(reconnectToken, racerId);

    if (this.isPrivate && this.hostRacerId === 0) {
      this.hostRacerId = racerId;
    }

    this.sendWelcome(participant, false);
    this.logger.info('room.player_joined', {
      roomId: this.roomId,
      roomCode: this.roomCode,
      racerId,
      characterId,
      phase: this.phase,
    });

    if (this.phase === MatchPhase.WAITING) {
      if (this.isPrivate) {
        // Private rooms wait for the host to press Start (or auto-start if all 6 humans arrived).
        this.broadcastRoomState();
        if (this.participants.size >= this.config.maxRacers) {
          this.startCountdown();
        }
      } else {
        this.startCountdown();
      }
    } else {
      this.broadcastRoomState();
    }

    if (
      !this.isPrivate &&
      this.phase === MatchPhase.COUNTDOWN &&
      this.humanCount >= this.config.maxRacers
    ) {
      this.startMatch();
    }

    return { racerId, reconnectToken, reconnected: false };
  }

  public handleStartMatch(racerId: number): void {
    if (this.destroyed || !this.isPrivate || this.phase !== MatchPhase.WAITING) {
      return;
    }
    const requester = this.participants.get(racerId);
    if (requester === undefined || !requester.connected) {
      return;
    }
    if (racerId !== this.hostRacerId) {
      requester.sink?.send({
        kind: 'error',
        code: ServerErrorCode.NOT_HOST,
        message: 'Only the room host can start the match',
      });
      return;
    }
    this.startCountdown();
  }

  public reconnectPlayer(sink: ClientSink, reconnectToken: string): JoinOutcome | undefined {
    const racerId = this.tokenToRacerId.get(reconnectToken);
    if (racerId === undefined) {
      return undefined;
    }
    const participant = this.participants.get(racerId);
    if (participant === undefined || participant.isBot) {
      return undefined;
    }

    if (participant.disconnectTimer !== undefined) {
      clearTimeout(participant.disconnectTimer);
      participant.disconnectTimer = undefined;
    }

    participant.sink = sink;
    participant.connected = true;

    this.sendWelcome(participant, true);
    sink.send(this.buildRoomStateMessage());

    if (this.simulation !== undefined && this.phase === MatchPhase.RACING) {
      sink.send(this.simulation.toSnapshot());
    } else if (this.simulation !== undefined && this.phase === MatchPhase.FINISHED) {
      sink.send({
        kind: 'matchResult',
        elapsedMs: this.simulation.elapsedMs,
        entries: this.simulation.computeResults(),
      });
    }

    this.logger.info('room.player_reconnected', {
      roomId: this.roomId,
      racerId,
      phase: this.phase,
    });

    return { racerId, reconnectToken, reconnected: true };
  }

  public handleInput(racerId: number, inputSeq: number, jetpackHeld: boolean): void {
    const participant = this.participants.get(racerId);
    if (participant === undefined || participant.isBot || this.phase !== MatchPhase.RACING) {
      return;
    }
    if (inputSeq >= participant.latestInput.inputSeq) {
      participant.latestInput = { inputSeq, jetpackHeld };
    }
  }

  public handleDisconnect(racerId: number): void {
    const participant = this.participants.get(racerId);
    if (participant === undefined || participant.isBot) {
      return;
    }

    participant.connected = false;
    participant.sink = undefined;
    participant.latestInput = {
      inputSeq: participant.latestInput.inputSeq,
      jetpackHeld: false,
    };

    if (this.phase === MatchPhase.RACING) {
      if (participant.disconnectTimer !== undefined) {
        clearTimeout(participant.disconnectTimer);
      }
      participant.disconnectTimer = setTimeout(() => {
        participant.disconnectTimer = undefined;
        this.convertToBot(racerId);
      }, this.config.reconnectGraceMs);
      this.logger.info('room.player_grace_started', {
        roomId: this.roomId,
        racerId,
        graceMs: this.config.reconnectGraceMs,
      });
      return;
    }

    if (this.phase === MatchPhase.WAITING || this.phase === MatchPhase.COUNTDOWN) {
      this.tokenToRacerId.delete(participant.reconnectToken);
      this.participants.delete(racerId);
      if (this.isPrivate && racerId === this.hostRacerId) {
        this.promoteNextHost();
      }
      if (this.connectedHumanCount === 0) {
        this.clearCountdown();
        this.clearBots();
        this.phase = MatchPhase.WAITING;
      } else {
        if (this.phase === MatchPhase.COUNTDOWN) {
          this.backfillBots();
        }
        this.broadcastRoomState();
      }
    }
  }

  public handleRematch(racerId: number): void {
    if (this.destroyed || this.phase !== MatchPhase.FINISHED) {
      return;
    }
    const requester = this.participants.get(racerId);
    if (requester === undefined || !requester.connected) {
      return;
    }

    // Drop bots and disconnected humans, keep connected humans for the new Match.
    for (const [id, participant] of this.participants) {
      if (participant.disconnectTimer !== undefined) {
        clearTimeout(participant.disconnectTimer);
        participant.disconnectTimer = undefined;
      }
      if (participant.isBot || !participant.connected) {
        this.tokenToRacerId.delete(participant.reconnectToken);
        this.participants.delete(id);
      } else {
        participant.latestInput = { inputSeq: 0, jetpackHeld: false };
      }
    }

    this.simulation = undefined;
    this.botController = undefined;
    this.firstFinishElapsedMs = null;
    this.allHumansFinishElapsedMs = null;
    this.courseSeed = randomInt(1, 0x7fffffff);
    if (this.isPrivate) {
      if (!this.participants.has(this.hostRacerId)) {
        this.promoteNextHost();
      }
      this.phase = MatchPhase.WAITING;
      this.broadcastRoomState();
      return;
    }
    this.startCountdown();
  }

  private promoteNextHost(): void {
    this.hostRacerId = 0;
    for (const p of this.participants.values()) {
      if (!p.isBot && p.connected) {
        this.hostRacerId = p.racerId;
        break;
      }
    }
  }

  public destroy(): void {
    if (this.destroyed) {
      return;
    }
    this.destroyed = true;
    this.clearCountdown();
    this.clearTickLoop();
    for (const participant of this.participants.values()) {
      if (participant.disconnectTimer !== undefined) {
        clearTimeout(participant.disconnectTimer);
        participant.disconnectTimer = undefined;
      }
      participant.sink = undefined;
    }
    this.participants.clear();
    this.tokenToRacerId.clear();
  }

  private convertToBot(racerId: number): void {
    const participant = this.participants.get(racerId);
    if (participant === undefined || participant.connected || this.destroyed) {
      return;
    }
    participant.isBot = true;
    this.tokenToRacerId.delete(participant.reconnectToken);
    const simRacer = this.simulation?.getRacer(racerId);
    if (simRacer !== undefined) {
      simRacer.isBot = true;
    }
    this.logger.info('room.player_converted_to_bot', {
      roomId: this.roomId,
      racerId,
    });
    if (this.phase === MatchPhase.RACING && this.humanCount === 0) {
      this.clearTickLoop();
      this.phase = MatchPhase.FINISHED;
      this.simulation = undefined;
      this.botController = undefined;
      this.logger.info('room.match_abandoned_empty', { roomId: this.roomId });
      this.onAbandoned?.(this);
      return;
    }
    this.broadcastRoomState();
  }

  private startCountdown(): void {
    this.clearCountdown();
    this.backfillBots();
    this.phase = MatchPhase.COUNTDOWN;
    this.countdownEndsAtMs = Date.now() + this.config.countdownMs;
    this.broadcastRoomState();

    if (this.config.countdownMs >= 1000) {
      this.countdownTickInterval = setInterval(() => {
        if (!this.destroyed && this.phase === MatchPhase.COUNTDOWN) {
          this.broadcastRoomState();
        }
      }, 1000);
    }

    this.countdownTimer = setTimeout(() => {
      this.countdownTimer = undefined;
      this.startMatch();
    }, this.config.countdownMs);
  }

  private startMatch(): void {
    if (this.destroyed || this.phase === MatchPhase.RACING) {
      return;
    }
    this.clearCountdown();
    this.backfillBots();

    const setups: RacerSetup[] = [];
    for (const participant of this.participants.values()) {
      setups.push({
        racerId: participant.racerId,
        characterId: participant.characterId,
        isBot: participant.isBot,
        nickname: participant.nickname,
      });
    }

    this.simulation = new MatchSimulation({
      courseSeed: this.courseSeed,
      courseLengthM: this.courseLengthM,
      baseSpeedX: this.baseSpeedX,
      racers: setups,
    });
    this.botController = new BotController(this.courseSeed ^ 0x9e3779b9);
    this.firstFinishElapsedMs = null;
    this.allHumansFinishElapsedMs = null;
    this.phase = MatchPhase.RACING;
    this.countdownEndsAtMs = 0;

    this.broadcastRoomState();
    this.broadcast(this.simulation.toSnapshot());

    const intervalMs = Math.max(10, Math.round(1000 / this.config.tickRate));
    this.tickInterval = setInterval(() => {
      this.runTick();
    }, intervalMs);

    this.logger.info('room.match_started', {
      roomId: this.roomId,
      courseSeed: this.courseSeed,
      courseLengthM: this.courseLengthM,
      speedPreset: this.speedPreset,
      baseSpeedX: this.baseSpeedX,
      racerCount: setups.length,
    });
  }

  private runTick(): void {
    const sim = this.simulation;
    const bots = this.botController;
    if (
      this.destroyed ||
      sim === undefined ||
      bots === undefined ||
      this.phase !== MatchPhase.RACING
    ) {
      return;
    }

    this.tickInputsScratch.clear();
    for (const participant of this.participants.values()) {
      if (participant.isBot) {
        const racerState = sim.getRacer(participant.racerId);
        const jetpackHeld =
          racerState !== undefined ? bots.decideJetpack(racerState, sim.courseIndex) : false;
        participant.latestInput.inputSeq = sim.tick + 1;
        participant.latestInput.jetpackHeld = jetpackHeld;
      }
      this.tickInputsScratch.set(participant.racerId, participant.latestInput);
    }

    const events = sim.step(this.tickInputsScratch);
    for (const event of events) {
      this.broadcast(simulationEventToMessage(event));
    }

    this.broadcast(sim.toSnapshot());

    if (this.firstFinishElapsedMs === null && sim.hasAnyFinisher) {
      this.firstFinishElapsedMs = sim.elapsedMs;
    }
    if (this.allHumansFinishElapsedMs === null && sim.allHumansFinished) {
      this.allHumansFinishElapsedMs = sim.elapsedMs;
    }

    const firstFinisherGraceExpired =
      this.firstFinishElapsedMs !== null &&
      sim.elapsedMs - this.firstFinishElapsedMs >= this.config.postFirstFinisherGraceMs;
    const allHumansGraceExpired =
      this.allHumansFinishElapsedMs !== null &&
      sim.elapsedMs - this.allHumansFinishElapsedMs >= this.config.postAllHumansFinishedGraceMs;

    if (
      sim.allFinished ||
      sim.elapsedMs >= this.config.matchMaxDurationMs ||
      firstFinisherGraceExpired ||
      allHumansGraceExpired
    ) {
      this.finishMatch(sim);
    }
  }

  private finishMatch(sim: MatchSimulation): void {
    this.clearTickLoop();
    this.phase = MatchPhase.FINISHED;

    const entries = sim.computeResults();
    for (const entry of entries) {
      if (!entry.isBot) {
        this.leaderboard.record({
          nickname: entry.nickname,
          characterId: entry.characterId,
          score: entry.score,
          stars: entry.stars,
          finishTimeMs: entry.finishTimeMs,
          isBot: false,
        });
      }
    }

    this.broadcastRoomState();
    this.broadcast({
      kind: 'matchResult',
      elapsedMs: sim.elapsedMs,
      entries,
    });

    this.logger.info('room.match_finished', {
      roomId: this.roomId,
      elapsedMs: sim.elapsedMs,
      winner: entries[0]?.nickname,
    });
  }

  private evictOneBot(preferredCharacterId: CharacterId): void {
    let fallbackBotId: number | undefined;
    for (const [id, participant] of this.participants) {
      if (!participant.isBot) {
        continue;
      }
      if (participant.characterId === preferredCharacterId) {
        this.participants.delete(id);
        return;
      }
      fallbackBotId = id;
    }
    if (fallbackBotId !== undefined) {
      this.participants.delete(fallbackBotId);
    }
  }

  private clearBots(): void {
    for (const [id, participant] of this.participants) {
      if (participant.isBot) {
        this.participants.delete(id);
      }
    }
  }

  private backfillBots(): void {
    const usedCharacters = new Set<number>();
    for (const participant of this.participants.values()) {
      usedCharacters.add(participant.characterId);
    }

    while (this.participants.size < this.config.maxRacers) {
      let chosenChar: CharacterId = 0;
      for (let c = 0; c < CHARACTER_COUNT; c += 1) {
        if (!usedCharacters.has(c) && isCharacterId(c)) {
          chosenChar = c;
          break;
        }
      }
      usedCharacters.add(chosenChar);

      const racerId = this.nextRacerId;
      this.nextRacerId += 1;
      const botName = BOT_DISPLAY_NAMES[chosenChar];

      this.participants.set(racerId, {
        racerId,
        characterId: chosenChar,
        nickname: botName,
        isBot: true,
        reconnectToken: '',
        sink: undefined,
        connected: false,
        latestInput: { inputSeq: 0, jetpackHeld: false },
        disconnectTimer: undefined,
      });
    }
  }

  private sendWelcome(participant: Participant, reconnected: boolean): void {
    participant.sink?.send({
      kind: 'welcome',
      roomId: this.roomId,
      racerId: participant.racerId,
      reconnectToken: participant.reconnectToken,
      reconnected,
      courseSeed: this.courseSeed,
      courseLengthM: this.courseLengthM,
      serverTimeMs: Date.now(),
      speedPreset: this.speedPreset,
    });
  }

  private buildRoomStateMessage(): ProtocolMessage {
    const racers: RacerProfile[] = [];
    for (const p of this.participants.values()) {
      racers.push({
        racerId: p.racerId,
        characterId: p.characterId,
        isBot: p.isBot,
        nickname: p.nickname,
      });
    }
    const countdownMs =
      this.phase === MatchPhase.COUNTDOWN ? Math.max(0, this.countdownEndsAtMs - Date.now()) : 0;

    return {
      kind: 'roomState',
      phase: this.phase,
      countdownMs,
      courseSeed: this.courseSeed,
      courseLengthM: this.courseLengthM,
      racers,
      roomCode: this.roomCode,
      hostRacerId: this.hostRacerId,
      speedPreset: this.speedPreset,
    };
  }

  private broadcastRoomState(): void {
    this.broadcast(this.buildRoomStateMessage());
  }

  private broadcast(message: ProtocolMessage): void {
    this.broadcastSinksScratch.length = 0;
    let hasEncodedSink = false;
    for (const participant of this.participants.values()) {
      if (participant.connected && participant.sink !== undefined) {
        this.broadcastSinksScratch.push(participant.sink);
        if (participant.sink.sendEncoded !== undefined) {
          hasEncodedSink = true;
        }
      }
    }

    const count = this.broadcastSinksScratch.length;
    if (count === 0) {
      return;
    }

    if (hasEncodedSink) {
      const template = encodePacket(message, 0);
      for (let i = 0; i < count; i += 1) {
        const sink = this.broadcastSinksScratch[i];
        if (sink === undefined) {
          continue;
        }
        if (sink.sendEncoded !== undefined) {
          sink.sendEncoded(template, i === count - 1);
        } else {
          sink.send(message);
        }
      }
    } else {
      for (let i = 0; i < count; i += 1) {
        this.broadcastSinksScratch[i]?.send(message);
      }
    }
    this.broadcastSinksScratch.length = 0;
  }

  private clearCountdown(): void {
    if (this.countdownTimer !== undefined) {
      clearTimeout(this.countdownTimer);
      this.countdownTimer = undefined;
    }
    if (this.countdownTickInterval !== undefined) {
      clearInterval(this.countdownTickInterval);
      this.countdownTickInterval = undefined;
    }
  }

  private clearTickLoop(): void {
    if (this.tickInterval !== undefined) {
      clearInterval(this.tickInterval);
      this.tickInterval = undefined;
    }
  }
}

function sanitizeNickname(raw: string, racerId: number): string {
  const trimmed = raw.trim().slice(0, 20);
  return trimmed.length > 0 ? trimmed : `Racer #${String(racerId)}`;
}
