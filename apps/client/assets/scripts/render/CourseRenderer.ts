import { Node, Sprite, type SpriteFrame, UIOpacity, UITransform, view } from 'cc';
import { DESIGN_WIDTH, TRACK_GROUND_OFFSET_Y, WORLD_PX_PER_METER } from '../config';
import { NodePoolManager } from '../core/NodePoolManager';
import {
  CourseIndex,
  type BoostPadEntity,
  type CourseLayout,
  type HazardEntity,
  type StarEntity,
} from '../vendor/game-core/index';
import { getProceduralAtlas } from './ProceduralAtlas';

/**
 * Renders Hazards, Boost Pads, Stars, and the Finish Arch using CourseIndex
 * O(log N) viewport culling, NodePoolManager pooling, and shared ProceduralAtlas
 * sprites (batches directly with BackgroundLayer into 1 Draw Call, zero per-frame GC).
 */
export class CourseRenderer {
  private readonly root: Node;
  private readonly hazardPool: NodePoolManager;
  private readonly laserPool: NodePoolManager;
  private readonly boostPool: NodePoolManager;
  private readonly starPool: NodePoolManager;
  private readonly finishArch: Node;

  private readonly activeHazards = new Map<number, Node>();
  private readonly activeLasers = new Map<number, Node>();
  private readonly activeBoosts = new Map<number, Node>();
  private readonly activeStars = new Map<number, Node>();
  private readonly collectedStarIds = new Set<number>();

  // Pre-allocated scratch buffers reused every frame to prevent GC churn.
  private readonly padIdsScratch = new Set<number>();
  private readonly groundIdsScratch = new Set<number>();
  private readonly laserIdsScratch = new Set<number>();
  private readonly starIdsScratch = new Set<number>();
  private readonly visiblePadsScratch: BoostPadEntity[] = [];
  private readonly visibleHazardsScratch: HazardEntity[] = [];
  private readonly visibleStarsScratch: StarEntity[] = [];
  private readonly laserOpacityCache = new Map<Node, UIOpacity>();

  private courseIndex: CourseIndex | null = null;
  private elapsedSec = 0;

  public constructor(parent: Node) {
    this.root = new Node('CourseLayer');
    this.root.layer = parent.layer;
    parent.addChild(this.root);

    const atlas = getProceduralAtlas();

    this.hazardPool = new NodePoolManager({
      factory: () => this.createAtlasSprite('GroundBarrier', atlas.hazardGround, 60, 104, 0.5, 0),
      initialSize: 16,
      maxSize: 40,
    });

    this.laserPool = new NodePoolManager({
      factory: () => {
        const node = this.createAtlasSprite('AerialLaser', atlas.aerialLaser, 52, 112, 0.5, 0);
        this.laserOpacityCache.set(node, node.addComponent(UIOpacity));
        return node;
      },
      initialSize: 12,
      maxSize: 32,
    });

    this.boostPool = new NodePoolManager({
      factory: () => this.createAtlasSprite('BoostPad', atlas.boostPad, 150, 22, 0.5, 0.5),
      initialSize: 8,
      maxSize: 20,
    });

    this.starPool = new NodePoolManager({
      factory: () => this.createAtlasSprite('Star', atlas.star, 60, 60, 0.5, 0.5),
      initialSize: 36,
      maxSize: 96,
    });

    this.finishArch = this.createAtlasSprite('FinishArch', atlas.finishArch, 128, 348, 0.5, 0);
    this.finishArch.active = false;
    this.root.addChild(this.finishArch);
  }

  public setCourse(layout: CourseLayout): void {
    this.clearActive();
    this.collectedStarIds.clear();
    this.courseIndex = new CourseIndex(layout);
    this.finishArch.active = true;
  }

  public markStarCollected(starId: number): void {
    this.collectedStarIds.add(starId);
    const node = this.activeStars.get(starId);
    if (node !== undefined) {
      this.starPool.release(node);
      this.activeStars.delete(starId);
    }
  }

