import {
  BlockInputEvents,
  Button,
  Graphics,
  Label,
  Node,
  Sprite,
  SpriteFrame,
  UITransform,
} from 'cc';
import { DESIGN_HEIGHT, DESIGN_WIDTH, PALETTE, hexColor, pickRandomNickname } from '../config';
import type { ConnectionState, LeaderboardEntryDto } from '../core/NetworkClient';
import { CHARACTER_ROSTER, type CharacterId } from '../vendor/protocol/index';

export interface LobbyCallbacks {
  readonly onJoinClick: (nickname: string, characterId: CharacterId) => void;
}

/**
 * Candy-pastel frosted Lobby overlay with live Render cold-start status pill,
 * 6-character sprite selector grid, random nickname generator, and Top-5 Leaderboard.
 */
export class LobbyView {
  public readonly root: Node;
  private readonly statusLabel: Label;
  private readonly statusBg: Graphics;
  private readonly nicknameLabel: Label;
  private readonly leaderboardLabel: Label;
  private readonly startBtn: Button;
  private readonly charFrames = new Map<CharacterId, Graphics>();
  private readonly charSprites = new Map<CharacterId, Sprite>();

  private selectedCharacter: CharacterId = 0;
  private nickname: string = pickRandomNickname();

  public constructor(parent: Node, callbacks: LobbyCallbacks) {
    this.root = new Node('LobbyLayer');
    this.root.addComponent(UITransform).setContentSize(DESIGN_WIDTH, DESIGN_HEIGHT);
    parent.addChild(this.root);

    // Subtle dim backdrop so the live scrolling sky remains visible.
    const dim = new Node('DimBackdrop');
    dim.addComponent(UITransform).setContentSize(DESIGN_WIDTH, DESIGN_HEIGHT);
    dim.addComponent(BlockInputEvents);
    const dg = dim.addComponent(Graphics);
    dg.fillColor = hexColor('#0F172A', 18);
    dg.rect(-DESIGN_WIDTH * 0.6, -DESIGN_HEIGHT * 0.6, DESIGN_WIDTH * 1.2, DESIGN_HEIGHT * 1.2);
    dg.fill();
    this.root.addChild(dim);

    // Frosted card
    const card = new Node('LobbyCard');
    card.addComponent(UITransform).setContentSize(640, 520);
    const cg = card.addComponent(Graphics);
    cg.fillColor = hexColor(PALETTE.cardBg, 245);
    cg.strokeColor = hexColor('#FFFFFF');
    cg.lineWidth = 5;
    cg.roundRect(-320, -260, 640, 520, 32);
    cg.fill();
    cg.stroke();
    this.root.addChild(card);

    // Status pill
    const statusNode = new Node('StatusPill');
    statusNode.setPosition(0, 214, 0);
    this.statusBg = statusNode.addComponent(Graphics);
    this.statusLabel = this.createLabel(
      statusNode,
      '連線伺服器中...',
      14,
      PALETTE.inkDark,
      true,
      360,
      30,
    );
    card.addChild(statusNode);

    // Title
    const titleNode = new Node('Title');
    titleNode.setPosition(0, 162, 0);
    this.createLabel(titleNode, 'JETDASH-WS', 42, PALETTE.accentPink, true, 500, 56);
    card.addChild(titleNode);

    const subtitleNode = new Node('Subtitle');
    subtitleNode.setPosition(0, 126, 0);
    this.createLabel(
      subtitleNode,
      '單鍵噴射多人競速 • 6 人即刻開跑 • 踩頭彈跳',
      15,
      PALETTE.inkMuted,
      false,
      500,
      26,
    );
    card.addChild(subtitleNode);

    // 6-character selector grid
    const gridNode = new Node('CharacterGrid');
    gridNode.setPosition(0, 38, 0);
    card.addChild(gridNode);

    CHARACTER_ROSTER.forEach((meta, idx) => {
      const slotNode = new Node(`CharSlot_${meta.slug}`);
      slotNode.addComponent(UITransform).setContentSize(88, 108);
      slotNode.setPosition((idx - 2.5) * 96, 0, 0);

      const bg = slotNode.addComponent(Graphics);
      this.charFrames.set(meta.id, bg);

      const spNode = new Node('Avatar');
      spNode.setPosition(0, 10, 0);
      spNode.addComponent(UITransform).setContentSize(68, 68);
      const sp = spNode.addComponent(Sprite);
      sp.sizeMode = Sprite.SizeMode.CUSTOM;
      slotNode.addChild(spNode);
      this.charSprites.set(meta.id, sp);

      const nameNode = new Node('CharName');
      nameNode.setPosition(0, -36, 0);
      this.createLabel(
        nameNode,
        meta.displayName.split(' ')[1] ?? meta.displayName,
        12,
        PALETTE.inkDark,
        true,
        84,
        20,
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
    nameRow.setPosition(0, -56, 0);
    const ng = nameRow.addComponent(Graphics);
    ng.fillColor = hexColor('#F0F9FF');
    ng.roundRect(-220, -20, 440, 40, 20);
    ng.fill();

    const nickTextNode = new Node('NicknameValue');
    nickTextNode.setPosition(-28, 0, 0);
    this.nicknameLabel = this.createLabel(
      nickTextNode,
      `暱稱：${this.nickname}`,
      16,
      PALETTE.inkDark,
      true,
      320,
      32,
    );
    nameRow.addChild(nickTextNode);

    const diceNode = new Node('ShuffleBtn');
    diceNode.setPosition(168, 0, 0);
    diceNode.addComponent(UITransform).setContentSize(82, 32);
    const diceBg = diceNode.addComponent(Graphics);
    diceBg.fillColor = hexColor(PALETTE.accentSky);
    diceBg.roundRect(-41, -16, 82, 32, 16);
    diceBg.fill();
    this.createLabel(diceNode, '換暱稱', 13, '#FFFFFF', true, 76, 26);
    const diceBtn = diceNode.addComponent(Button);
    diceBtn.transition = Button.Transition.SCALE;
    diceNode.on(Button.EventType.CLICK, () => {
      this.nickname = pickRandomNickname();
      this.nicknameLabel.string = `暱稱：${this.nickname}`;
    });
    nameRow.addChild(diceNode);
    card.addChild(nameRow);

    // Compact Top-5 Leaderboard box
    const boardBox = new Node('LeaderboardBox');
    boardBox.setPosition(0, -138, 0);
    const bb = boardBox.addComponent(Graphics);
    bb.fillColor = hexColor('#FFFBEB');
    bb.roundRect(-260, -48, 520, 96, 18);
    bb.fill();
    this.leaderboardLabel = this.createLabel(
      boardBox,
      '排行榜載入中...',
      13,
      PALETTE.inkDark,
      false,
      490,
      82,
    );
    this.leaderboardLabel.horizontalAlign = Label.HorizontalAlign.LEFT;
    card.addChild(boardBox);

    // Primary Start CTA
    const startNode = new Node('StartRaceBtn');
    startNode.setPosition(0, -218, 0);
    startNode.addComponent(UITransform).setContentSize(360, 52);
    const sb = startNode.addComponent(Graphics);
    sb.fillColor = hexColor(PALETTE.accentPink);
    sb.roundRect(-180, -26, 360, 52, 26);
    sb.fill();
    this.createLabel(startNode, '開始配對（3 秒 Bot 補滿開跑）', 18, '#FFFFFF', true, 340, 40);
    this.startBtn = startNode.addComponent(Button);
    this.startBtn.transition = Button.Transition.SCALE;
    this.startBtn.zoomScale = 0.96;
    startNode.on(Button.EventType.CLICK, () => {
      callbacks.onJoinClick(this.nickname, this.selectedCharacter);
    });
    card.addChild(startNode);
    this.setConnectionState('connecting', 0);
  }

  public setVisible(visible: boolean): void {
    this.root.active = visible;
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
    this.statusBg.clear();
    let bgHex = '#E2E8F0';
    let textColor: string = PALETTE.inkDark;
    let text = '準備連線...';

    switch (state) {
      case 'connected':
        bgHex = '#D1FAE5';
        textColor = '#047857';
        text = rttMs > 0 ? `● 已連線 • ${String(rttMs)}ms` : '● 已連線';
        this.startBtn.interactable = true;
        break;
      case 'waking':
        bgHex = '#FEF3C7';
        textColor = '#B45309';
        text = '● 喚醒伺服器中（約 30 秒冷啟動）...';
        this.startBtn.interactable = false;
        break;
      case 'reconnecting':
        bgHex = '#FEF3C7';
        textColor = '#B45309';
        text = '● 斷線重連中...';
        this.startBtn.interactable = false;
        break;
      case 'offline':
        bgHex = '#FEE2E2';
        textColor = '#B91C1C';
        text = '● 伺服器暫時無法連線';
        this.startBtn.interactable = false;
        break;
      default:
        bgHex = '#E0F2FE';
        textColor = '#0369A1';
        text = '● 連線伺服器中...';
        this.startBtn.interactable = false;
        break;
    }

    this.statusBg.fillColor = hexColor(bgHex);
    this.statusBg.roundRect(-170, -15, 340, 30, 15);
    this.statusBg.fill();
    this.statusLabel.string = text;
    this.statusLabel.color = hexColor(textColor);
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
