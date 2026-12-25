import {
  BlockInputEvents,
  Button,
  Graphics,
  Label,
  Node,
  Sprite,
  SpriteFrame,
  UITransform,
  view,
} from 'cc';
import {
  DESIGN_HEIGHT,
  DESIGN_WIDTH,
  PALETTE,
  buildRoomInviteUrl,
  hexColor,
  isFullscreenSupported,
  isTouchDevice,
  pickRandomNickname,
  toggleFullscreen,
} from '../config';
import type { ConnectionState, LeaderboardEntryDto } from '../core/NetworkClient';
import {
  CHARACTER_ROSTER,
  DEFAULT_SPEED_PRESET,
  SPEED_PRESETS,
  SpeedPreset,
  getSpeedPresetMetadata,
  isSpeedPreset,
  type CharacterId,
  type RacerProfile,
  type SpeedPresetValue,
} from '../vendor/protocol/index';

export interface LobbyCallbacks {
  readonly onQuickMatchClick: (
    nickname: string,
    characterId: CharacterId,
    speedPreset: SpeedPresetValue,
  ) => void;
  readonly onCreateFriendRoomClick: (
    nickname: string,
    characterId: CharacterId,
    speedPreset: SpeedPresetValue,
  ) => void;
  readonly onJoinFriendRoomClick: (
    nickname: string,
    characterId: CharacterId,
    roomCode: string,
    speedPreset: SpeedPresetValue,
  ) => void;
  readonly onStartPrivateMatchClick: () => void;
  readonly onLeavePrivateRoomClick: () => void;
}

const SPEED_STORAGE_KEY = 'jetdash_speed_preset';

function loadSavedSpeedPreset(): SpeedPresetValue {
  try {
    const storage = (
      globalThis as { readonly localStorage?: { getItem(key: string): string | null } }
    ).localStorage;
    const raw = storage?.getItem(SPEED_STORAGE_KEY);
    if (raw !== null && raw !== undefined) {
      const parsed = Number(raw);
      if (isSpeedPreset(parsed)) {
        return parsed;
      }
    }
  } catch {
    // Ignore storage restrictions in sandboxed environments.
  }
  return DEFAULT_SPEED_PRESET;
}

function saveSpeedPreset(preset: SpeedPresetValue): void {
  try {
    const storage = (
      globalThis as { readonly localStorage?: { setItem(key: string, value: string): void } }
    ).localStorage;
    storage?.setItem(SPEED_STORAGE_KEY, String(preset));
  } catch {
    // Ignore storage restrictions.
  }
}

const SPEED_OPTION_TEXT: Record<SpeedPresetValue, string> = {
  [SpeedPreset.SLOW]: '慢 • 輕鬆',
  [SpeedPreset.NORMAL]: '中 • 標準',
  [SpeedPreset.FAST]: '快 • 基準',
};

/**
 * Candy-pastel frosted Lobby overlay with:
 * - Render cold-start status pill
 * - 6-character sprite selector grid & random nickname generator
 * - Public Quick Match (3s auto-fill) AND Private Friend Room (?room=XXXX invite link + Host Start)
 * - In-card Private Room waiting lobby with live player roster & one-click invite link copy
 */
export class LobbyView {
  public readonly root: Node;
  private readonly dimTransform: UITransform;
  private readonly dimGraphics: Graphics;
  private readonly cardNode: Node;
  private readonly lobbyBody: Node;
  private readonly waitingBody: Node;

  private readonly statusLabel: Label;
  private readonly statusBg: Graphics;
  private readonly nicknameLabel: Label;
  private readonly leaderboardLabel: Label;
  private readonly primaryBtn: Button;
  private readonly secondaryBtn: Button;
  private readonly primaryBtnLabel: Label;
  private readonly secondaryBtnLabel: Label;
  private readonly primaryBtnBg: Graphics;
  private readonly secondaryBtnBg: Graphics;

  private readonly waitingTitleLabel: Label;
  private readonly waitingRosterLabel: Label;
  private readonly copyLinkLabel: Label;
  private readonly copyLinkBg: Graphics;
  private readonly hostStartBtn: Button;
  private readonly hostStartLabel: Label;
  private readonly hostStartBg: Graphics;

