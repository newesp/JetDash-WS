import { EventKeyboard, Input, KeyCode, Node, input } from 'cc';
import {
  CAMERA_PLAYER_OFFSET_X,
  PALETTE,
  WORLD_PX_PER_METER,
  resolveClientConfig,
  resolveInitialRoomCode,
  updateBrowserRoomParam,
} from './config';
import { AudioSynth } from './core/AudioSynth';
import { NetworkClient } from './core/NetworkClient';
import { extractPortraitFrames, loadRacerSpriteSets } from './core/ResourceLoader';
import { BackgroundRenderer } from './render/BackgroundRenderer';
import { CourseRenderer } from './render/CourseRenderer';
import { RacerView, type RacerRenderState } from './render/RacerView';
import { HudView, type HudRacerProgress } from './ui/HudView';
import { LobbyView } from './ui/LobbyView';
import { ResultView } from './ui/ResultView';
import {
  BASE_SPEED_X,
  ClientPredictor,
  DEFAULT_COURSE_LENGTH_M,
  FIXED_DT,
  SnapshotInterpolator,
  generateCourse,
  type RacerState,
} from './vendor/game-core/index';
import {
  MatchEventType,
  MatchPhase,
  RacerFlag,
  type CharacterId,
  type MatchPhaseValue,
  type ProtocolMessage,
  type RacerProfile,
} from './vendor/protocol/index';

export interface SceneLayers {
  readonly background: Node;
  readonly course: Node;
  readonly racers: Node;
  readonly particles: Node;
  readonly hud: Node;
  readonly lobby: Node;
  readonly result: Node;
  readonly touchStage: Node;
}

interface MutableRacerRenderState {
  racerId: number;
  characterId: CharacterId;
  nickname: string;
  isLocal: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  flags: number;
}

interface MutableHudRacerProgress {
  racerId: number;
  characterId: CharacterId;
  progress: number;
  isLocal: boolean;
}

/**
 * Coordinates WebSocket networking, unified PC/mobile input, 60 fps interpolated local
 * prediction, server-timeline remote interpolation, multi-frame animation, SFX, and UI.
 */
export class JetDashGameController {
  private readonly audio = new AudioSynth();
  private readonly network: NetworkClient;
  private readonly background: BackgroundRenderer;
  private readonly course: CourseRenderer;
  private readonly racerView: RacerView;
  private readonly lobbyView: LobbyView;
  private readonly hudView: HudView;
  private readonly resultView: ResultView;
  private readonly interpolator = new SnapshotInterpolator(140);
  private readonly touchStage: Node;

  private phase: MatchPhaseValue = MatchPhase.WAITING;
  private localRacerId = 0;
  private courseLengthM = DEFAULT_COURSE_LENGTH_M;
  private racerProfiles = new Map<number, RacerProfile>();
  private predictor: ClientPredictor | null = null;
  private jetpackHeld = false;
  private inputSeq = 0;
  private inputAccum = 0;
  private cameraX = 0;
  private ambientScrollX = 0;
  private countdownRemainingMs = 0;
  private lastCountdownSec = -1;
  private localStars = 0;
  private localFlags = 0;
  private starCombo = 0;
  private starComboTimer = 0;
  private readonly renderStatesScratch: RacerRenderState[] = [];
  private readonly progressListScratch: HudRacerProgress[] = [];
  private readonly renderStatePool = new Map<number, MutableRacerRenderState>();
  private readonly progressPool = new Map<number, MutableHudRacerProgress>();

