import { Node, Sprite, type SpriteFrame, UITransform, view } from 'cc';
import {
  DESIGN_HEIGHT,
  DESIGN_WIDTH,
  PALETTE,
  TRACK_GROUND_OFFSET_Y,
  WORLD_PX_PER_METER,
  hexColor,
} from '../config';
import { getProceduralAtlas } from './ProceduralAtlas';

interface CloudSlot {
  readonly node: Node;
  readonly baseX: number;
  readonly y: number;
  readonly scale: number;
}

interface BandSlot {
  readonly ui: UITransform;
  readonly height: number;
}

const CURB_STEP = 64;

/**
 * Candy-pastel parallax sky, fluffy clouds, layered hills, and scrolling race track.
 * Every element uses SpriteFrames from the single ProceduralAtlas Texture2D so the
 * entire background collapses into 1 WebGL Draw Call with pure transform translation.
 */
export class BackgroundRenderer {
  private readonly root: Node;
  private readonly farHillLayer: Node;
  private readonly nearHillLayer: Node;
  private readonly curbLayer: Node;
  private readonly horizontalBands: BandSlot[] = [];
  private readonly clouds: CloudSlot[] = [];
  private readonly farHills: Node[] = [];
  private readonly nearHills: Node[] = [];
  private readonly curbs: Node[] = [];
  private spanWidth = DESIGN_WIDTH + 480;
  private hillLeftTiles = 1;
  private curbLeftSteps = 12;
  private lastVisW = -1;

  public constructor(parent: Node) {
    this.root = new Node('BackgroundLayer');
    this.root.layer = parent.layer;
    parent.addChild(this.root);

    this.buildSky();
    this.buildClouds();

    this.farHillLayer = this.createSubLayer('FarHillLayer');
    this.nearHillLayer = this.createSubLayer('NearHillLayer');
    this.buildGroundBands();
    this.curbLayer = this.createSubLayer('CurbLayer');

    this.syncViewportWidth();
  }

  public update(cameraX: number): void {
    this.syncViewportWidth();
    const worldPx = cameraX * WORLD_PX_PER_METER;

    for (let i = 0; i < this.clouds.length; i += 1) {
      const cloud = this.clouds[i];
      if (cloud === undefined) {
        continue;
      }
      const offset =
        (((cloud.baseX - worldPx * 0.14) % this.spanWidth) + this.spanWidth) % this.spanWidth;
      cloud.node.setPosition(offset - this.spanWidth * 0.5, cloud.y, 0);
    }

    const farScroll = (((worldPx * 0.22) % DESIGN_WIDTH) + DESIGN_WIDTH) % DESIGN_WIDTH;
    for (let i = 0; i < this.farHills.length; i += 1) {
      const hill = this.farHills[i];
      if (hill !== undefined) {
        hill.setPosition(
          (i - this.hillLeftTiles) * DESIGN_WIDTH - farScroll,
          TRACK_GROUND_OFFSET_Y,
          0,
        );
      }
    }

    const nearScroll = (((worldPx * 0.44) % DESIGN_WIDTH) + DESIGN_WIDTH) % DESIGN_WIDTH;
    for (let i = 0; i < this.nearHills.length; i += 1) {
      const hill = this.nearHills[i];
      if (hill !== undefined) {
        hill.setPosition(
          (i - this.hillLeftTiles) * DESIGN_WIDTH - nearScroll,
          TRACK_GROUND_OFFSET_Y,
          0,
        );
      }
    }

    const curbScroll = ((worldPx % CURB_STEP) + CURB_STEP) % CURB_STEP;
    for (let i = 0; i < this.curbs.length; i += 1) {
      const curb = this.curbs[i];
      if (curb !== undefined) {
        curb.setPosition(
          (i - this.curbLeftSteps) * CURB_STEP - curbScroll,
          TRACK_GROUND_OFFSET_Y - 14,
          0,
        );
      }
    }
  }