  private readonly charFrames = new Map<CharacterId, Graphics>();
  private readonly charSprites = new Map<CharacterId, Sprite>();
  private readonly speedBtnBgs = new Map<SpeedPresetValue, Graphics>();
  private readonly speedBtnLabels = new Map<SpeedPresetValue, Label>();

  private selectedCharacter: CharacterId = 0;
  private selectedSpeedPreset: SpeedPresetValue = loadSavedSpeedPreset();
  private nickname: string = pickRandomNickname();
  private invitedRoomCode: string;
  private activeRoomCode = '';
  private copyResetTimer: ReturnType<typeof setTimeout> | null = null;
  private lastConnState: ConnectionState | null = null;
  private lastConnText = '';
  private lastVisW = -1;
  private lastVisH = -1;

  public constructor(parent: Node, callbacks: LobbyCallbacks, initialRoomCode = '') {
    this.invitedRoomCode = initialRoomCode;

    this.root = new Node('LobbyLayer');
    this.root.layer = parent.layer;
    this.root.addComponent(UITransform).setContentSize(DESIGN_WIDTH, DESIGN_HEIGHT);
    parent.addChild(this.root);

    const dim = new Node('DimBackdrop');
    dim.layer = parent.layer;
    this.dimTransform = dim.addComponent(UITransform);
    dim.addComponent(BlockInputEvents);
    this.dimGraphics = dim.addComponent(Graphics);
    this.root.addChild(dim);

    // Frosted card
    const card = new Node('LobbyCard');
    this.cardNode = card;
    card.layer = parent.layer;
    card.addComponent(UITransform).setContentSize(640, 568);
    const cg = card.addComponent(Graphics);
    cg.fillColor = hexColor(PALETTE.cardBg, 245);
    cg.strokeColor = hexColor('#FFFFFF');
    cg.lineWidth = 5;
    cg.roundRect(-320, -284, 640, 568, 32);
    cg.fill();
    cg.stroke();
    this.root.addChild(card);

    const hasFullscreen = isFullscreenSupported();
    if (hasFullscreen) {
      const fsNode = new Node('FullscreenBtn');
      fsNode.layer = parent.layer;
      fsNode.setPosition(234, 240, 0);
      fsNode.addComponent(UITransform).setContentSize(136, 42);
      const fsBg = fsNode.addComponent(Graphics);
      fsBg.fillColor = hexColor(PALETTE.accentSky);
      fsBg.roundRect(-68, -21, 136, 42, 21);
      fsBg.fill();
      this.createLabel(fsNode, '⛶ 全螢幕', 18, '#FFFFFF', true, 128, 34);
      const fsBtn = fsNode.addComponent(Button);
      fsBtn.transition = Button.Transition.SCALE;
      fsBtn.zoomScale = 0.94;
      fsNode.on(Button.EventType.CLICK, () => {
        toggleFullscreen();
      });
      card.addChild(fsNode);
    }

    // Status pill (shared across Lobby & Waiting Room)
    const statusNode = new Node('StatusPill');
    statusNode.layer = parent.layer;
    statusNode.setPosition(hasFullscreen ? -68 : 0, 240, 0);
    this.statusBg = statusNode.addComponent(Graphics);
    this.statusLabel = this.createLabel(
      statusNode,
      '連線伺服器中...',
      16,
      PALETTE.inkDark,
      true,
      360,
      32,
    );
    card.addChild(statusNode);

    // Title
    const titleNode = new Node('Title');
    titleNode.layer = parent.layer;
    titleNode.setPosition(0, 192, 0);
    this.createLabel(titleNode, 'JETDASH-WS', 40, PALETTE.accentPink, true, 500, 52);
    card.addChild(titleNode);

    // --- 1. Main Lobby Body ---
    this.lobbyBody = new Node('LobbyBody');
    this.lobbyBody.layer = parent.layer;
    card.addChild(this.lobbyBody);

    const subtitleNode = new Node('Subtitle');
    subtitleNode.layer = parent.layer;
    subtitleNode.setPosition(0, 156, 0);
    this.createLabel(
      subtitleNode,
      this.invitedRoomCode.length > 0
        ? `🎉 受邀加入好友房間：${this.invitedRoomCode}（選好角色立刻進房）`
        : '單鍵噴射多人競速 • 實心水管可踩頂 • 集滿 10 金幣衝刺',
      16,
      this.invitedRoomCode.length > 0 ? PALETTE.accentMint : PALETTE.inkMuted,
      this.invitedRoomCode.length > 0,
      580,
      26,
    );
    this.lobbyBody.addChild(subtitleNode);

    // 6-character selector grid
    const gridNode = new Node('CharacterGrid');
    gridNode.layer = parent.layer;
    gridNode.setPosition(0, 78, 0);
    this.lobbyBody.addChild(gridNode);

    CHARACTER_ROSTER.forEach((meta, idx) => {
      const slotNode = new Node(`CharSlot_${meta.slug}`);
      slotNode.layer = parent.layer;
      slotNode.addComponent(UITransform).setContentSize(88, 108);
      slotNode.setPosition((idx - 2.5) * 96, 0, 0);

      const bg = slotNode.addComponent(Graphics);
      this.charFrames.set(meta.id, bg);

      const spNode = new Node('Avatar');
      spNode.layer = parent.layer;
      spNode.setPosition(0, 10, 0);
      spNode.addComponent(UITransform).setContentSize(68, 68);
      const sp = spNode.addComponent(Sprite);
      sp.sizeMode = Sprite.SizeMode.CUSTOM;
      slotNode.addChild(spNode);
      this.charSprites.set(meta.id, sp);

      const nameNode = new Node('CharName');
      nameNode.layer = parent.layer;
      nameNode.setPosition(0, -36, 0);
      this.createLabel(
        nameNode,
        meta.displayName.split(' ')[1] ?? meta.displayName,
        15,
        PALETTE.inkDark,
        true,
        88,
        22,
      );
      slotNode.addChild(nameNode);

      const btn = slotNode.addComponent(Button);
      btn.transition = Button.Transition.SCALE;
      btn.zoomScale = 0.94;
      slotNode.on(Button.EventType.CLICK, () => {
        this.selectedCharacter = meta.id;
        this.refreshCharacterBorders();
      });

      gridNode.addChild(slotNode);
    });
    this.refreshCharacterBorders();

    // Nickname bar + random button
    const nameRow = new Node('NicknameRow');
    nameRow.layer = parent.layer;
    nameRow.setPosition(0, -10, 0);
    const ng = nameRow.addComponent(Graphics);
    ng.fillColor = hexColor('#F0F9FF');
    ng.roundRect(-260, -19, 520, 38, 19);
    ng.fill();

    const nickTextNode = new Node('NicknameValue');
    nickTextNode.layer = parent.layer;
    nickTextNode.setPosition(-38, 0, 0);
    this.nicknameLabel = this.createLabel(
      nickTextNode,
      `暱稱：${this.nickname}`,
      18,
      PALETTE.inkDark,
      true,
      370,
      32,
    );
    nameRow.addChild(nickTextNode);

    const diceNode = new Node('ShuffleBtn');
    diceNode.layer = parent.layer;
    diceNode.setPosition(204, 0, 0);
    diceNode.addComponent(UITransform).setContentSize(88, 32);
    const diceBg = diceNode.addComponent(Graphics);
    diceBg.fillColor = hexColor(PALETTE.accentSky);
    diceBg.roundRect(-44, -16, 88, 32, 16);
    diceBg.fill();
    this.createLabel(diceNode, '換暱稱', 15, '#FFFFFF', true, 82, 26);
    const diceBtn = diceNode.addComponent(Button);
    diceBtn.transition = Button.Transition.SCALE;
    diceNode.on(Button.EventType.CLICK, () => {
      this.nickname = pickRandomNickname();
      this.nicknameLabel.string = `暱稱：${this.nickname}`;
    });
    nameRow.addChild(diceNode);
    this.lobbyBody.addChild(nameRow);

    // Speed preset selector row (before entering room; Fast = current baseline)
    const speedRow = new Node('SpeedRow');
    speedRow.layer = parent.layer;
    speedRow.setPosition(0, -58, 0);
    const speedBg = speedRow.addComponent(Graphics);
    speedBg.fillColor = hexColor('#F8FAFC');
    speedBg.strokeColor = hexColor('#E2E8F0');
    speedBg.lineWidth = 2;
    speedBg.roundRect(-260, -21, 520, 42, 21);
    speedBg.fill();
    speedBg.stroke();

    const speedTitle = new Node('SpeedLabel');
    speedTitle.layer = parent.layer;
    speedTitle.setPosition(-198, 0, 0);
    this.createLabel(speedTitle, '進行速度', 16, PALETTE.inkDark, true, 100, 32);
    speedRow.addChild(speedTitle);

    SPEED_PRESETS.forEach((preset, idx) => {
      const btnNode = new Node(`SpeedBtn_${String(preset.id)}`);
      btnNode.layer = parent.layer;
      btnNode.setPosition(-72 + idx * 124, 0, 0);
      btnNode.addComponent(UITransform).setContentSize(114, 34);
      const bg = btnNode.addComponent(Graphics);
      this.speedBtnBgs.set(preset.id, bg);
      const lbl = this.createLabel(
        btnNode,
        SPEED_OPTION_TEXT[preset.id],
        15,
        PALETTE.inkDark,
        true,
        110,
        28,
      );
      this.speedBtnLabels.set(preset.id, lbl);
      const btn = btnNode.addComponent(Button);
      btn.transition = Button.Transition.SCALE;
      btn.zoomScale = 0.95;
      btnNode.on(Button.EventType.CLICK, () => {
        this.selectedSpeedPreset = preset.id;
        saveSpeedPreset(preset.id);
        this.refreshSpeedButtons();
      });
      speedRow.addChild(btnNode);
    });
    this.refreshSpeedButtons();
    this.lobbyBody.addChild(speedRow);

    // Compact Top-5 Leaderboard box
    const boardBox = new Node('LeaderboardBox');
    boardBox.layer = parent.layer;
    boardBox.setPosition(0, -142, 0);
    const bb = boardBox.addComponent(Graphics);
    bb.fillColor = hexColor('#FFFBEB');
    bb.roundRect(-260, -48, 520, 96, 18);
    bb.fill();
    this.leaderboardLabel = this.createLabel(
      boardBox,
      '排行榜載入中...',
      15,
      PALETTE.inkDark,
      false,
      496,
      86,
    );
    this.leaderboardLabel.horizontalAlign = Label.HorizontalAlign.LEFT;
    this.lobbyBody.addChild(boardBox);

    // Bottom CTA row: Primary (left) + Secondary (right)
    const primaryNode = new Node('PrimaryActionBtn');
    primaryNode.layer = parent.layer;
    primaryNode.setPosition(-136, -234, 0);
    primaryNode.addComponent(UITransform).setContentSize(256, 50);
    this.primaryBtnBg = primaryNode.addComponent(Graphics);
    this.primaryBtnLabel = this.createLabel(primaryNode, '', 19, '#FFFFFF', true, 246, 40);
    this.primaryBtn = primaryNode.addComponent(Button);
    this.primaryBtn.transition = Button.Transition.SCALE;
    this.primaryBtn.zoomScale = 0.96;
    primaryNode.on(Button.EventType.CLICK, () => {
      if (this.invitedRoomCode.length > 0) {
        callbacks.onJoinFriendRoomClick(
          this.nickname,
          this.selectedCharacter,
          this.invitedRoomCode,
          this.selectedSpeedPreset,
        );
      } else {
        callbacks.onQuickMatchClick(
          this.nickname,
          this.selectedCharacter,
          this.selectedSpeedPreset,
        );
      }
    });
    this.lobbyBody.addChild(primaryNode);

    const secondaryNode = new Node('SecondaryActionBtn');
    secondaryNode.layer = parent.layer;
    secondaryNode.setPosition(136, -234, 0);
    secondaryNode.addComponent(UITransform).setContentSize(256, 50);
    this.secondaryBtnBg = secondaryNode.addComponent(Graphics);
    this.secondaryBtnLabel = this.createLabel(secondaryNode, '', 19, '#FFFFFF', true, 246, 40);
    this.secondaryBtn = secondaryNode.addComponent(Button);
    this.secondaryBtn.transition = Button.Transition.SCALE;
    this.secondaryBtn.zoomScale = 0.96;
    secondaryNode.on(Button.EventType.CLICK, () => {
      if (this.invitedRoomCode.length > 0) {
        callbacks.onQuickMatchClick(
          this.nickname,
          this.selectedCharacter,
          this.selectedSpeedPreset,
        );
      } else {
        callbacks.onCreateFriendRoomClick(
          this.nickname,
          this.selectedCharacter,
          this.selectedSpeedPreset,
        );
      }
    });
    this.lobbyBody.addChild(secondaryNode);
    this.refreshLobbyButtons();

    // --- 2. Private Room Waiting Body ---
    this.waitingBody = new Node('WaitingRoomBody');
    this.waitingBody.layer = parent.layer;
    this.waitingBody.active = false;
    card.addChild(this.waitingBody);

    const waitTitleNode = new Node('WaitingTitle');
    waitTitleNode.layer = parent.layer;
    waitTitleNode.setPosition(0, 114, 0);
    this.waitingTitleLabel = this.createLabel(
      waitTitleNode,
      '好友房間：----',
      26,
      PALETTE.accentSky,
      true,
      540,
      38,
    );
    this.waitingBody.addChild(waitTitleNode);

    const waitSubNode = new Node('WaitingSub');
    waitSubNode.layer = parent.layer;
    waitSubNode.setPosition(0, 82, 0);
    this.createLabel(
      waitSubNode,
      '複製連結傳給朋友，全員進房後由房主按下開始（空位由 Bot 補滿）',
      15,
      PALETTE.inkMuted,
      false,
      560,
      26,
    );
    this.waitingBody.addChild(waitSubNode);

    // Copy Invite Link button
    const copyNode = new Node('CopyInviteBtn');
    copyNode.layer = parent.layer;
    copyNode.setPosition(0, 38, 0);
    copyNode.addComponent(UITransform).setContentSize(340, 42);
    this.copyLinkBg = copyNode.addComponent(Graphics);
    this.drawPill(this.copyLinkBg, 340, 42, PALETTE.accentSky);
    this.copyLinkLabel = this.createLabel(
      copyNode,
      '🔗 複製好友邀請連結',
      17,
      '#FFFFFF',
      true,
      324,
      34,
    );
    const copyBtn = copyNode.addComponent(Button);
    copyBtn.transition = Button.Transition.SCALE;
    copyBtn.zoomScale = 0.96;
    copyNode.on(Button.EventType.CLICK, () => {
      this.copyInviteLink();
    });
    this.waitingBody.addChild(copyNode);

    // Live roster box
    const rosterBox = new Node('WaitingRosterBox');
    rosterBox.layer = parent.layer;
    rosterBox.setPosition(0, -76, 0);
    const rb = rosterBox.addComponent(Graphics);
    rb.fillColor = hexColor('#F8FAFC');
    rb.strokeColor = hexColor('#E2E8F0');
    rb.lineWidth = 2;
    rb.roundRect(-260, -82, 520, 164, 20);
    rb.fill();
    rb.stroke();
    this.waitingRosterLabel = this.createLabel(
      rosterBox,
      '等待玩家加入中...',
      17,
      PALETTE.inkDark,
      false,
      484,
      148,
    );
    this.waitingRosterLabel.horizontalAlign = Label.HorizontalAlign.LEFT;
    this.waitingBody.addChild(rosterBox);

    // Host Start + Leave buttons
    const hostStartNode = new Node('HostStartBtn');
    hostStartNode.layer = parent.layer;
    hostStartNode.setPosition(-76, -214, 0);
    hostStartNode.addComponent(UITransform).setContentSize(316, 50);
    this.hostStartBg = hostStartNode.addComponent(Graphics);
    this.drawPill(this.hostStartBg, 316, 50, PALETTE.accentPink);
    this.hostStartLabel = this.createLabel(
      hostStartNode,
      '開始比賽（Bot 補滿 6 人）',
      18,
      '#FFFFFF',
      true,
      304,
      38,
    );
    this.hostStartBtn = hostStartNode.addComponent(Button);
    this.hostStartBtn.transition = Button.Transition.SCALE;
    this.hostStartBtn.zoomScale = 0.96;
    hostStartNode.on(Button.EventType.CLICK, () => {
      callbacks.onStartPrivateMatchClick();
    });
    this.waitingBody.addChild(hostStartNode);

    const leaveNode = new Node('LeaveRoomBtn');
    leaveNode.layer = parent.layer;
    leaveNode.setPosition(176, -214, 0);
    leaveNode.addComponent(UITransform).setContentSize(156, 50);
    const lbBg = leaveNode.addComponent(Graphics);
    this.drawPill(lbBg, 156, 50, '#94A3B8');
    this.createLabel(leaveNode, '離開房間', 17, '#FFFFFF', true, 144, 36);
    const leaveBtn = leaveNode.addComponent(Button);
    leaveBtn.transition = Button.Transition.SCALE;
    leaveBtn.zoomScale = 0.96;
    leaveNode.on(Button.EventType.CLICK, () => {
      callbacks.onLeavePrivateRoomClick();
    });
    this.waitingBody.addChild(leaveNode);

    this.layoutResponsive();
    this.setConnectionState('connecting', 0);
  }