  public update(cameraX: number, dt: number): void {
    if (this.courseIndex === null) {
      return;
    }
    this.elapsedSec += dt;

    const visibleHalfW = Math.max(DESIGN_WIDTH, view.getVisibleSize().width) * 0.5;
    const halfVisibleM = visibleHalfW / WORLD_PX_PER_METER;
    const minX = cameraX - halfVisibleM - 6;
    const maxX = cameraX + halfVisibleM + 10;

    // 1. Boost pads
    const visiblePads = this.courseIndex.queryBoostPads(minX, maxX, this.visiblePadsScratch);
    this.padIdsScratch.clear();
    for (let i = 0; i < visiblePads.length; i += 1) {
      const pad = visiblePads[i];
      if (pad === undefined) {
        continue;
      }
      this.padIdsScratch.add(pad.id);
      let node = this.activeBoosts.get(pad.id);
      if (node === undefined) {
        node = this.boostPool.acquire(this.root);
        this.activeBoosts.set(pad.id, node);
      }
      const screenX = (pad.x + pad.width * 0.5 - cameraX) * WORLD_PX_PER_METER;
      node.setPosition(screenX, TRACK_GROUND_OFFSET_Y + 2, 0);
    }
    this.releaseMissing(this.activeBoosts, this.padIdsScratch, this.boostPool);

    // 2. Hazards (ground barriers & aerial lasers)
    const visibleHazards = this.courseIndex.queryHazards(minX, maxX, this.visibleHazardsScratch);
    this.groundIdsScratch.clear();
    this.laserIdsScratch.clear();
    for (let i = 0; i < visibleHazards.length; i += 1) {
      const hazard = visibleHazards[i];
      if (hazard !== undefined) {
        this.placeHazard(hazard, cameraX);
      }
    }
    this.releaseMissing(this.activeHazards, this.groundIdsScratch, this.hazardPool);
    this.releaseMissing(this.activeLasers, this.laserIdsScratch, this.laserPool);

    // 3. Stars
    const visibleStars = this.courseIndex.queryStars(minX, maxX, this.visibleStarsScratch);
    this.starIdsScratch.clear();
    for (let i = 0; i < visibleStars.length; i += 1) {
      const star = visibleStars[i];
      if (star === undefined || this.collectedStarIds.has(star.id)) {
        continue;
      }
      this.starIdsScratch.add(star.id);
      let node = this.activeStars.get(star.id);
      if (node === undefined) {
        node = this.starPool.acquire(this.root);
        this.activeStars.set(star.id, node);
      }
      const bob = Math.sin(this.elapsedSec * 4.5 + star.x * 0.25) * 6;
      const sx = (star.x - cameraX) * WORLD_PX_PER_METER;
      const sy = TRACK_GROUND_OFFSET_Y + star.y * WORLD_PX_PER_METER + bob;
      node.setPosition(sx, sy, 0);
      // Mario-style horizontal coin glint spin instead of flat wobble.
      const spinScaleX = 0.68 + 0.32 * Math.abs(Math.cos(this.elapsedSec * 3.4 + star.id));
      node.setScale(spinScaleX, 1, 1);
    }
    this.releaseMissing(this.activeStars, this.starIdsScratch, this.starPool);

    // 4. Finish arch
    const finishScreenX = (this.courseIndex.layout.lengthM - cameraX) * WORLD_PX_PER_METER;
    this.finishArch.active =
      finishScreenX > -visibleHalfW - 180 && finishScreenX < visibleHalfW + 180;
    this.finishArch.setPosition(finishScreenX, TRACK_GROUND_OFFSET_Y, 0);
  }

  public clearActive(): void {
    this.hazardPool.releaseAll();
    this.laserPool.releaseAll();
    this.boostPool.releaseAll();
    this.starPool.releaseAll();
    this.activeHazards.clear();
    this.activeLasers.clear();
    this.activeBoosts.clear();
    this.activeStars.clear();
    this.finishArch.active = false;
  }

  private createAtlasSprite(
    name: string,
    frame: SpriteFrame,
    w: number,
    h: number,
    anchorX: number,
    anchorY: number,
  ): Node {
    const node = new Node(name);
    node.layer = this.root.layer;
    const ui = node.addComponent(UITransform);
    ui.setContentSize(w, h);
    ui.setAnchorPoint(anchorX, anchorY);
    const sprite = node.addComponent(Sprite);
    sprite.sizeMode = Sprite.SizeMode.CUSTOM;
    sprite.spriteFrame = frame;
    return node;
  }

  private placeHazard(hazard: HazardEntity, cameraX: number): void {
    const sx = (hazard.x + hazard.width * 0.5 - cameraX) * WORLD_PX_PER_METER;
    const sy = TRACK_GROUND_OFFSET_Y + hazard.y * WORLD_PX_PER_METER;

    if (hazard.kind === 'groundBarrier') {
      this.groundIdsScratch.add(hazard.id);
      let node = this.activeHazards.get(hazard.id);
      if (node === undefined) {
        node = this.hazardPool.acquire(this.root);
        this.activeHazards.set(hazard.id, node);
      }
      node.setPosition(sx, sy, 0);
      const scaleX = (hazard.width * WORLD_PX_PER_METER) / 52;
      const scaleY = (hazard.height * WORLD_PX_PER_METER) / 100;
      node.setScale(scaleX, scaleY, 1);
      return;
    }

    this.laserIdsScratch.add(hazard.id);
    let node = this.activeLasers.get(hazard.id);
    if (node === undefined) {
      node = this.laserPool.acquire(this.root);
      this.activeLasers.set(hazard.id, node);
    }
    node.setPosition(sx, sy, 0);
    const scaleX = (hazard.width * WORLD_PX_PER_METER) / 42;
    const scaleY = (hazard.height * WORLD_PX_PER_METER) / 108;
    node.setScale(scaleX, scaleY, 1);
    const opacity = this.laserOpacityCache.get(node);
    if (opacity !== undefined) {
      opacity.opacity = Math.round(228 + Math.sin(this.elapsedSec * 14 + hazard.id) * 27);
    }
  }

  private releaseMissing(
    active: Map<number, Node>,
    keepIds: Set<number>,
    pool: NodePoolManager,
  ): void {
    for (const [id, node] of active) {
      if (!keepIds.has(id)) {
        pool.release(node);
        active.delete(id);
      }
    }
  }
}
