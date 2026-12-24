import { Node, Sprite, type SpriteFrame, UITransform } from 'cc';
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

/**
 * Candy-pastel parallax sky, fluffy clouds, layered hills, and scrolling race track.
 * Every element uses SpriteFrames from the single ProceduralAtlas Texture2D so the
 * entire background collapses into 1 WebGL Draw Call with pure transform translation.
 */
export class BackgroundRenderer {
  private readonly root: Node;
  private readonly clouds: CloudSlot[] = [];
  private readonly farHills: Node[] = [];
  private readonly nearHills: Node[] = [];
  private readonly curbs: Node[] = [];
  private readonly spanWidth = DESIGN_WIDTH + 480;

  public constructor(parent: Node) {
    this.root = new Node('BackgroundLayer');
    this.root.layer = parent.layer;
    parent.addChild(this.root);

    this.buildSky();
    this.buildClouds();
    this.buildHills();
    this.buildGround();
  }

  public update(cameraX: number): void {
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
          i * DESIGN_WIDTH - farScroll - DESIGN_WIDTH * 0.5,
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
          i * DESIGN_WIDTH - nearScroll - DESIGN_WIDTH * 0.5,
          TRACK_GROUND_OFFSET_Y,
          0,
        );
      }
    }

    const curbStep = 64;
    const curbScroll = ((worldPx % curbStep) + curbStep) % curbStep;
    for (let i = 0; i < this.curbs.length; i += 1) {
      const curb = this.curbs[i];
      if (curb !== undefined) {
        curb.setPosition(
          i * curbStep - curbScroll - DESIGN_WIDTH * 0.55,
          TRACK_GROUND_OFFSET_Y - 14,
          0,
        );
      }
    }
  }

  private createSpriteNode(
    name: string,
    frame: SpriteFrame,
    w: number,
    h: number,
    anchorX = 0.5,
    anchorY = 0.5,
  ): { readonly node: Node; readonly sprite: Sprite } {
    const node = new Node(name);
    node.layer = this.root.layer;
    const ui = node.addComponent(UITransform);
    ui.setContentSize(w, h);
    ui.setAnchorPoint(anchorX, anchorY);
    const sprite = node.addComponent(Sprite);
    sprite.sizeMode = Sprite.SizeMode.CUSTOM;
    sprite.spriteFrame = frame;
    this.root.addChild(node);
    return { node, sprite };
  }

  private buildSky(): void {
    const atlas = getProceduralAtlas();
    const fullW = DESIGN_WIDTH * 1.6;

    const top = this.createSpriteNode('SkyTop', atlas.white, fullW, DESIGN_HEIGHT * 0.6, 0.5, 0);
    top.node.setPosition(0, 80, 0);
    top.sprite.color = hexColor(PALETTE.skyTop);

    const mid = this.createSpriteNode('SkyMid', atlas.white, fullW, 240, 0.5, 0);
    mid.node.setPosition(0, -80, 0);
    mid.sprite.color = hexColor(PALETTE.skyMid);

    const horizon = this.createSpriteNode('SkyHorizon', atlas.white, fullW, 180, 0.5, 0);
    horizon.node.setPosition(0, TRACK_GROUND_OFFSET_Y, 0);
    horizon.sprite.color = hexColor(PALETTE.skyHorizon);
  }

  private buildClouds(): void {
    const atlas = getProceduralAtlas();
    for (let i = 0; i < 8; i += 1) {
      const { node } = this.createSpriteNode(`Cloud_${String(i)}`, atlas.cloud, 120, 74);
      const scale = 0.72 + (i % 3) * 0.24;
      node.setScale(scale, scale, 1);

      this.clouds.push({
        node,
        baseX: i * 220,
        y: 120 + ((i * 59) % 170),
        scale,
      });
    }
  }

  private buildHills(): void {
    const atlas = getProceduralAtlas();
    for (let tile = 0; tile < 2; tile += 1) {
      const far = this.createSpriteNode(
        `FarHill_${String(tile)}`,
        atlas.farHill,
        DESIGN_WIDTH,
        142,
        0,
        0,
      );
      this.farHills.push(far.node);
    }
    for (let tile = 0; tile < 2; tile += 1) {
      const near = this.createSpriteNode(
        `NearHill_${String(tile)}`,
        atlas.nearHill,
        DESIGN_WIDTH,
        92,
        0,
        0,
      );
      this.nearHills.push(near.node);
    }
  }

  private buildGround(): void {
    const atlas = getProceduralAtlas();
    const fullW = DESIGN_WIDTH * 1.6;

    const grass = this.createSpriteNode('TrackGrass', atlas.white, fullW, 16, 0.5, 0);
    grass.node.setPosition(0, TRACK_GROUND_OFFSET_Y - 12, 0);
    grass.sprite.color = hexColor(PALETTE.grassTop);

    const body = this.createSpriteNode('TrackBody', atlas.white, fullW, 208, 0.5, 0);
    body.node.setPosition(0, TRACK_GROUND_OFFSET_Y - 220, 0);
    body.sprite.color = hexColor(PALETTE.trackBody);

    const curbCount = Math.ceil((DESIGN_WIDTH * 1.35) / 64) + 2;
    for (let i = 0; i < curbCount; i += 1) {
      const { node } = this.createSpriteNode(`Curb_${String(i)}`, atlas.curb, 36, 14);
      this.curbs.push(node);
    }
  }
}