  public setVisible(visible: boolean): void {
    if (visible) {
      this.layoutResponsive();
    }
    this.root.active = visible;
  }

  public showMainLobby(invitedRoomCode = ''): void {
    this.invitedRoomCode = invitedRoomCode;
    this.activeRoomCode = '';
    this.lobbyBody.active = true;
    this.waitingBody.active = false;
    this.refreshLobbyButtons();
    this.layoutResponsive();
    this.root.active = true;
  }

  public showWaitingRoom(
    roomCode: string,
    racers: readonly RacerProfile[],
    localRacerId: number,
    hostRacerId: number,
    speedPreset: SpeedPresetValue = DEFAULT_SPEED_PRESET,
  ): void {
    this.activeRoomCode = roomCode;
    this.lobbyBody.active = false;
    this.waitingBody.active = true;
    this.layoutResponsive();
    this.root.active = true;

    const speedMeta = getSpeedPresetMetadata(speedPreset);
    this.waitingTitleLabel.string = `好友房間：${roomCode}（${String(racers.length)} / 6 人 • 速度：${speedMeta.label}）`;

    const lines: string[] = [];
    for (let i = 0; i < racers.length; i += 1) {
      const r = racers[i];
      if (r === undefined) {
        continue;
      }
      const charName = CHARACTER_ROSTER[r.characterId]?.displayName ?? 'Racer';
      const tags: string[] = [];
      if (r.racerId === hostRacerId) {
        tags.push('👑 房主');
      }
      if (r.racerId === localRacerId) {
        tags.push('你');
      }
      const suffix = tags.length > 0 ? ` [${tags.join(' / ')}]` : '';
      lines.push(`${String(i + 1)}. ${r.nickname}（${charName}）${suffix}`);
    }
    this.waitingRosterLabel.string = lines.join('\n');

    const isHost = localRacerId === hostRacerId;
    this.hostStartBtn.interactable = isHost;
    this.drawPill(this.hostStartBg, 316, 50, isHost ? PALETTE.accentPink : '#CBD5E1');
    this.hostStartLabel.string = isHost ? '開始比賽（Bot 補滿 6 人）' : '等待房主按下開始比賽...';
  }

