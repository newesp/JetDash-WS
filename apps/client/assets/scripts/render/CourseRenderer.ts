import { Graphics, Node, UIOpacity } from 'cc';
import { PALETTE, TRACK_GROUND_OFFSET_Y, WORLD_PX_PER_METER, hexColor } from '../config';
import { NodePoolManager } from '../core/NodePoolManager';
import { CourseIndex, type CourseLayout, type HazardEntity } from '../vendor/game-core/index';

/**
 * Renders Hazards, Boost Pads, Stars, and the Finish Arch using CourseIndex
 * O(log N) viewport culling and NodePoolManager pooling (zero per-frame node churn).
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

  private courseIndex: CourseIndex | null = null;
  private elapsedSec = 0;

  public constructor(parent: Node) {
    this.root = new Node('CourseLayer');
    parent.addChild(this.root);

    this.hazardPool = new NodePoolManager({
      factory: () => {
        const node = new Node('GroundBarrier');
        const g = node.addComponent(Graphics);
        g.fillColor = hexColor(PALETTE.hazardGround);
        g.strokeColor = hexColor('#FFFFFF');
        g.lineWidth = 4;
        g.roundRect(-24, 0, 48, 92, 14);
        g.fill();
        g.stroke();

        g.fillColor = hexColor(PALETTE.hazardStripe);
        g.roundRect(-16, 18, 32, 12, 4);
        g.fill();
        g.roundRect(-16, 46, 32, 12, 4);
        g.fill();

        // Cute glowing beacon cap on top
        g.fillColor = hexColor('#FEF08A');
        g.circle(0, 82, 8);
        g.fill();
        return node;
      },
      initialSize: 12,
      maxSize: 28,
    });

    this.laserPool = new NodePoolManager({
      factory: () => {
        const node = new Node('AerialLaser');
        node.addComponent(UIOpacity);
        const g = node.addComponent(Graphics);
        g.fillColor = hexColor(PALETTE.laserGlow, 215);
        g.roundRect(-14, 16, 28, 76, 8);
        g.fill();
        g.fillColor = hexColor(PALETTE.laserCore);
        g.roundRect(-6, 18, 12, 72, 4);
        g.fill();
        g.fillColor = hexColor(PALETTE.laserCap);
        g.roundRect(-20, 0, 40, 18, 8);
        g.fill();
        g.roundRect(-20, 90, 40, 18, 8);
        g.fill();
        return node;
      },
      initialSize: 10,
      maxSize: 24,
    });

    this.boostPool = new NodePoolManager({
      factory: () => {
        const node = new Node('BoostPad');
        const g = node.addComponent(Graphics);
        g.fillColor = hexColor(PALETTE.boostPad);
        g.roundRect(-72, -6, 144, 16, 8);
        g.fill();
        g.strokeColor = hexColor(PALETTE.boostChevron);
        g.lineWidth = 4;
        for (let k = -1; k <= 1; k += 1) {
          const cx = k * 34;
          g.moveTo(cx - 10, -2);
          g.lineTo(cx + 4, 2);
          g.lineTo(cx - 10, 6);
          g.stroke();
        }
        return node;
      },
      initialSize: 6,
      maxSize: 16,
    });

    this.starPool = new NodePoolManager({
      factory: () => {
        const node = new Node('Star');
        const g = node.addComponent(Graphics);
        g.fillColor = hexColor(PALETTE.starGold, 70);
        g.circle(0, 0, 26);
        g.fill();

        g.fillColor = hexColor(PALETTE.starGold);
        g.strokeColor = hexColor(PALETTE.starRim);
        g.lineWidth = 3;
        const outerR = 19;
        const innerR = 9;
        for (let i = 0; i < 10; i += 1) {
          const r = i % 2 === 0 ? outerR : innerR;
          const a = (i * Math.PI) / 5 + Math.PI / 2;
          const px = Math.cos(a) * r;
          const py = Math.sin(a) * r;
          if (i === 0) {
            g.moveTo(px, py);
          } else {
            g.lineTo(px, py);
          }
        }
        g.close();
        g.fill();
        g.stroke();
        return node;
      },
      initialSize: 28,
      maxSize: 64,
    });

    this.finishArch = this.buildFinishArch();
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

    const minX = cameraX - 8;
    const maxX = cameraX + 48;

    // 1. Boost pads
    const visiblePads = this.courseIndex.queryBoostPads(minX, maxX);
    const padIds = new Set<number>();
    for (const pad of visiblePads) {
      padIds.add(pad.id);
      let node = this.activeBoosts.get(pad.id);
      if (node === undefined) {
        node = this.boostPool.acquire(this.root);
        this.activeBoosts.set(pad.id, node);
      }
      const screenX = (pad.x + pad.width * 0.5 - cameraX) * WORLD_PX_PER_METER;
      node.setPosition(screenX, TRACK_GROUND_OFFSET_Y, 0);
    }
    this.releaseMissing(this.activeBoosts, padIds, this.boostPool);

    // 2. Hazards (ground barriers & aerial lasers)
    const visibleHazards = this.courseIndex.queryHazards(minX, maxX);
    const groundIds = new Set<number>();
    const laserIds = new Set<number>();
    for (const hazard of visibleHazards) {
      this.placeHazard(hazard, cameraX, groundIds, laserIds);
    }
    this.releaseMissing(this.activeHazards, groundIds, this.hazardPool);
    this.releaseMissing(this.activeLasers, laserIds, this.laserPool);

    // 3. Stars
    const visibleStars = this.courseIndex.queryStars(minX, maxX);
    const starIds = new Set<number>();
    for (const star of visibleStars) {
      if (this.collectedStarIds.has(star.id)) {
        continue;
      }
      starIds.add(star.id);
      let node = this.activeStars.get(star.id);
      if (node === undefined) {
        node = this.starPool.acquire(this.root);
        this.activeStars.set(star.id, node);
      }
      const bob = Math.sin(this.elapsedSec * 4.5 + star.x * 0.25) * 6;
      const sx = (star.x - cameraX) * WORLD_PX_PER_METER;
      const sy = TRACK_GROUND_OFFSET_Y + star.y * WORLD_PX_PER_METER + bob;
      node.setPosition(sx, sy, 0);
      node.setRotationFromEuler(0, 0, Math.sin(this.elapsedSec * 2 + star.id) * 14);
    }
    this.releaseMissing(this.activeStars, starIds, this.starPool);

    // 4. Finish arch
    const finishScreenX = (this.courseIndex.layout.lengthM - cameraX) * WORLD_PX_PER_METER;
    this.finishArch.active = finishScreenX > -200 && finishScreenX < 1800;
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

  private placeHazard(
    hazard: HazardEntity,
    cameraX: number,
    groundIds: Set<number>,
    laserIds: Set<number>,
  ): void {
    const sx = (hazard.x + hazard.width * 0.5 - cameraX) * WORLD_PX_PER_METER;
    const sy = TRACK_GROUND_OFFSET_Y + hazard.y * WORLD_PX_PER_METER;

    if (hazard.kind === 'groundBarrier') {
      groundIds.add(hazard.id);
      let node = this.activeHazards.get(hazard.id);
      if (node === undefined) {
        node = this.hazardPool.acquire(this.root);
        this.activeHazards.set(hazard.id, node);
      }
      node.setPosition(sx, sy, 0);
      node.setScale(1, (hazard.height * WORLD_PX_PER_METER) / 92, 1);
      return;
    }

    laserIds.add(hazard.id);
    let node = this.activeLasers.get(hazard.id);
    if (node === undefined) {
      node = this.laserPool.acquire(this.root);
      this.activeLasers.set(hazard.id, node);
    }
    node.setPosition(sx, sy, 0);
    node.setScale(1, (hazard.height * WORLD_PX_PER_METER) / 108, 1);
    const opacity = node.getComponent(UIOpacity);
    if (opacity !== null) {
      opacity.opacity = Math.round(205 + Math.sin(this.elapsedSec * 12 + hazard.id) * 50);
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

  private buildFinishArch(): Node {
    const arch = new Node('FinishArch');
    const g = arch.addComponent(Graphics);
    // Posts
    g.fillColor = hexColor('#FFFFFF');
    g.rect(-12, 0, 24, 340);
    g.fill();
    // Checkered banner
    for (let r = 0; r < 2; r += 1) {
      for (let c = 0; c < 6; c += 1) {
        g.fillColor = hexColor((r + c) % 2 === 0 ? PALETTE.inkDark : '#FFFFFF');
        g.rect(-60 + c * 20, 300 + r * 20, 20, 20);
        g.fill();
      }
    }
    return arch;
  }
}
