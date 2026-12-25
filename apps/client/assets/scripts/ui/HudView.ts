import { Button, type Color, Label, Node, Sprite, UITransform, view } from 'cc';
import {
  DESIGN_HEIGHT,
  DESIGN_WIDTH,
  PALETTE,
  hexColor,
  isFullscreenActive,
  isFullscreenSupported,
  isTouchDevice,
  toggleFullscreen,
} from '../config';
import { getProceduralAtlas } from '../render/ProceduralAtlas';
import { COINS_PER_BOOST } from '../vendor/game-core/index';
import { CHARACTER_ROSTER, type CharacterId } from '../vendor/protocol/index';

export interface HudRacerProgress {
  readonly racerId: number;
  readonly characterId: CharacterId;
  readonly progress: number;
  readonly isLocal: boolean;
}

interface ProgressDotSlot {
  readonly outerNode: Node;
  readonly innerNode: Node;
  readonly innerSprite: Sprite;
  characterId: number;
  isLocal: boolean;
}

/**
 * In-match HUD using layered ProceduralAtlas sprites (all HUD pills, bars, and dots
 * merge into 1 Draw Call), transform-scaled bars (zero per-frame Graphics redraws),
 * dirty-checked labels, and cached responsive layout.
 */
export class HudView {
  public readonly root: Node;
  private readonly bgLayer: Node;
  private readonly textLayer: Node;

  private readonly rankBg: Node;
  private readonly progBg: Node;
  private readonly starBg: Node;
  private readonly rttBg: Node;
  private readonly fullscreenBg: Node | null;
  private readonly muteBg: Node;
  private readonly energyBg: Node;
  private readonly energyTrack: Node;
  private readonly energyFillNode: Node;
  private readonly energyFillSprite: Sprite;
  private readonly progressFillNode: Node;
  private readonly hintBg: Node;

  private readonly rankLabelNode: Node;
  private readonly starLabelNode: Node;
  private readonly rttLabelNode: Node;
  private readonly fullscreenLabelNode: Node | null;
  private readonly muteLabelNode: Node;
  private readonly energyTitleNode: Node;
  private readonly hintLabelNode: Node;

  private readonly rankLabel: Label;
  private readonly starLabel: Label;
  private readonly rttLabel: Label;
  private readonly fullscreenLabel: Label | null;
  private readonly muteLabel: Label;

  private readonly progressDots: ProgressDotSlot[] = [];
  private readonly bannerBg: Node;
  private readonly bannerLabel: Label;
  private readonly barWidth = 340;
  private readonly touchMode: boolean;
  private readonly rankWidth: number;
  private readonly starWidth: number;
  private readonly rttWidth: number;
  private readonly fullscreenWidth: number;
  private readonly muteWidth: number;
  private readonly energyWidth: number;
  private readonly energyTrackWidth: number;
  private readonly hintWidth: number;

  private readonly energyColorNormal: Color = hexColor(PALETTE.accentOrange);
  private readonly energyColorLow: Color = hexColor(PALETTE.accentRed);
  private readonly dotColorCache = new Map<number, Color>();

  private calloutTimer = 0;
  private hintFadeTimer = 6;
  private hintVisible = true;
  private lastRank = -1;
  private lastStars = -1;
  private lastCoinBoostProgress = -1;
  private lastRttMs = -1;
  private lastFullscreenActive = false;
  private lastEnergyLow = false;
  private lastVisW = -1;
  private lastVisH = -1;
  private progCenterX = -30;
  private progCenterY = DESIGN_HEIGHT * 0.5 - 42;

