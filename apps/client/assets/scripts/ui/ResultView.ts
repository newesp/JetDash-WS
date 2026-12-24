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
import { DESIGN_HEIGHT, DESIGN_WIDTH, PALETTE, hexColor } from '../config';
import type { CharacterId, MatchResultEntry } from '../vendor/protocol/index';

export interface ResultCallbacks {
  readonly onRematch: () => void;
  readonly onBackToLobby: () => void;
}

/**
 * Celebratory 3-step candy Podium screen displaying top 3 animal sprites,
 * player score breakdown, and rematch / lobby controls.
 */
export class ResultView {
  public readonly root: Node;
  private readonly headlineLabel: Label;
  private readonly summaryLabel: Label;
  private readonly podiumNames: Label[] = [];
  private readonly podiumScores: Label[] = [];
  private readonly podiumSprites: Sprite[] = [];
  private readonly spriteFrames = new Map<CharacterId, SpriteFrame>();

  public constructor(parent: Node, callbacks: ResultCallbacks) {
    this.root = new Node('ResultLayer');
    this.root.addComponent(UITransform).setContentSize(DESIGN_WIDTH, DESIGN_HEIGHT);
    parent.addChild(this.root);

    const dim = new Node('Dim');
    dim.addComponent(UITransform).setContentSize(DESIGN_WIDTH, DESIGN_HEIGHT);
    dim.addComponent(BlockInputEvents);
    const dg = dim.addComponent(Graphics);
    dg.fillColor = hexColor('#0F172A', 85);
    dg.rect(-DESIGN_WIDTH * 0.6, -DESIGN_HEIGHT * 0.6, DESIGN_WIDTH * 1.2, DESIGN_HEIGHT * 1.2);
    dg.fill();
    this.root.addChild(dim);

    const card = new Node('ResultCard');
    card.addComponent(UITransform).setContentSize(600, 490);
    const cg = card.addComponent(Graphics);
    cg.fillColor = hexColor('#FFFFFF', 248);
    cg.roundRect(-300, -245, 600, 490, 32);
    cg.fill();
    this.root.addChild(card);

    this.headlineLabel = this.createLabel(
      card,
      '賽事結算！',
      30,
      PALETTE.accentPink,
      true,
      520,
      44,
    );
    this.headlineLabel.node.setPosition(0, 192, 0);

    // 3-step Podium: index 0 = 1st (center), 1 = 2nd (left), 2 = 3rd (right)
    const podiumDefs = [
      { x: 0, h: 120, color: PALETTE.goldPodium, rankText: '1' },
      { x: -165, h: 90, color: PALETTE.silverPodium, rankText: '2' },
      { x: 165, h: 72, color: PALETTE.bronzePodium, rankText: '3' },
    ];

    podiumDefs.forEach((def, idx) => {
      const col = new Node(`Podium_${def.rankText}`);
      col.setPosition(def.x, -45, 0);
      const pg = col.addComponent(Graphics);
      pg.fillColor = hexColor(def.color);
      pg.roundRect(-62, 0, 124, def.h, 16);
      pg.fill();

      const rankNum = this.createLabel(col, def.rankText, 28, PALETTE.inkDark, true, 80, 36);
      rankNum.node.setPosition(0, def.h - 26, 0);

      const scoreLabel = this.createLabel(col, '0', 14, PALETTE.inkDark, true, 110, 24);
      scoreLabel.node.setPosition(0, 22, 0);
      this.podiumScores.push(scoreLabel);

      const nameLabel = this.createLabel(col, '-', 14, PALETTE.inkDark, true, 130, 24);
      nameLabel.node.setPosition(0, def.h + 18, 0);
      this.podiumNames.push(nameLabel);

      const spNode = new Node('Avatar');
      spNode.setPosition(0, def.h + 68, 0);
      spNode.addComponent(UITransform).setContentSize(82, 82);
      const sp = spNode.addComponent(Sprite);
      sp.sizeMode = Sprite.SizeMode.CUSTOM;
      col.addChild(spNode);
      this.podiumSprites.push(sp);

      card.addChild(col);
      void idx;
    });

    const summaryBox = new Node('SummaryBox');
    summaryBox.setPosition(0, -106, 0);
    const sg = summaryBox.addComponent(Graphics);
    sg.fillColor = hexColor('#FFFBEB');
    sg.roundRect(-240, -24, 480, 48, 16);
    sg.fill();
    this.summaryLabel = this.createLabel(summaryBox, '', 16, PALETTE.inkDark, true, 460, 34);
    card.addChild(summaryBox);

    // Buttons
    const rematchNode = this.createButton(card, '再來一局', -115, -184, 200, 50, PALETTE.accentSky);
    rematchNode.on(Button.EventType.CLICK, () => {
      callbacks.onRematch();
    });

    const lobbyNode = this.createButton(card, '返回大廳', 115, -184, 200, 50, PALETTE.accentPink);
    lobbyNode.on(Button.EventType.CLICK, () => {
      callbacks.onBackToLobby();
    });

    this.root.active = false;
  }

