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
import { DESIGN_HEIGHT, DESIGN_WIDTH, PALETTE, hexColor, isTouchDevice } from '../config';
import {
  NO_HIT_BONUS,
  RANK_BONUSES,
  STAR_SCORE_VALUE,
  STOMP_SCORE_VALUE,
  computeRacerGrade,
  type RacerGrade,
} from '../vendor/game-core/index';
import type { CharacterId, MatchResultEntry } from '../vendor/protocol/index';

const GRADE_COLORS: Record<RacerGrade, string> = {
  S: '#F59E0B',
  A: '#38BDF8',
  B: '#10B981',
  C: '#94A3B8',
};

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
  private readonly dimTransform: UITransform;
  private readonly dimGraphics: Graphics;
  private readonly cardNode: Node;
  private readonly headlineLabel: Label;
  private readonly gradeBadgeBg: Graphics;
  private readonly gradeBadgeLabel: Label;
  private readonly summaryLabel: Label;
  private readonly breakdownLabel: Label;
  private readonly podiumNames: Label[] = [];
  private readonly podiumScores: Label[] = [];
  private readonly podiumSprites: Sprite[] = [];
  private readonly spriteFrames = new Map<CharacterId, SpriteFrame>();
  private lastVisW = -1;
  private lastVisH = -1;

  public constructor(parent: Node, callbacks: ResultCallbacks) {
    this.root = new Node('ResultLayer');
    this.root.addComponent(UITransform).setContentSize(DESIGN_WIDTH, DESIGN_HEIGHT);
    parent.addChild(this.root);

    const dim = new Node('Dim');
    this.dimTransform = dim.addComponent(UITransform);
    dim.addComponent(BlockInputEvents);
    this.dimGraphics = dim.addComponent(Graphics);
    this.root.addChild(dim);

    const card = new Node('ResultCard');
    this.cardNode = card;
    card.addComponent(UITransform).setContentSize(620, 514);
    const cg = card.addComponent(Graphics);
    cg.fillColor = hexColor('#FFFFFF', 248);
    cg.roundRect(-310, -257, 620, 514, 32);
    cg.fill();
    this.root.addChild(card);

    this.headlineLabel = this.createLabel(
      card,
      '賽事結算！',
      30,
      PALETTE.accentPink,
      true,
      430,
      46,
    );
    this.headlineLabel.node.setPosition(-36, 206, 0);

    // Grade Badge (S / A / B / C)
    const gradeNode = new Node('GradeBadge');
    gradeNode.setPosition(234, 204, 0);
    gradeNode.addComponent(UITransform).setContentSize(72, 54);
    this.gradeBadgeBg = gradeNode.addComponent(Graphics);
    this.gradeBadgeLabel = this.createLabel(gradeNode, 'S', 30, '#FFFFFF', true, 64, 46);
    card.addChild(gradeNode);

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

      const scoreLabel = this.createLabel(col, '0', 16, PALETTE.inkDark, true, 120, 26);
      scoreLabel.node.setPosition(0, 22, 0);
      this.podiumScores.push(scoreLabel);

      const nameLabel = this.createLabel(col, '-', 16, PALETTE.inkDark, true, 140, 26);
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
    summaryBox.setPosition(0, -110, 0);
    const sg = summaryBox.addComponent(Graphics);
    sg.fillColor = hexColor('#FFFBEB');
    sg.roundRect(-270, -34, 540, 68, 18);
    sg.fill();
    this.summaryLabel = this.createLabel(summaryBox, '', 19, PALETTE.inkDark, true, 524, 28);
    this.summaryLabel.node.setPosition(0, 14, 0);
    this.breakdownLabel = this.createLabel(summaryBox, '', 16, PALETTE.inkMuted, false, 524, 26);
    this.breakdownLabel.node.setPosition(0, -14, 0);
    card.addChild(summaryBox);

    // Buttons
    const rematchNode = this.createButton(card, '再來一局', -115, -198, 200, 50, PALETTE.accentSky);
    rematchNode.on(Button.EventType.CLICK, () => {
      callbacks.onRematch();
    });

    const lobbyNode = this.createButton(card, '返回大廳', 115, -198, 200, 50, PALETTE.accentPink);
    lobbyNode.on(Button.EventType.CLICK, () => {
      callbacks.onBackToLobby();
    });

    this.layoutResponsive();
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
      const grade = computeRacerGrade(mine.score, mine.rank);
      this.headlineLabel.string =
        mine.rank === 1 ? '🏆 第 1 名！衝線冠軍' : `完成比賽！第 ${String(mine.rank)} 名`;
      this.drawGradeBadge(grade);
      const sec = (mine.finishTimeMs / 1000).toFixed(1);
      this.summaryLabel.string = `綜合評級 ${grade}  •  總分 ${String(mine.score)}  •  完賽 ${sec}s`;

      const rankBonus = RANK_BONUSES[mine.rank - 1] ?? 100;
      const coinBonus = mine.stars * STAR_SCORE_VALUE;
      const stomps = mine.stomps ?? 0;
      const hazardHits = mine.hazardHits ?? 0;
      const parts = [
        `名次 +${String(rankBonus)}`,
        `金幣 ×${String(mine.stars)} (+${String(coinBonus)})`,
      ];
      if (stomps > 0) {
        parts.push(`踩頭 ×${String(stomps)} (+${String(stomps * STOMP_SCORE_VALUE)})`);
      }
      if (hazardHits === 0) {
        parts.push(`無傷 +${String(NO_HIT_BONUS)}`);
      } else {
        parts.push(`撞擊 ${String(hazardHits)} 次`);
      }
      this.breakdownLabel.string = parts.join('  •  ');
    } else {
      this.headlineLabel.string = '比賽結束！';
      this.drawGradeBadge('B');
      this.summaryLabel.string = '';
      this.breakdownLabel.string = '';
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
      const entryGrade = computeRacerGrade(entry.score, entry.rank);
      nameLabel.string = entry.racerId === localRacerId ? `★ ${entry.nickname}` : entry.nickname;
      scoreLabel.string = `[${entryGrade}] ${String(entry.score)} 分`;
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

    this.layoutResponsive();
    this.root.active = true;
  }

  public hide(): void {
    this.root.active = false;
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
    this.dimGraphics.fillColor = hexColor('#0F172A', 85);
    this.dimGraphics.rect(-dimW * 0.5, -dimH * 0.5, dimW, dimH);
    this.dimGraphics.fill();

    const maxScale = isTouchDevice() ? 1.32 : 1;
    const fitScale = Math.max(
      0.72,
      Math.min(maxScale, (visible.height - 24) / 514, (visible.width - 24) / 620),
    );
    this.cardNode.setScale(fitScale, fitScale, 1);
  }

  private drawGradeBadge(grade: RacerGrade): void {
    this.gradeBadgeBg.clear();
    this.gradeBadgeBg.fillColor = hexColor(GRADE_COLORS[grade]);
    this.gradeBadgeBg.roundRect(-36, -27, 72, 54, 18);
    this.gradeBadgeBg.fill();
    this.gradeBadgeLabel.string = grade;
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
    this.createLabel(node, label, 20, '#FFFFFF', true, w - 16, h - 8);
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