  public constructor(layers: SceneLayers) {
    this.touchStage = layers.touchStage;
    this.background = new BackgroundRenderer(layers.background);
    this.course = new CourseRenderer(layers.course);
    this.racerView = new RacerView(layers.racers, layers.particles);

    this.network = new NetworkClient(resolveClientConfig(), {
      onStateChange: (state, rttMs) => {
        this.lobbyView.setConnectionState(state, rttMs);
      },
      onMessage: (message) => {
        this.handleServerMessage(message);
      },
    });

    const initialRoomCode = resolveInitialRoomCode();
    this.lobbyView = new LobbyView(
      layers.lobby,
      {
        onQuickMatchClick: (nickname, characterId) => {
          this.audio.unlock();
          updateBrowserRoomParam('');
          this.network.joinRoom(nickname, characterId, '', '');
          this.lobbyView.setVisible(false);
          this.hudView.setVisible(true);
          this.hudView.showBanner('配對中...', PALETTE.accentSky);
        },
        onCreateFriendRoomClick: (nickname, characterId) => {
          this.audio.unlock();
          this.network.joinRoom(nickname, characterId, '', 'CREATE');
        },
        onJoinFriendRoomClick: (nickname, characterId, roomCode) => {
          this.audio.unlock();
          this.network.joinRoom(nickname, characterId, '', roomCode);
        },
        onStartPrivateMatchClick: () => {
          this.audio.unlock();
          this.network.sendStartMatch();
        },
        onLeavePrivateRoomClick: () => {
          updateBrowserRoomParam('');
          this.network.leaveRoom();
          this.course.clearActive();
          this.racerView.clear();
          this.renderStatePool.clear();
          this.progressPool.clear();
          this.phase = MatchPhase.WAITING;
          this.hudView.setVisible(false);
          this.lobbyView.showMainLobby('');
          void this.refreshLeaderboard();
        },
      },
      initialRoomCode,
    );

    this.hudView = new HudView(layers.hud, () => this.audio.toggleMute());
    this.hudView.setVisible(false);

    this.resultView = new ResultView(layers.result, {
      onRematch: () => {
        this.audio.unlock();
        this.resultView.hide();
        this.network.sendRematch();
      },
      onBackToLobby: () => {
        this.resultView.hide();
        this.hudView.setVisible(false);
        updateBrowserRoomParam('');
        this.network.leaveRoom();
        this.lobbyView.showMainLobby('');
        this.course.clearActive();
        this.racerView.clear();
        this.renderStatePool.clear();
        this.progressPool.clear();
        this.phase = MatchPhase.WAITING;
        void this.refreshLeaderboard();
      },
    });

    this.bindInputs();
    void this.bootstrapAsync();
  }

  public tick(dt: number): void {
    const safeDt = Math.min(0.05, Math.max(0, dt));

    if (this.starComboTimer > 0) {
      this.starComboTimer -= safeDt;
      if (this.starComboTimer <= 0) {
        this.starCombo = 0;
      }
    }

    if (this.phase === MatchPhase.COUNTDOWN) {
      this.updateCountdown(safeDt);
      return;
    }

    if (this.phase !== MatchPhase.RACING) {
      this.ambientScrollX += safeDt * 6;
      this.background.update(this.ambientScrollX);
      return;
    }

    // Send input at fixed 20 Hz + advance local deterministic predictor.
    this.inputAccum += safeDt;
    while (this.inputAccum >= FIXED_DT) {
      this.inputAccum -= FIXED_DT;
      this.inputSeq += 1;
      this.network.sendInput(this.inputSeq, this.jetpackHeld);
      this.predictor?.applyInput(
        { inputSeq: this.inputSeq, jetpackHeld: this.jetpackHeld },
        FIXED_DT,
      );
      if (this.jetpackHeld && (this.predictor?.pose.energy ?? 0) > 0.02) {
        this.audio.playJetpackTick();
      }
    }

    const renderAlpha = this.inputAccum / FIXED_DT;
    const sampled = this.interpolator.sample(Date.now());
    this.renderStatesScratch.length = 0;
    this.progressListScratch.length = 0;
    let localRenderEnergy = 1;
    let localRenderX = 0;
    let localRenderState: RacerRenderState | null = null;

    for (const [racerId, profile] of this.racerProfiles) {
      const isLocal = racerId === this.localRacerId;
      const remote = sampled.get(racerId);
      if (isLocal && this.predictor !== null) {
        const pose = this.predictor.sampleRenderPose(renderAlpha, safeDt);
        localRenderEnergy = pose.energy;
        localRenderX = pose.x;
        this.cameraX = pose.x - CAMERA_PLAYER_OFFSET_X / WORLD_PX_PER_METER;
        localRenderState = this.acquireRenderState(
          racerId,
          profile.characterId,
          profile.nickname,
          true,
          pose.x,
          pose.y,
          pose.vx,
          pose.vy,
          (pose.jetting ? RacerFlag.JETTING : 0) | this.localFlags,
        );
        this.progressListScratch.push(
          this.acquireProgress(racerId, profile.characterId, pose.x / this.courseLengthM, true),
        );
      } else if (remote !== undefined) {
        this.renderStatesScratch.push(
          this.acquireRenderState(
            racerId,
            profile.characterId,
            profile.nickname,
            false,
            remote.x,
            remote.y,
            remote.vx,
            remote.vy,
            remote.flags,
          ),
        );
        this.progressListScratch.push(
          this.acquireProgress(racerId, profile.characterId, remote.x / this.courseLengthM, false),
        );
      }
    }

    // Push local racer last so it renders on top without needing Array.sort().
    if (localRenderState !== null) {
      this.renderStatesScratch.push(localRenderState);
    }

    this.background.update(this.cameraX);
    this.course.update(this.cameraX, safeDt);
    this.racerView.updateRacers(this.renderStatesScratch, this.cameraX, safeDt);

    // O(N) rank computation (zero array clone/sort allocations per frame).
    let rank = 1;
    for (let i = 0; i < this.renderStatesScratch.length; i += 1) {
      const r = this.renderStatesScratch[i];
      if (r !== undefined && !r.isLocal && r.x > localRenderX) {
        rank += 1;
      }
    }
    this.hudView.update(
      safeDt,
      rank,
      this.localStars,
      localRenderEnergy,
      this.network.currentRttMs,
      this.progressListScratch,
    );
  }

