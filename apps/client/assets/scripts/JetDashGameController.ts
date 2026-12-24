import { EventKeyboard, Input, KeyCode, Node, input } from 'cc';
import {
  CAMERA_PLAYER_OFFSET_X,
  PALETTE,
  WORLD_PX_PER_METER,
  resolveClientConfig,
} from './config.js';
import { AudioSynth } from './core/AudioSynth.js';
import { NetworkClient } from './core/NetworkClient.js';
import { loadRacerSprites } from './core/ResourceLoader.js';
import { BackgroundRenderer } from './render/BackgroundRenderer.js';
import { CourseRenderer } from './render/CourseRenderer.js';
import { RacerView, type RacerRenderState } from './render/RacerView.js';
import { HudView, type HudRacerProgress } from './ui/HudView.js';
import { LobbyView } from './ui/LobbyView.js';
import { ResultView } from './ui/ResultView.js';
import {
  ClientPredictor,
  FIXED_DT,
  SnapshotInterpolator,
  generateCourse,
  type RacerState,
} from './vendor/game-core/index.js';
import {
  MatchEventType,
  MatchPhase,
  RacerFlag,
  type CharacterId,
  type MatchPhaseValue,
  type ProtocolMessage,
  type RacerProfile,
} from './vendor/protocol/index.js';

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

/**
 * Coordinates WebSocket networking, unified PC/mobile input, local prediction,
 * remote snapshot interpolation, pooled rendering, SFX, and UI state transitions.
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
  private readonly interpolator = new SnapshotInterpolator(100);
  private readonly touchStage: Node;

  private phase: MatchPhaseValue = MatchPhase.WAITING;
  private localRacerId = 0;
  private courseLengthM = 3000;
  private racerProfiles = new Map<number, RacerProfile>();
  private predictor: ClientPredictor | null = null;
  private jetpackHeld = false;
  private inputSeq = 0;
  private inputAccum = 0;
  private cameraX = 0;
  private ambientScrollX = 0;
  private lastCountdownSec = -1;
  private localStars = 0;
  private localFlags = 0;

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

    this.lobbyView = new LobbyView(layers.lobby, {
      onJoinClick: (nickname, characterId) => {
        this.audio.unlock();
        this.network.joinRoom(nickname, characterId);
        this.lobbyView.setVisible(false);
        this.hudView.setVisible(true);
        this.hudView.showBanner('配對中...', PALETTE.accentSky);
      },
    });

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
        this.lobbyView.setVisible(true);
        this.course.clearActive();
        this.racerView.clear();
        this.phase = MatchPhase.WAITING;
        void this.refreshLeaderboard();
      },
    });

    this.bindInputs();
    void this.bootstrapAsync();
  }

  public tick(dt: number): void {
    const safeDt = Math.min(0.05, Math.max(0, dt));

    if (this.phase !== MatchPhase.RACING) {
      this.ambientScrollX += safeDt * 10;
      this.background.update(this.ambientScrollX);
      return;
    }

    // Send input at fixed 20 Hz + apply immediate client-side prediction.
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

    const sampled = this.interpolator.sample(Date.now());
    const renderStates: RacerRenderState[] = [];
    const progressList: HudRacerProgress[] = [];

    for (const [racerId, profile] of this.racerProfiles) {
      const isLocal = racerId === this.localRacerId;
      const remote = sampled.get(racerId);
      if (isLocal && this.predictor !== null) {
        const pose = this.predictor.pose;
        this.cameraX = pose.x + CAMERA_PLAYER_OFFSET_X / WORLD_PX_PER_METER;
        renderStates.push({
          racerId,
          characterId: profile.characterId,
          nickname: profile.nickname,
          isLocal: true,
          x: pose.x,
          y: pose.y,
          vy: pose.vy,
          flags: (pose.jetting ? RacerFlag.JETTING : 0) | this.localFlags,
        });
        progressList.push({
          racerId,
          characterId: profile.characterId,
          progress: pose.x / this.courseLengthM,
          isLocal: true,
        });
      } else if (remote !== undefined) {
        renderStates.push({
          racerId,
          characterId: profile.characterId,
          nickname: profile.nickname,
          isLocal: false,
          x: remote.x,
          y: remote.y,
          vy: remote.vy,
          flags: remote.flags,
        });
        progressList.push({
          racerId,
          characterId: profile.characterId,
          progress: remote.x / this.courseLengthM,
          isLocal: false,
        });
      }
    }

    // Draw remote racers first, local racer on top.
    renderStates.sort((a, b) => (a.isLocal ? 1 : b.isLocal ? -1 : 0));

    this.background.update(this.cameraX);
    this.course.update(this.cameraX, safeDt);
    this.racerView.updateRacers(renderStates, this.cameraX, safeDt);

    const sortedByProgress = [...renderStates].sort((a, b) => b.x - a.x);
    const rank = Math.max(1, sortedByProgress.findIndex((r) => r.isLocal) + 1);
    const localEnergy = this.predictor?.pose.energy ?? 1;
    this.hudView.update(
      safeDt,
      rank,
      this.localStars,
      localEnergy,
      this.network.currentRttMs,
      progressList,
    );
  }

  public dispose(): void {
    this.unbindInputs();
    this.network.disconnect();
    this.course.clearActive();
    this.racerView.clear();
  }

  private async bootstrapAsync(): Promise<void> {
    const sprites = await loadRacerSprites();
    this.racerView.setSpriteFrames(sprites);
    this.lobbyView.setSpriteFrames(sprites);
    this.resultView.setSpriteFrames(sprites);
    await this.network.connect();
    await this.refreshLeaderboard();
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

        if (msg.phase === MatchPhase.COUNTDOWN) {
          this.course.setCourse(generateCourse(msg.courseSeed, msg.courseLengthM));
          this.resultView.hide();
          this.hudView.setVisible(true);
          const sec = Math.max(1, Math.ceil(msg.countdownMs / 1000));
          if (sec !== this.lastCountdownSec) {
            this.lastCountdownSec = sec;
            this.audio.playCountdown(false);
          }
          this.hudView.showBanner(`${String(sec)}`, PALETTE.accentPink);
        } else if (msg.phase === MatchPhase.RACING) {
          this.lastCountdownSec = -1;
          this.localStars = 0;
          this.localFlags = 0;
          this.inputSeq = 0;
          this.inputAccum = 0;
          this.interpolator.clear();
          this.initPredictor();
          this.audio.playCountdown(true);
          this.hudView.showBanner('GO!', PALETTE.accentMint, 0.9);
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
        this.hudView.showBanner('連線異常', PALETTE.accentRed, 1.5);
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
          this.audio.playStar();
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
      vx: 60,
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
