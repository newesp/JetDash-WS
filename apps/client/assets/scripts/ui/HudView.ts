import { Button, Graphics, Label, Node, UITransform, view } from 'cc';
import { DESIGN_HEIGHT, DESIGN_WIDTH, PALETTE, hexColor } from '../config';
import { CHARACTER_ROSTER, type CharacterId } from '../vendor/protocol/index';

export interface HudRacerProgress {
  readonly racerId: number;
  readonly characterId: CharacterId;
  readonly progress: number;
  readonly isLocal: boolean;
}

/**
 * In-match HUD: Rank pill, Course progress bar with 6 racer dots, Star counter,
 * RTT indicator, mute toggle, animated Jetpack Energy bar, and countdown/callout banner.
 */
export class HudView {
  public readonly root: Node;
  private readonly rankNode: Node;
  private readonly progNode: Node;
  private readonly starNode: Node;
  private readonly rttNode: Node;
  private readonly muteNode: Node;
  private readonly energyPill: Node;
  private readonly hintNode: Node;
  private readonly rankLabel: Label;
  private readonly starLabel: Label;
  private readonly rttLabel: Label;
  private readonly muteLabel: Label;
  private readonly energyBar: Graphics;
  private readonly progressFill: Graphics;
  private readonly progressDots: Node[] = [];
  private readonly bannerLabel: Label;
  private readonly bannerBg: Node;
  private readonly barWidth = 340;
  private calloutTimer = 0;

  public constructor(parent: Node, onToggleMute: () => boolean) {
    this.root = new Node('HudLayer');
    this.root.addComponent(UITransform).setContentSize(DESIGN_WIDTH, DESIGN_HEIGHT);
    parent.addChild(this.root);

    // Top-left Rank pill
    this.rankNode = this.createPill(-DESIGN_WIDTH * 0.5 + 88, DESIGN_HEIGHT * 0.5 - 42, 130, 48);
    this.rankLabel = this.createLabel(
      this.rankNode,
      '#1 / 6',
      22,
      PALETTE.accentPink,
      true,
      120,
      40,
    );

    // Top-center Progress bar
    this.progNode = new Node('ProgressBar');
    this.progNode.setPosition(0, DESIGN_HEIGHT * 0.5 - 42, 0);
    const pg = this.progNode.addComponent(Graphics);
    pg.fillColor = hexColor('#FFFFFF', 225);
    pg.roundRect(-this.barWidth * 0.5, -10, this.barWidth, 20, 10);
    pg.fill();

    const fillNode = new Node('ProgressFill');
    this.progressFill = fillNode.addComponent(Graphics);
    this.progNode.addChild(fillNode);

    for (let i = 0; i < 6; i += 1) {
      const dot = new Node(`Dot_${String(i)}`);
      dot.addComponent(Graphics);
      dot.active = false;
      this.progNode.addChild(dot);
      this.progressDots.push(dot);
    }
    this.root.addChild(this.progNode);

    // Top-right Stars + RTT + Mute
    this.starNode = this.createPill(DESIGN_WIDTH * 0.5 - 245, DESIGN_HEIGHT * 0.5 - 42, 108, 44);
    this.starLabel = this.createLabel(this.starNode, '★ 0', 18, PALETTE.accentAmber, true, 96, 36);

    this.rttNode = this.createPill(DESIGN_WIDTH * 0.5 - 134, DESIGN_HEIGHT * 0.5 - 42, 92, 44);
    this.rttLabel = this.createLabel(this.rttNode, '-- ms', 14, PALETTE.accentMint, true, 82, 34);

    this.muteNode = this.createPill(DESIGN_WIDTH * 0.5 - 50, DESIGN_HEIGHT * 0.5 - 42, 52, 44);
    this.muteLabel = this.createLabel(this.muteNode, '🔊', 20, PALETTE.inkDark, false, 48, 36);
    const muteBtn = this.muteNode.addComponent(Button);
    muteBtn.transition = Button.Transition.SCALE;
    this.muteNode.on(Button.EventType.CLICK, () => {
      const muted = onToggleMute();
      this.muteLabel.string = muted ? '🔇' : '🔊';
    });

    // Bottom-left Jetpack Energy gauge
    this.energyPill = this.createPill(
      -DESIGN_WIDTH * 0.5 + 150,
      -DESIGN_HEIGHT * 0.5 + 48,
      250,
      42,
    );
    this.createLabel(this.energyPill, '噴射', 14, PALETTE.inkDark, true, 48, 28).node.setPosition(
      -88,
      0,
      0,
    );
    const barBg = new Node('EnergyBg');
    barBg.setPosition(22, 0, 0);
    const bg = barBg.addComponent(Graphics);
    bg.fillColor = hexColor('#E2E8F0');
    bg.roundRect(-86, -8, 172, 16, 8);
    bg.fill();
    this.energyBar = new Node('EnergyFill').addComponent(Graphics);
    barBg.addChild(this.energyBar.node);
    this.energyPill.addChild(barBg);

    // Bottom-right subtle hint
    this.hintNode = new Node('InputHint');
    this.hintNode.setPosition(DESIGN_WIDTH * 0.5 - 165, -DESIGN_HEIGHT * 0.5 + 48, 0);
    const hg = this.hintNode.addComponent(Graphics);
    hg.fillColor = hexColor(PALETTE.inkDark, 140);
    hg.roundRect(-130, -18, 260, 36, 18);
    hg.fill();
    this.createLabel(this.hintNode, '空白鍵 / 長按畫面噴射', 14, '#FFFFFF', true, 240, 28);
    this.root.addChild(this.hintNode);

    this.layoutResponsive();

    // Center Countdown / Callout banner
    this.bannerBg = new Node('Banner');
    this.bannerBg.setPosition(0, 72, 0);
    const bbg = this.bannerBg.addComponent(Graphics);
    bbg.fillColor = hexColor('#FFFFFF', 240);
    bbg.roundRect(-140, -40, 280, 80, 28);
    bbg.fill();
    this.bannerLabel = this.createLabel(this.bannerBg, '', 36, PALETTE.accentPink, true, 260, 68);
    this.bannerBg.active = false;
    this.root.addChild(this.bannerBg);
  }