  public dispose(): void {
    this.unbindInputs();
    this.network.disconnect();
    this.course.clearActive();
    this.racerView.clear();
    this.renderStatePool.clear();
    this.progressPool.clear();
  }

  private acquireRenderState(
    racerId: number,
    characterId: CharacterId,
    nickname: string,
    isLocal: boolean,
    x: number,
    y: number,
    vx: number,
    vy: number,
    flags: number,
  ): RacerRenderState {
    let slot = this.renderStatePool.get(racerId);
    if (slot === undefined) {
      slot = { racerId, characterId, nickname, isLocal, x, y, vx, vy, flags };
      this.renderStatePool.set(racerId, slot);
    } else {
      slot.characterId = characterId;
      slot.nickname = nickname;
      slot.isLocal = isLocal;
      slot.x = x;
      slot.y = y;
      slot.vx = vx;
      slot.vy = vy;
      slot.flags = flags;
    }
    return slot;
  }

  private acquireProgress(
    racerId: number,
    characterId: CharacterId,
    progress: number,
    isLocal: boolean,
  ): HudRacerProgress {
    let slot = this.progressPool.get(racerId);
    if (slot === undefined) {
      slot = { racerId, characterId, progress, isLocal };
      this.progressPool.set(racerId, slot);
    } else {
      slot.characterId = characterId;
      slot.progress = progress;
      slot.isLocal = isLocal;
    }
    return slot;
  }

  private updateCountdown(dt: number): void {
    this.countdownRemainingMs = Math.max(0, this.countdownRemainingMs - dt * 1000);
    const sec = Math.max(1, Math.ceil(this.countdownRemainingMs / 1000));
    if (sec !== this.lastCountdownSec) {
      this.lastCountdownSec = sec;
      this.audio.playCountdown(false);
      const color =
        sec === 1 ? PALETTE.accentOrange : sec === 2 ? PALETTE.accentAmber : PALETTE.accentPink;
      this.hudView.showBanner(`${String(sec)}`, color);
    }

    // Keep camera framed on the starting line with racers visibly lined up and waiting.
    this.cameraX = -CAMERA_PLAYER_OFFSET_X / WORLD_PX_PER_METER;
    this.background.update(this.cameraX);
    this.course.update(this.cameraX, dt);

    this.renderStatesScratch.length = 0;
    this.progressListScratch.length = 0;
    let localStaging: RacerRenderState | null = null;
    let idx = 0;
    for (const [racerId, profile] of this.racerProfiles) {
      const isLocal = racerId === this.localRacerId;
      const state = this.acquireRenderState(
        racerId,
        profile.characterId,
        profile.nickname,
        isLocal,
        isLocal ? 0 : -1.2 - idx * 0.45,
        0,
        0,
        0,
        0,
      );
      if (isLocal) {
        localStaging = state;
      } else {
        this.renderStatesScratch.push(state);
      }
      this.progressListScratch.push(this.acquireProgress(racerId, profile.characterId, 0, isLocal));
      idx += 1;
    }
    if (localStaging !== null) {
      this.renderStatesScratch.push(localStaging);
    }
    this.racerView.updateRacers(this.renderStatesScratch, this.cameraX, dt);
    this.hudView.update(dt, 1, 0, 1, this.network.currentRttMs, this.progressListScratch);
  }