  public setSpriteFrames(frames: Map<CharacterId, SpriteFrame>): void {
    this.spriteFrames.clear();
    for (const [id, frame] of frames) {
      this.spriteFrames.set(id, frame);
    }
  }

  public show(entries: readonly MatchResultEntry[], localRacerId: number): void {
    const mine = entries.find((e) => e.racerId === localRacerId);
    if (mine !== undefined) {
      this.headlineLabel.string =
        mine.rank === 1 ? '🏆 第 1 名！衝線冠軍' : `完成比賽！第 ${String(mine.rank)} 名`;
      const sec = (mine.finishTimeMs / 1000).toFixed(1);
      this.summaryLabel.string = `總分 ${String(mine.score)}  •  星星 ×${String(mine.stars)}  •  ${sec}s`;
    } else {
      this.headlineLabel.string = '比賽結束！';
      this.summaryLabel.string = '';
    }

    for (let i = 0; i < 3; i += 1) {
      const entry = entries[i];
      const nameLabel = this.podiumNames[i];
      const scoreLabel = this.podiumScores[i];
      const sprite = this.podiumSprites[i];
      if (nameLabel === undefined || scoreLabel === undefined || sprite === undefined) {
        continue;
      }
      if (entry === undefined) {
        nameLabel.string = '-';
        scoreLabel.string = '';
        sprite.node.active = false;
        continue;
      }
      nameLabel.string = entry.racerId === localRacerId ? `★ ${entry.nickname}` : entry.nickname;
      scoreLabel.string = `${String(entry.score)} 分`;
      const frame = this.spriteFrames.get(entry.characterId);
      if (frame !== undefined) {
        sprite.node.layer = this.root.layer;
        sprite.node.active = true;
        sprite.sizeMode = Sprite.SizeMode.CUSTOM;
        sprite.spriteFrame = frame;
        sprite.node.getComponent(UITransform)?.setContentSize(82, 82);
      } else {
        sprite.node.active = false;
      }
    }

    this.root.active = true;
  }

  public hide(): void {
    this.root.active = false;
  }

  private createButton(
    parent: Node,
    label: string,
    x: number,
    y: number,
    w: number,
    h: number,
    colorHex: string,
  ): Node {
    const node = new Node(`Btn_${label}`);
    node.addComponent(UITransform).setContentSize(w, h);
    node.setPosition(x, y, 0);
    const g = node.addComponent(Graphics);
    g.fillColor = hexColor(colorHex);
    g.roundRect(-w * 0.5, -h * 0.5, w, h, h * 0.5);
    g.fill();
    this.createLabel(node, label, 18, '#FFFFFF', true, w - 16, h - 8);
    const btn = node.addComponent(Button);
    btn.transition = Button.Transition.SCALE;
    btn.zoomScale = 0.95;
    parent.addChild(node);
    return node;
  }

  private createLabel(
    parent: Node,
    text: string,
    fontSize: number,
    colorHex: string,
    isBold: boolean,
    w: number,
    h: number,
  ): Label {
    const node = new Node('Label');
    node.addComponent(UITransform).setContentSize(w, h);
    const label = node.addComponent(Label);
    label.string = text;
    label.fontSize = fontSize;
    label.lineHeight = fontSize + 4;
    label.isBold = isBold;
    label.color = hexColor(colorHex);
    label.horizontalAlign = Label.HorizontalAlign.CENTER;
    label.verticalAlign = Label.VerticalAlign.CENTER;
    parent.addChild(node);
    return label;
  }
}