  public setVisible(visible: boolean): void {
    this.root.active = visible;
  }

  public showBanner(text: string, colorHex: string, autoHideSec = 0): void {
    this.bannerLabel.string = text;
    this.bannerLabel.color = hexColor(colorHex);
    this.bannerBg.active = true;
    this.calloutTimer = autoHideSec;
  }

  public hideBanner(): void {
    this.bannerBg.active = false;
    this.calloutTimer = 0;
  }

  public update(
    dt: number,
    rank: number,
    stars: number,
    energy: number,
    rttMs: number,
    progressList: readonly HudRacerProgress[],
  ): void {
    this.layoutResponsive();
    if (this.calloutTimer > 0) {
      this.calloutTimer -= dt;
      if (this.calloutTimer <= 0) {
        this.bannerBg.active = false;
      }
    }

    this.rankLabel.string = `#${String(rank)} / 6`;
    this.starLabel.string = `★ ${String(stars)}`;
    this.rttLabel.string = rttMs > 0 ? `${String(rttMs)} ms` : '-- ms';

    // Energy bar fill
    const clampedEnergy = Math.max(0, Math.min(1, energy));
    this.energyBar.clear();
    this.energyBar.fillColor = hexColor(
      clampedEnergy < 0.2 ? PALETTE.accentRed : PALETTE.accentOrange,
    );
    const fillW = Math.max(0, 172 * clampedEnergy);
    if (fillW > 2) {
      this.energyBar.roundRect(-86, -8, fillW, 16, 8);
      this.energyBar.fill();
    }

    // Course progress dots
    const localProgress = progressList.find((p) => p.isLocal)?.progress ?? 0;
    this.progressFill.clear();
    this.progressFill.fillColor = hexColor(PALETTE.accentSky);
    const progW = Math.max(12, (this.barWidth - 8) * Math.max(0, Math.min(1, localProgress)));
    this.progressFill.roundRect(-this.barWidth * 0.5 + 4, -6, progW, 12, 6);
    this.progressFill.fill();

    for (let i = 0; i < this.progressDots.length; i += 1) {
      const dot = this.progressDots[i];
      const entry = progressList[i];
      if (dot === undefined) {
        continue;
      }
      if (entry === undefined) {
        dot.active = false;
        continue;
      }
      dot.active = true;
      const clampedP = Math.max(0, Math.min(1, entry.progress));
      dot.setPosition(-this.barWidth * 0.5 + 8 + (this.barWidth - 16) * clampedP, 0, 0);
      const dg = dot.getComponent(Graphics);
      if (dg !== null) {
        const meta = CHARACTER_ROSTER[entry.characterId];
        dg.clear();
        dg.fillColor = hexColor(meta !== undefined ? meta.primaryHex : PALETTE.accentPink);
        dg.strokeColor = hexColor('#FFFFFF');
        dg.lineWidth = entry.isLocal ? 3 : 1.5;
        dg.circle(0, 0, entry.isLocal ? 10 : 6);
        dg.fill();
        dg.stroke();
      }
    }
  }

  private layoutResponsive(): void {
    const visible = view.getVisibleSize();
    const halfW = Math.max(460, visible.width * 0.5);
    const halfH = Math.max(300, visible.height * 0.5);
    const topY = halfH - 42;
    const bottomY = -halfH + 46;

    this.rankNode.setPosition(-halfW + 82, topY, 0);
    this.progNode.setPosition(-30, topY, 0);
    this.starNode.setPosition(halfW - 238, topY, 0);
    this.rttNode.setPosition(halfW - 128, topY, 0);
    this.muteNode.setPosition(halfW - 44, topY, 0);
    this.energyPill.setPosition(-halfW + 142, bottomY, 0);
    this.hintNode.setPosition(halfW - 148, bottomY, 0);
  }

  private createPill(x: number, y: number, w: number, h: number): Node {
    const node = new Node('Pill');
    node.addComponent(UITransform).setContentSize(w, h);
    node.setPosition(x, y, 0);
    const g = node.addComponent(Graphics);
    g.fillColor = hexColor('#FFFFFF', 238);
    g.roundRect(-w * 0.5, -h * 0.5, w, h, h * 0.5);
    g.fill();
    this.root.addChild(node);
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