  public setSpriteFrames(frames: Map<CharacterId, SpriteFrame>): void {
    for (const [id, frame] of frames) {
      const sp = this.charSprites.get(id);
      if (sp !== undefined) {
        sp.node.layer = this.root.layer;
        sp.node.active = true;
        sp.sizeMode = Sprite.SizeMode.CUSTOM;
        sp.spriteFrame = frame;
        sp.node.getComponent(UITransform)?.setContentSize(68, 68);
      }
    }
  }

  public setConnectionState(state: ConnectionState, rttMs: number): void {
    let bgHex = '#E2E8F0';
    let textColor: string = PALETTE.inkDark;
    let text = '準備連線...';
    let canJoin = false;

    switch (state) {
      case 'connected':
        bgHex = '#D1FAE5';
        textColor = '#047857';
        text = rttMs > 0 ? `● 已連線 • ${String(rttMs)}ms` : '● 已連線';
        canJoin = true;
        break;
      case 'waking':
        bgHex = '#FEF3C7';
        textColor = '#B45309';
        text = '● 喚醒伺服器中（約 30 秒冷啟動）...';
        break;
      case 'reconnecting':
        bgHex = '#FEF3C7';
        textColor = '#B45309';
        text = '● 斷線重連中...';
        break;
      case 'offline':
        bgHex = '#FEE2E2';
        textColor = '#B91C1C';
        text = '● 伺服器暫時無法連線';
        break;
      default:
        bgHex = '#E0F2FE';
        textColor = '#0369A1';
        text = '● 連線伺服器中...';
        break;
    }

    if (state === this.lastConnState && text === this.lastConnText) {
      return;
    }

    if (state !== this.lastConnState) {
      this.lastConnState = state;
      this.primaryBtn.interactable = canJoin;
      this.secondaryBtn.interactable = canJoin;
      this.statusBg.clear();
      this.statusBg.fillColor = hexColor(bgHex);
      this.statusBg.roundRect(-170, -15, 340, 30, 15);
      this.statusBg.fill();
      this.statusLabel.color = hexColor(textColor);
    }

    if (text !== this.lastConnText) {
      this.lastConnText = text;
      this.statusLabel.string = text;
    }
  }