  private async bootstrapAsync(): Promise<void> {
    const spritesTask = loadRacerSpriteSets().then((spriteSets) => {
      const portraits = extractPortraitFrames(spriteSets);
      this.racerView.setSpriteSets(spriteSets);
      this.lobbyView.setSpriteFrames(portraits);
      this.resultView.setSpriteFrames(portraits);
    });
    const networkTask = this.network.connect().then(() => this.refreshLeaderboard());
    await Promise.all([spritesTask, networkTask]);
  }

  private async refreshLeaderboard(): Promise<void> {
    const entries = await this.network.fetchLeaderboard(5);
    this.lobbyView.setLeaderboard(entries);
  }

  private handleServerMessage(msg: ProtocolMessage): void {
    switch (msg.kind) {
      case 'welcome':
        this.localRacerId = msg.racerId;
        this.courseLengthM = msg.courseLengthM;
        this.course.setCourse(generateCourse(msg.courseSeed, msg.courseLengthM));
        break;

      case 'roomState':
        this.phase = msg.phase;
        this.courseLengthM = msg.courseLengthM;
        this.racerProfiles.clear();
        for (const profile of msg.racers) {
          this.racerProfiles.set(profile.racerId, profile);
        }

        if (msg.phase === MatchPhase.WAITING && msg.roomCode.length > 0) {
          updateBrowserRoomParam(msg.roomCode);
          this.resultView.hide();
          this.hudView.setVisible(false);
          this.lobbyView.showWaitingRoom(
            msg.roomCode,
            msg.racers,
            this.localRacerId,
            msg.hostRacerId,
          );
        } else if (msg.phase === MatchPhase.COUNTDOWN) {
          this.course.setCourse(generateCourse(msg.courseSeed, msg.courseLengthM));
          this.lobbyView.setVisible(false);
          this.resultView.hide();
          this.hudView.setVisible(true);
          this.countdownRemainingMs = msg.countdownMs;
          const sec = Math.max(1, Math.ceil(msg.countdownMs / 1000));
          if (sec !== this.lastCountdownSec) {
            this.lastCountdownSec = sec;
            this.audio.playCountdown(false);
            const color =
              sec === 1
                ? PALETTE.accentOrange
                : sec === 2
                  ? PALETTE.accentAmber
                  : PALETTE.accentPink;
            this.hudView.showBanner(`${String(sec)}`, color);
          }
        } else if (msg.phase === MatchPhase.RACING) {
          this.lobbyView.setVisible(false);
          this.lastCountdownSec = -1;
          this.countdownRemainingMs = 0;
          this.localStars = 0;
          this.localFlags = 0;
          this.starCombo = 0;
          this.starComboTimer = 0;
          this.inputSeq = 0;
          this.inputAccum = 0;
          this.interpolator.clear();
          this.initPredictor();
          this.audio.playCountdown(true);
          this.hudView.showBanner('GO!', PALETTE.accentMint, 0.85);
        }
        break;

      case 'matchSnapshot': {
        this.interpolator.push(msg, Date.now());
        const mine = msg.racers.find((r) => r.racerId === this.localRacerId);
        if (mine !== undefined) {
          this.localStars = mine.stars;
          this.localFlags =
            mine.flags & (RacerFlag.BOOSTED | RacerFlag.STUNNED | RacerFlag.FINISHED);
          this.predictor?.reconcile(mine, FIXED_DT);
        }
        break;
      }

      case 'matchEvent':
        this.handleMatchEvent(msg.eventType, msg.actorRacerId, msg.targetId);
        break;

      case 'matchResult':
        this.phase = MatchPhase.FINISHED;
        this.jetpackHeld = false;
        this.audio.playFinish();
        this.resultView.show(msg.entries, this.localRacerId);
        void this.refreshLeaderboard();
        break;

      case 'error':
        this.hudView.setVisible(true);
        this.hudView.showBanner(
          msg.message.length > 0 ? msg.message : '連線異常',
          PALETTE.accentRed,
          2.2,
        );
        break;

      default:
        break;
    }
  }