  public constructor(parent: Node, onToggleMute: () => boolean) {
    const atlas = getProceduralAtlas();

    this.root = new Node('HudLayer');
    this.root.layer = parent.layer;
    this.root.addComponent(UITransform).setContentSize(DESIGN_WIDTH, DESIGN_HEIGHT);
    parent.addChild(this.root);

    // Layer 0: All HUD shapes share ProceduralAtlas Texture2D -> 1 Draw Call.
    this.bgLayer = new Node('HudBgLayer');
    this.bgLayer.layer = parent.layer;
    this.root.addChild(this.bgLayer);

    // Layer 1: All HUD Labels render consecutively after shapes.
    this.textLayer = new Node('HudTextLayer');
    this.textLayer.layer = parent.layer;
    this.root.addChild(this.textLayer);

    this.touchMode = isTouchDevice();
    const pillH = this.touchMode ? 54 : 44;
    this.rankWidth = this.touchMode ? 164 : 130;
    this.starWidth = this.touchMode ? 196 : 156;
    this.rttWidth = this.touchMode ? 112 : 92;
    this.fullscreenWidth = this.touchMode ? 132 : 112;
    this.muteWidth = this.touchMode ? 62 : 52;
    this.energyWidth = this.touchMode ? 296 : 250;
    this.energyTrackWidth = this.touchMode ? 196 : 172;
    this.hintWidth = this.touchMode ? 204 : 260;

    // Pills & bar backgrounds
    this.rankBg = this.createPillBg(
      'RankBg',
      this.rankWidth,
      this.touchMode ? 56 : 48,
      '#FFFFFF',
      238,
    );
    this.progBg = this.createPillBg(
      'ProgressBg',
      this.barWidth,
      this.touchMode ? 24 : 20,
      '#FFFFFF',
      225,
    );

    this.progressFillNode = new Node('ProgressFill');
    this.progressFillNode.layer = parent.layer;
    const pfUi = this.progressFillNode.addComponent(UITransform);
    pfUi.setContentSize(this.barWidth - 8, this.touchMode ? 16 : 12);
    pfUi.setAnchorPoint(0, 0.5);
    const pfSprite = this.progressFillNode.addComponent(Sprite);
    pfSprite.sizeMode = Sprite.SizeMode.CUSTOM;
    pfSprite.spriteFrame = atlas.white;
    pfSprite.color = hexColor(PALETTE.accentSky);
    this.bgLayer.addChild(this.progressFillNode);

    for (let i = 0; i < 6; i += 1) {
      const outerNode = new Node(`DotOuter_${String(i)}`);
      outerNode.layer = parent.layer;
      outerNode.addComponent(UITransform).setContentSize(16, 16);
      const outerSprite = outerNode.addComponent(Sprite);
      outerSprite.sizeMode = Sprite.SizeMode.CUSTOM;
      outerSprite.spriteFrame = atlas.circle;
      outerSprite.color = hexColor('#FFFFFF');
      outerNode.active = false;
      this.bgLayer.addChild(outerNode);

      const innerNode = new Node(`DotInner_${String(i)}`);
      innerNode.layer = parent.layer;
      innerNode.addComponent(UITransform).setContentSize(12, 12);
      const innerSprite = innerNode.addComponent(Sprite);
      innerSprite.sizeMode = Sprite.SizeMode.CUSTOM;
      innerSprite.spriteFrame = atlas.circle;
      innerNode.active = false;
      this.bgLayer.addChild(innerNode);

      this.progressDots.push({
        outerNode,
        innerNode,
        innerSprite,
        characterId: -1,
        isLocal: false,
      });
    }

    this.starBg = this.createPillBg('StarBg', this.starWidth, pillH, '#FFFFFF', 238);
    this.rttBg = this.createPillBg('RttBg', this.rttWidth, pillH, '#FFFFFF', 238);
    if (isFullscreenSupported()) {
      this.fullscreenBg = this.createPillBg(
        'FullscreenBg',
        this.fullscreenWidth,
        pillH,
        PALETTE.accentSky,
        248,
      );
      const fsBtn = this.fullscreenBg.addComponent(Button);
      fsBtn.transition = Button.Transition.SCALE;
      fsBtn.zoomScale = 0.94;
      this.fullscreenBg.on(Button.EventType.CLICK, () => {
        toggleFullscreen();
      });
    } else {
      this.fullscreenBg = null;
    }
    this.muteBg = this.createPillBg('MuteBg', this.muteWidth, pillH, '#FFFFFF', 238);
    const muteBtn = this.muteBg.addComponent(Button);
    muteBtn.transition = Button.Transition.SCALE;
    this.muteBg.on(Button.EventType.CLICK, () => {
      const muted = onToggleMute();
      this.muteLabel.string = muted ? '🔇' : '🔊';
    });

    const energyBgH = this.touchMode ? 52 : 42;
    const energyTrackH = this.touchMode ? 20 : 16;
    this.energyBg = this.createPillBg('EnergyPillBg', this.energyWidth, energyBgH, '#FFFFFF', 238);
    this.energyTrack = this.createPillBg(
      'EnergyTrack',
      this.energyTrackWidth,
      energyTrackH,
      '#E2E8F0',
      255,
    );

    this.energyFillNode = new Node('EnergyFill');
    this.energyFillNode.layer = parent.layer;
    const efUi = this.energyFillNode.addComponent(UITransform);
    efUi.setContentSize(this.energyTrackWidth, energyTrackH - 2);
    efUi.setAnchorPoint(0, 0.5);
    this.energyFillSprite = this.energyFillNode.addComponent(Sprite);
    this.energyFillSprite.sizeMode = Sprite.SizeMode.CUSTOM;
    this.energyFillSprite.spriteFrame = atlas.white;
    this.energyFillSprite.color = this.energyColorNormal;
    this.bgLayer.addChild(this.energyFillNode);

    this.hintBg = this.createPillBg(
      'HintBg',
      this.hintWidth,
      this.touchMode ? 46 : 36,
      PALETTE.inkDark,
      155,
    );

    // Text labels in textLayer (all consecutive)
    const rankObj = this.createLabel(
      this.textLayer,
      '#1 / 6',
      this.touchMode ? 28 : 22,
      PALETTE.accentPink,
      true,
      this.rankWidth - 10,
      48,
    );
    this.rankLabelNode = rankObj.node;
    this.rankLabel = rankObj.label;

    const starObj = this.createLabel(
      this.textLayer,
      `★ 0 • ⚡0/${String(COINS_PER_BOOST)}`,
      this.touchMode ? 20 : 15,
      PALETTE.accentAmber,
      true,
      this.starWidth - 10,
      44,
    );
    this.starLabelNode = starObj.node;
    this.starLabel = starObj.label;

    const rttObj = this.createLabel(
      this.textLayer,
      '-- ms',
      this.touchMode ? 18 : 14,
      PALETTE.accentMint,
      true,
      this.rttWidth - 10,
      42,
    );
    this.rttLabelNode = rttObj.node;
    this.rttLabel = rttObj.label;

    if (this.fullscreenBg !== null) {
      const fsObj = this.createLabel(
        this.textLayer,
        '⛶ 全螢幕',
        this.touchMode ? 20 : 16,
        '#FFFFFF',
        true,
        this.fullscreenWidth - 8,
        44,
      );
      this.fullscreenLabelNode = fsObj.node;
      this.fullscreenLabel = fsObj.label;
    } else {
      this.fullscreenLabelNode = null;
      this.fullscreenLabel = null;
    }

    const muteObj = this.createLabel(
      this.textLayer,
      '🔊',
      this.touchMode ? 26 : 20,
      PALETTE.inkDark,
      false,
      this.muteWidth - 4,
      44,
    );
    this.muteLabelNode = muteObj.node;
    this.muteLabel = muteObj.label;

    const energyTitleObj = this.createLabel(
      this.textLayer,
      '噴射',
      this.touchMode ? 19 : 14,
      PALETTE.inkDark,
      true,
      62,
      36,
    );
    this.energyTitleNode = energyTitleObj.node;

    const hintObj = this.createLabel(
      this.textLayer,
      this.touchMode ? '長按畫面噴射' : '空白鍵 / 長按畫面噴射',
      this.touchMode ? 19 : 14,
      '#FFFFFF',
      true,
      this.hintWidth - 16,
      36,
    );
    this.hintLabelNode = hintObj.node;

    // Center Countdown / Callout banner (above all HUD elements when visible)
    this.bannerBg = new Node('Banner');
    this.bannerBg.layer = parent.layer;
    this.bannerBg.setPosition(0, 72, 0);
    this.bannerBg
      .addComponent(UITransform)
      .setContentSize(this.touchMode ? 340 : 280, this.touchMode ? 94 : 80);
    const bannerSprite = this.bannerBg.addComponent(Sprite);
    bannerSprite.sizeMode = Sprite.SizeMode.CUSTOM;
    bannerSprite.spriteFrame = atlas.pill;
    bannerSprite.color = hexColor('#FFFFFF', 240);
    this.bannerLabel = this.createLabel(
      this.bannerBg,
      '',
      this.touchMode ? 44 : 36,
      PALETTE.accentPink,
      true,
      this.touchMode ? 320 : 260,
      78,
    ).label;
    this.bannerBg.active = false;
    this.root.addChild(this.bannerBg);

    this.layoutResponsive();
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

  public resetMatchHints(): void {
    this.hintFadeTimer = 6;
    this.hintVisible = true;
    this.hintBg.active = true;
    this.hintLabelNode.active = true;
  }

  public update(
    dt: number,
    rank: number,
    stars: number,
    energy: number,
    rttMs: number,
    progressList: readonly HudRacerProgress[],
    coinBoostProgress = 0,
  ): void {
    this.layoutResponsive();
    if (this.calloutTimer > 0) {
      this.calloutTimer -= dt;
      if (this.calloutTimer <= 0) {
        this.bannerBg.active = false;
      }
    }
    if (this.hintVisible) {
      this.hintFadeTimer -= dt;
      if (this.hintFadeTimer <= 0) {
        this.hintVisible = false;
        this.hintBg.active = false;
        this.hintLabelNode.active = false;
      }
    }

    if (rank !== this.lastRank) {
      this.lastRank = rank;
      this.rankLabel.string = `#${String(rank)} / 6`;
    }
    if (stars !== this.lastStars || coinBoostProgress !== this.lastCoinBoostProgress) {
      this.lastStars = stars;
      this.lastCoinBoostProgress = coinBoostProgress;
      this.starLabel.string = `★ ${String(stars)} • ⚡${String(coinBoostProgress)}/${String(COINS_PER_BOOST)}`;
    }
    if (rttMs !== this.lastRttMs) {
      this.lastRttMs = rttMs;
      this.rttLabel.string = rttMs > 0 ? `${String(rttMs)} ms` : '-- ms';
    }
    if (this.fullscreenLabel !== null) {
      const fsActive = isFullscreenActive();
      if (fsActive !== this.lastFullscreenActive) {
        this.lastFullscreenActive = fsActive;
        this.fullscreenLabel.string = fsActive ? '✕ 退出' : '⛶ 全螢幕';
      }
    }

    // Energy bar: pure scaleX update (zero Graphics clear/fill).
    const clampedEnergy = Math.max(0, Math.min(1, energy));
    this.energyFillNode.setScale(clampedEnergy, 1, 1);
    const isLow = clampedEnergy < 0.2;
    if (isLow !== this.lastEnergyLow) {
      this.lastEnergyLow = isLow;
      this.energyFillSprite.color = isLow ? this.energyColorLow : this.energyColorNormal;
    }

    // Course progress fill & dots
    let localProgress = 0;
    for (let i = 0; i < progressList.length; i += 1) {
      const entry = progressList[i];
      if (entry !== undefined && entry.isLocal) {
        localProgress = entry.progress;
        break;
      }
    }
    const clampedLocalProg = Math.max(0.03, Math.min(1, localProgress));
    this.progressFillNode.setScale(clampedLocalProg, 1, 1);

    const barLeft = this.progCenterX - this.barWidth * 0.5 + 8;
    const barSpan = this.barWidth - 16;

    for (let i = 0; i < this.progressDots.length; i += 1) {
      const dot = this.progressDots[i];
      const entry = progressList[i];
      if (dot === undefined) {
        continue;
      }
      if (entry === undefined) {
        dot.outerNode.active = false;
        dot.innerNode.active = false;
        continue;
      }
      dot.outerNode.active = true;
      dot.innerNode.active = true;

      const clampedP = Math.max(0, Math.min(1, entry.progress));
      const dx = barLeft + barSpan * clampedP;
      dot.outerNode.setPosition(dx, this.progCenterY, 0);
      dot.innerNode.setPosition(dx, this.progCenterY, 0);

      if (dot.characterId !== entry.characterId || dot.isLocal !== entry.isLocal) {
        dot.characterId = entry.characterId;
        dot.isLocal = entry.isLocal;
        const outerSize = entry.isLocal ? 24 : 14;
        const innerSize = entry.isLocal ? 18 : 11;
        dot.outerNode.getComponent(UITransform)?.setContentSize(outerSize, outerSize);
        dot.innerNode.getComponent(UITransform)?.setContentSize(innerSize, innerSize);
        dot.innerSprite.color = this.getDotColor(entry.characterId);
      }
    }
  }

  private getDotColor(characterId: CharacterId): Color {
    let color = this.dotColorCache.get(characterId);
    if (color === undefined) {
      const meta = CHARACTER_ROSTER[characterId];
      color = hexColor(meta !== undefined ? meta.primaryHex : PALETTE.accentPink);
      this.dotColorCache.set(characterId, color);
    }
    return color;
  }

  private layoutResponsive(): void {
    const visible = view.getVisibleSize();
    if (visible.width === this.lastVisW && visible.height === this.lastVisH) {
      return;
    }
    this.lastVisW = visible.width;
    this.lastVisH = visible.height;

    const halfW = Math.max(460, visible.width * 0.5);
    const halfH = Math.max(300, visible.height * 0.5);
    const edgePad = Math.min(44, Math.max(12, (visible.width - DESIGN_WIDTH) * 0.06 + 12));
    const topY = halfH - (this.touchMode ? 44 : 40);
    const bottomY = -halfH + (this.touchMode ? 46 : 42);
    const gap = 10;

    const rankX = -halfW + edgePad + this.rankWidth * 0.5;
    const muteX = halfW - edgePad - this.muteWidth * 0.5;
    const hasFullscreen = this.fullscreenBg !== null && this.fullscreenLabelNode !== null;
    const fullscreenX = muteX - this.muteWidth * 0.5 - gap - this.fullscreenWidth * 0.5;
    const rightBeforeRtt = hasFullscreen
      ? fullscreenX - this.fullscreenWidth * 0.5
      : muteX - this.muteWidth * 0.5;
    const rttX = rightBeforeRtt - gap - this.rttWidth * 0.5;
    const starX = rttX - this.rttWidth * 0.5 - gap - this.starWidth * 0.5;

    const rankRight = rankX + this.rankWidth * 0.5;
    const starLeft = starX - this.starWidth * 0.5;
    this.progCenterX = (rankRight + starLeft) * 0.5;
    this.progCenterY = topY;

    const energyX = -halfW + edgePad + this.energyWidth * 0.5;
    const energyTitleOffset = this.touchMode ? -104 : -88;
    const energyTrackOffset = this.touchMode ? 30 : 22;
    const hintX = halfW - edgePad - this.hintWidth * 0.5;

    this.rankBg.setPosition(rankX, topY, 0);
    this.rankLabelNode.setPosition(rankX, topY, 0);

    this.progBg.setPosition(this.progCenterX, topY, 0);
    this.progressFillNode.setPosition(this.progCenterX - this.barWidth * 0.5 + 4, topY, 0);

    this.starBg.setPosition(starX, topY, 0);
    this.starLabelNode.setPosition(starX, topY, 0);

    this.rttBg.setPosition(rttX, topY, 0);
    this.rttLabelNode.setPosition(rttX, topY, 0);

    if (this.fullscreenBg !== null && this.fullscreenLabelNode !== null) {
      this.fullscreenBg.setPosition(fullscreenX, topY, 0);
      this.fullscreenLabelNode.setPosition(fullscreenX, topY, 0);
    }

    this.muteBg.setPosition(muteX, topY, 0);
    this.muteLabelNode.setPosition(muteX, topY, 0);

    this.energyBg.setPosition(energyX, bottomY, 0);
    this.energyTitleNode.setPosition(energyX + energyTitleOffset, bottomY, 0);
    this.energyTrack.setPosition(energyX + energyTrackOffset, bottomY, 0);
    this.energyFillNode.setPosition(
      energyX + energyTrackOffset - this.energyTrackWidth * 0.5,
      bottomY,
      0,
    );

    this.hintBg.setPosition(hintX, bottomY, 0);
    this.hintLabelNode.setPosition(hintX, bottomY, 0);
  }

  private createPillBg(name: string, w: number, h: number, hex: string, alpha: number): Node {
    const atlas = getProceduralAtlas();
    const node = new Node(name);
    node.layer = this.bgLayer.layer;
    node.addComponent(UITransform).setContentSize(w, h);
    const sprite = node.addComponent(Sprite);
    sprite.sizeMode = Sprite.SizeMode.CUSTOM;
    sprite.spriteFrame = atlas.pill;
    sprite.color = hexColor(hex, alpha);
    this.bgLayer.addChild(node);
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
  ): { readonly node: Node; readonly label: Label } {
    const node = new Node('Label');
    node.layer = parent.layer;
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
    return { node, label };
  }
}