  public setLeaderboard(entries: readonly LeaderboardEntryDto[]): void {
    if (entries.length === 0) {
      this.leaderboardLabel.string = '🏆 目前暫無紀錄，成為第一位冠軍！';
      return;
    }
    const lines = ['🏆 即時排行榜 TOP 5'];
    for (let i = 0; i < Math.min(4, entries.length); i += 1) {
      const e = entries[i];
      if (e !== undefined) {
        lines.push(
          `#${String(i + 1)}  ${e.nickname}  —  ${String(e.score)} 分  (★${String(e.stars)})`,
        );
      }
    }
    this.leaderboardLabel.string = lines.join('\n');
  }

  private refreshLobbyButtons(): void {
    if (this.invitedRoomCode.length > 0) {
      this.drawPill(this.primaryBtnBg, 256, 50, PALETTE.accentMint);
      this.primaryBtnLabel.string = `加入好友房 ${this.invitedRoomCode}`;
      this.drawPill(this.secondaryBtnBg, 256, 50, PALETTE.accentPink);
      this.secondaryBtnLabel.string = '改用快速配對';
    } else {
      this.drawPill(this.primaryBtnBg, 256, 50, PALETTE.accentPink);
      this.primaryBtnLabel.string = '快速配對（3 秒開跑）';
      this.drawPill(this.secondaryBtnBg, 256, 50, PALETTE.accentSky);
      this.secondaryBtnLabel.string = '開好友房（邀朋友）';
    }
  }