  private handleMatchEvent(eventType: number, actorId: number, targetId: number): void {
    const pose = this.predictor?.pose;
    switch (eventType) {
      case MatchEventType.STAR_COLLECTED:
        this.course.markStarCollected(targetId);
        if (actorId === this.localRacerId && pose !== undefined) {
          this.starCombo = Math.min(8, this.starCombo + 1);
          this.starComboTimer = 1.1;
          this.audio.playStar(this.starCombo);
          this.racerView.emitBurst(pose.x, pose.y, this.cameraX, PALETTE.starGold, 6);
        }
        break;
      case MatchEventType.BOOST_PAD:
        if (actorId === this.localRacerId && pose !== undefined) {
          this.audio.playBoost();
          this.racerView.triggerSquash(actorId, 1.24);
          this.hudView.showBanner('BOOST!', PALETTE.boostPad, 0.65);
        }
        break;
      case MatchEventType.STOMP:
        if (actorId === this.localRacerId) {
          this.audio.playStomp();
          this.racerView.triggerSquash(actorId, 1.28);
          this.hudView.showBanner('STOMP!', PALETTE.accentPink, 0.7);
        } else if (targetId === this.localRacerId) {
          this.audio.playHazard();
          this.racerView.triggerSquash(targetId, 0.68);
        }
        break;
      case MatchEventType.HAZARD_HIT:
        if (actorId === this.localRacerId) {
          this.audio.playHazard();
          this.racerView.triggerSquash(actorId, 0.72);
        }
        break;
      default:
        break;
    }
  }

  private initPredictor(): void {
    const profile = this.racerProfiles.get(this.localRacerId);
    const charId: CharacterId = profile?.characterId ?? 0;
    const initial: RacerState = {
      racerId: this.localRacerId,
      characterId: charId,
      isBot: false,
      nickname: profile?.nickname ?? 'YOU',
      x: 0,
      y: 0,
      vx: BASE_SPEED_X,
      vy: 0,
      energy: 1,
      stars: 0,
      jetting: false,
      boostTimer: 0,
      stunTimer: 0,
      invulnTimer: 0,
      stompSlowTimer: 0,
      finished: false,
      finishTimeMs: 0,
      rank: 0,
      lastProcessedInputSeq: 0,
    };
    this.predictor = new ClientPredictor(initial);
  }

  private readonly onKeyDown = (event: EventKeyboard): void => {
    if (event.keyCode === KeyCode.SPACE && this.phase === MatchPhase.RACING) {
      this.audio.unlock();
      this.jetpackHeld = true;
    }
  };

  private readonly onKeyUp = (event: EventKeyboard): void => {
    if (event.keyCode === KeyCode.SPACE) {
      this.jetpackHeld = false;
    }
  };

  private readonly onPointerDown = (): void => {
    if (this.phase === MatchPhase.RACING) {
      this.audio.unlock();
      this.jetpackHeld = true;
    }
  };

  private readonly onPointerUp = (): void => {
    this.jetpackHeld = false;
  };

  private bindInputs(): void {
    input.on(Input.EventType.KEY_DOWN, this.onKeyDown, this);
    input.on(Input.EventType.KEY_UP, this.onKeyUp, this);
    this.touchStage.on(Node.EventType.TOUCH_START, this.onPointerDown, this);
    this.touchStage.on(Node.EventType.TOUCH_END, this.onPointerUp, this);
    this.touchStage.on(Node.EventType.TOUCH_CANCEL, this.onPointerUp, this);
    this.touchStage.on(Node.EventType.MOUSE_DOWN, this.onPointerDown, this);
    this.touchStage.on(Node.EventType.MOUSE_UP, this.onPointerUp, this);
  }

  private unbindInputs(): void {
    input.off(Input.EventType.KEY_DOWN, this.onKeyDown, this);
    input.off(Input.EventType.KEY_UP, this.onKeyUp, this);
    this.touchStage.off(Node.EventType.TOUCH_START, this.onPointerDown, this);
    this.touchStage.off(Node.EventType.TOUCH_END, this.onPointerUp, this);
    this.touchStage.off(Node.EventType.TOUCH_CANCEL, this.onPointerUp, this);
    this.touchStage.off(Node.EventType.MOUSE_DOWN, this.onPointerDown, this);
    this.touchStage.off(Node.EventType.MOUSE_UP, this.onPointerUp, this);
  }
}
