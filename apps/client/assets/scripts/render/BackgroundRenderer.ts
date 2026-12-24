import { Graphics, Node, UITransform } from 'cc';
import {
  DESIGN_HEIGHT,
  DESIGN_WIDTH,
  PALETTE,
  TRACK_GROUND_OFFSET_Y,
  WORLD_PX_PER_METER,
  hexColor,
} from '../config.js';

interface CloudSlot {
  readonly node: Node;
  readonly baseX: number;
  readonly y: number;
  readonly scale: number;
}

/**
 * Candy-pastel parallax sky, fluffy clouds, layered hills, and scrolling race track.
 * Uses pure transform translation per frame (zero per-frame Graphics redraws).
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
    parent.addChild(this.root);

    this.buildSky();
    this.buildClouds();
    this.buildHills();
    this.buildGround();
  }

  public update(cameraX: number): void {
    for (const cloud of this.clouds) {
      const offset =
        (((cloud.baseX - cameraX * WORLD_PX_PER_METER * 0.14) % this.spanWidth) + this.spanWidth) %
        this.spanWidth;
      cloud.node.setPosition(offset - this.spanWidth * 0.5, cloud.y, 0);
    }

    const farScroll =
      (((cameraX * WORLD_PX_PER_METER * 0.22) % DESIGN_WIDTH) + DESIGN_WIDTH) % DESIGN_WIDTH;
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

    const nearScroll =
      (((cameraX * WORLD_PX_PER_METER * 0.44) % DESIGN_WIDTH) + DESIGN_WIDTH) % DESIGN_WIDTH;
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
    const curbScroll = (((cameraX * WORLD_PX_PER_METER) % curbStep) + curbStep) % curbStep;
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

  private buildSky(): void {
    const skyNode = new Node('SkyBands');
    const g = skyNode.addComponent(Graphics);
    const halfW = DESIGN_WIDTH * 0.8;

    g.fillColor = hexColor(PALETTE.skyTop);
    g.rect(-halfW, 80, halfW * 2, DESIGN_HEIGHT * 0.6);
    g.fill();

    g.fillColor = hexColor(PALETTE.skyMid);
    g.rect(-halfW, -80, halfW * 2, 240);
    g.fill();

    g.fillColor = hexColor(PALETTE.skyHorizon);
    g.rect(-halfW, TRACK_GROUND_OFFSET_Y, halfW * 2, 180);
    g.fill();

    this.root.addChild(skyNode);
  }

  private buildClouds(): void {
    for (let i = 0; i < 8; i += 1) {
      const node = new Node(`Cloud_${String(i)}`);
      const g = node.addComponent(Graphics);
      g.fillColor = hexColor(PALETTE.cloud, 232);
      g.circle(-28, 0, 26);
      g.circle(0, 12, 34);
      g.circle(32, 2, 26);
      g.circle(4, -6, 28);
      g.fill();

      const scale = 0.72 + (i % 3) * 0.24;
      node.setScale(scale, scale, 1);
      this.root.addChild(node);

      this.clouds.push({
        node,
        baseX: i * 220,
        y: 120 + ((i * 59) % 170),
        scale,
      });
    }
  }

  private buildHills(): void {
    for (let tile = 0; tile < 2; tile += 1) {
      const far = new Node(`FarHill_${String(tile)}`);
      const fg = far.addComponent(Graphics);
      fg.fillColor = hexColor(PALETTE.hillFar);
      fg.moveTo(0, 0);
      for (let x = 0; x <= DESIGN_WIDTH; x += 40) {
        const y =
          70 +
          Math.sin((x / DESIGN_WIDTH) * Math.PI * 4) * 38 +
          Math.cos((x / DESIGN_WIDTH) * Math.PI * 2) * 18;
        fg.lineTo(x, y);
      }
      fg.lineTo(DESIGN_WIDTH, 0);
      fg.close();
      fg.fill();
      this.root.addChild(far);
      this.farHills.push(far);

      const near = new Node(`NearHill_${String(tile)}`);
      const ng = near.addComponent(Graphics);
      ng.fillColor = hexColor(PALETTE.hillNear);
      ng.moveTo(0, 0);
      for (let x = 0; x <= DESIGN_WIDTH; x += 32) {
        const y = 32 + Math.sin((x / DESIGN_WIDTH) * Math.PI * 6 + 0.8) * 24;
        ng.lineTo(x, y);
      }
      ng.lineTo(DESIGN_WIDTH, 0);
      ng.close();
      ng.fill();
      this.root.addChild(near);
      this.nearHills.push(near);
    }
  }

  private buildGround(): void {
    const groundNode = new Node('TrackGround');
    groundNode.addComponent(UITransform).setContentSize(DESIGN_WIDTH * 1.6, 220);
    const g = groundNode.addComponent(Graphics);
    const halfW = DESIGN_WIDTH * 0.8;

    g.fillColor = hexColor(PALETTE.grassTop);
    g.rect(-halfW, TRACK_GROUND_OFFSET_Y - 12, halfW * 2, 16);
    g.fill();

    g.fillColor = hexColor(PALETTE.trackBody);
    g.rect(-halfW, TRACK_GROUND_OFFSET_Y - 220, halfW * 2, 208);
    g.fill();

    this.root.addChild(groundNode);

    const curbCount = Math.ceil((DESIGN_WIDTH * 1.35) / 64) + 2;
    for (let i = 0; i < curbCount; i += 1) {
      const curb = new Node(`Curb_${String(i)}`);
      const cg = curb.addComponent(Graphics);
      cg.fillColor = hexColor(PALETTE.curbCoral);
      cg.roundRect(-16, -6, 32, 12, 5);
      cg.fill();
      this.root.addChild(curb);
      this.curbs.push(curb);
    }
  }
}