  private copyInviteLink(): void {
    if (this.activeRoomCode.length === 0) {
      return;
    }
    const inviteUrl = buildRoomInviteUrl(this.activeRoomCode);
    const nav = (
      globalThis as {
        readonly navigator?: {
          readonly clipboard?: { writeText(text: string): Promise<void> };
        };
      }
    ).navigator;

    const showCopiedFeedback = (): void => {
      this.drawPill(this.copyLinkBg, 340, 42, PALETTE.accentMint);
      this.copyLinkLabel.string = '✅ 已複製邀請連結！傳給朋友吧';
      if (this.copyResetTimer !== null) {
        clearTimeout(this.copyResetTimer);
      }
      this.copyResetTimer = setTimeout(() => {
        this.copyResetTimer = null;
        this.drawPill(this.copyLinkBg, 340, 42, PALETTE.accentSky);
        this.copyLinkLabel.string = '🔗 複製好友邀請連結';
      }, 2400);
    };

    if (nav?.clipboard !== undefined) {
      void nav.clipboard.writeText(inviteUrl).then(showCopiedFeedback, () => {
        const promptFn = (globalThis as { readonly prompt?: (msg: string, val: string) => void })
          .prompt;
        promptFn?.('複製以下好友邀請連結：', inviteUrl);
      });
    } else {
      const promptFn = (globalThis as { readonly prompt?: (msg: string, val: string) => void })
        .prompt;
      promptFn?.('複製以下好友邀請連結：', inviteUrl);
    }
  }