  private syncViewportWidth(): void {
    const visW = Math.max(DESIGN_WIDTH, view.getVisibleSize().width);
    if (visW === this.lastVisW) {
      return;
    }
    this.lastVisW = visW;

    const coverW = visW + 256;
    this.spanWidth = Math.max(DESIGN_WIDTH + 480, coverW + 240);

    for (let i = 0; i < this.horizontalBands.length; i += 1) {
      const band = this.horizontalBands[i];
      if (band !== undefined) {
        band.ui.setContentSize(coverW, band.height);
      }
    }

    const atlas = getProceduralAtlas();
    this.hillLeftTiles = Math.ceil((coverW * 0.5) / DESIGN_WIDTH);
    const neededHillTiles = this.hillLeftTiles * 2 + 1;
    while (this.farHills.length < neededHillTiles) {
      const idx = this.farHills.length;
      const far = this.createSpriteNode(
        this.farHillLayer,
        `FarHill_${String(idx)}`,
        atlas.farHill,
        DESIGN_WIDTH,
        142,
        0,
        0,
      );
      this.farHills.push(far.node);
    }
    while (this.nearHills.length < neededHillTiles) {
      const idx = this.nearHills.length;
      const near = this.createSpriteNode(
        this.nearHillLayer,
        `NearHill_${String(idx)}`,
        atlas.nearHill,
        DESIGN_WIDTH,
        92,
        0,
        0,
      );
      this.nearHills.push(near.node);
    }

    this.curbLeftSteps = Math.ceil((coverW * 0.5) / CURB_STEP) + 1;
    const neededCurbs = this.curbLeftSteps * 2 + 2;
    while (this.curbs.length < neededCurbs) {
      const idx = this.curbs.length;
      const { node } = this.createSpriteNode(
        this.curbLayer,
        `Curb_${String(idx)}`,
        atlas.curb,
        36,
        14,
      );
      this.curbs.push(node);
    }
  }

  private createSubLayer(name: string): Node {
    const node = new Node(name);
    node.layer = this.root.layer;
    this.root.addChild(node);
    return node;
  }

  private createSpriteNode(
    parent: Node,
    name: string,
    frame: SpriteFrame,
    w: number,
    h: number,
    anchorX = 0.5,
    anchorY = 0.5,
  ): { readonly node: Node; readonly sprite: Sprite; readonly ui: UITransform } {
    const node = new Node(name);
    node.layer = parent.layer;
    const ui = node.addComponent(UITransform);
    ui.setContentSize(w, h);
    ui.setAnchorPoint(anchorX, anchorY);
    const sprite = node.addComponent(Sprite);
    sprite.sizeMode = Sprite.SizeMode.CUSTOM;
    sprite.spriteFrame = frame;
    parent.addChild(node);
    return { node, sprite, ui };
  }

  private buildSky(): void {
    const atlas = getProceduralAtlas();
    const fullW = DESIGN_WIDTH * 1.6;

    const topH = DESIGN_HEIGHT * 0.6;
    const top = this.createSpriteNode(this.root, 'SkyTop', atlas.white, fullW, topH, 0.5, 0);
    top.node.setPosition(0, 80, 0);
    top.sprite.color = hexColor(PALETTE.skyTop);
    this.horizontalBands.push({ ui: top.ui, height: topH });

    const mid = this.createSpriteNode(this.root, 'SkyMid', atlas.white, fullW, 240, 0.5, 0);
    mid.node.setPosition(0, -80, 0);
    mid.sprite.color = hexColor(PALETTE.skyMid);
    this.horizontalBands.push({ ui: mid.ui, height: 240 });

    const horizon = this.createSpriteNode(this.root, 'SkyHorizon', atlas.white, fullW, 180, 0.5, 0);
    horizon.node.setPosition(0, TRACK_GROUND_OFFSET_Y, 0);
    horizon.sprite.color = hexColor(PALETTE.skyHorizon);
    this.horizontalBands.push({ ui: horizon.ui, height: 180 });
  }

  private buildClouds(): void {
    const atlas = getProceduralAtlas();
    for (let i = 0; i < 8; i += 1) {
      const { node } = this.createSpriteNode(this.root, `Cloud_${String(i)}`, atlas.cloud, 120, 74);
      const scale = 0.72 + (i % 3) * 0.24;
      node.setScale(scale, scale, 1);

      this.clouds.push({
        node,
        baseX: i * 260,
        y: 120 + ((i * 59) % 170),
        scale,
      });
    }
  }

  private buildGroundBands(): void {
    const atlas = getProceduralAtlas();
    const fullW = DESIGN_WIDTH * 1.6;

    const grass = this.createSpriteNode(this.root, 'TrackGrass', atlas.white, fullW, 16, 0.5, 0);
    grass.node.setPosition(0, TRACK_GROUND_OFFSET_Y - 12, 0);
    grass.sprite.color = hexColor(PALETTE.grassTop);
    this.horizontalBands.push({ ui: grass.ui, height: 16 });

    const body = this.createSpriteNode(this.root, 'TrackBody', atlas.white, fullW, 208, 0.5, 0);
    body.node.setPosition(0, TRACK_GROUND_OFFSET_Y - 220, 0);
    body.sprite.color = hexColor(PALETTE.trackBody);
    this.horizontalBands.push({ ui: body.ui, height: 208 });
  }
}