  private drawPill(g: Graphics, w: number, h: number, hex: string): void {
    g.clear();
    g.fillColor = hexColor(hex);
    g.roundRect(-w * 0.5, -h * 0.5, w, h, h * 0.5);
    g.fill();
  }

  private layoutResponsive(): void {
    const visible = view.getVisibleSize();
    if (visible.width === this.lastVisW && visible.height === this.lastVisH) {
      return;
    }
    this.lastVisW = visible.width;
    this.lastVisH = visible.height;

    const dimW = Math.max(DESIGN_WIDTH * 2.5, visible.width + 240);
    const dimH = Math.max(DESIGN_HEIGHT * 1.5, visible.height + 240);
    this.dimTransform.setContentSize(dimW, dimH);
    this.dimGraphics.clear();
    this.dimGraphics.fillColor = hexColor('#0F172A', 18);
    this.dimGraphics.rect(-dimW * 0.5, -dimH * 0.5, dimW, dimH);
    this.dimGraphics.fill();

    const maxScale = isTouchDevice() ? 1.22 : 1;
    const fitScale = Math.max(
      0.72,
      Math.min(maxScale, (visible.height - 20) / 568, (visible.width - 20) / 640),
    );
    this.cardNode.setScale(fitScale, fitScale, 1);
  }

  private refreshSpeedButtons(): void {
    for (const preset of SPEED_PRESETS) {
      const bg = this.speedBtnBgs.get(preset.id);
      const lbl = this.speedBtnLabels.get(preset.id);
      if (bg === undefined || lbl === undefined) {
        continue;
      }
      const active = preset.id === this.selectedSpeedPreset;
      const activeColor =
        preset.id === SpeedPreset.SLOW
          ? PALETTE.accentMint
          : preset.id === SpeedPreset.NORMAL
            ? PALETTE.accentSky
            : PALETTE.accentPink;
      this.drawPill(bg, 114, 32, active ? activeColor : '#E2E8F0');
      lbl.color = hexColor(active ? '#FFFFFF' : PALETTE.inkDark);
    }
  }

  private refreshCharacterBorders(): void {
    for (const meta of CHARACTER_ROSTER) {
      const g = this.charFrames.get(meta.id);
      if (g === undefined) {
        continue;
      }
      g.clear();
      const active = meta.id === this.selectedCharacter;
      g.fillColor = hexColor(active ? '#FFF1F2' : '#F8FAFC');
      g.strokeColor = hexColor(active ? meta.primaryHex : '#E2E8F0');
      g.lineWidth = active ? 4 : 2;
      g.roundRect(-42, -52, 84, 104, 18);
      g.fill();
      g.stroke();
    }
  }

  private createLabel(
    parent: Node,
    text: string,
    fontSize: number,
    colorHex: string,
    isBold: boolean,
    width: number,
    height: number,
  ): Label {
    const node = new Node('Label');
    node.layer = parent.layer;
    node.addComponent(UITransform).setContentSize(width, height);
    const label = node.addComponent(Label);
    label.string = text;
    label.fontSize = fontSize;
    label.lineHeight = fontSize + 5;
    label.isBold = isBold;
    label.color = hexColor(colorHex);
    label.horizontalAlign = Label.HorizontalAlign.CENTER;
    label.verticalAlign = Label.VerticalAlign.CENTER;
    parent.addChild(node);
    return label;
  }
}
