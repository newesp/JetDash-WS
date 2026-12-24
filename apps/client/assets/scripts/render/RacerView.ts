import { Graphics, Label, Node, Sprite, UIOpacity, UITransform } from 'cc';
import { PALETTE, TRACK_GROUND_OFFSET_Y, WORLD_PX_PER_METER, hexColor } from '../config';
import { NodePoolManager } from '../core/NodePoolManager';
import type { RacerSpriteSet } from '../core/ResourceLoader';
import { CHARACTER_ROSTER, RacerFlag, type CharacterId } from '../vendor/protocol/index';

export interface RacerRenderState {
  readonly racerId: number;
  readonly characterId: CharacterId;
  readonly nickname: string;
  readonly isLocal: boolean;
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly flags: number;
}

type PoseKey = 'run1' | 'run2' | 'fly';

interface RacerVisualSlot {
  readonly root: Node;
  readonly spriteHolder: Node;
  readonly sprite: Sprite;
  readonly fallback: Node;
  readonly shadow: Node;
  readonly tagBg: Node;
  readonly opacity: UIOpacity;
  squash: number;
  wasAirborne: boolean;
  characterId: CharacterId;
  pose: PoseKey;
  stridePhase: number;
  lastStepHalf: number;
  displayX: number;
  displayY: number;
  initializedPos: boolean;
  smoothTilt: number;
}

interface ParticleState {
  readonly node: Node;
  readonly opacity: UIOpacity;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
}

function clamp(val: number, min: number, max: number): number {
  return val < min ? min : val > max ? max : val;
}

/**
 * Renders all 6 animated animal Racers with 3-frame stride/flight animation,
 * smooth remote damping (zero jitter), dynamic altitude shadows, footstep dust,
 * squash-and-stretch springs, and a 72-node pooled jetpack particle system.
 */
export class RacerView {
  private readonly racerLayer: Node;
  private readonly particleLayer: Node;
  private readonly spriteSets = new Map<CharacterId, RacerSpriteSet>();
  private readonly slots = new Map<number, RacerVisualSlot>();
  private readonly particlePool: NodePoolManager;
  private readonly activeParticles: ParticleState[] = [];
  private timeSec = 0;

  public constructor(racerLayer: Node, particleLayer: Node) {
    this.racerLayer = racerLayer;
    this.particleLayer = particleLayer;

    this.particlePool = new NodePoolManager({
      factory: () => {
        const node = new Node('FlameParticle');
        node.addComponent(UIOpacity);
        const g = node.addComponent(Graphics);
        g.fillColor = hexColor(PALETTE.starGold);
        g.circle(0, 0, 8);
        g.fill();
        return node;
      },
      initialSize: 36,
      maxSize: 72,
    });
  }

  public setSpriteSets(sets: Map<CharacterId, RacerSpriteSet>): void {
    this.spriteSets.clear();
    for (const [id, set] of sets) {
      this.spriteSets.set(id, set);
    }
    for (const slot of this.slots.values()) {
      this.applyPoseFrame(slot, slot.pose, true);
    }
  }

  public triggerSquash(racerId: number, squashValue: number): void {
    const slot = this.slots.get(racerId);
    if (slot !== undefined) {
      slot.squash = squashValue;
    }
  }

  public emitBurst(
    worldX: number,
    worldY: number,
    cameraX: number,
    colorHex: string,
    count = 8,
  ): void {
    const originX = (worldX - cameraX) * WORLD_PX_PER_METER;
    const originY = TRACK_GROUND_OFFSET_Y + worldY * WORLD_PX_PER_METER + 34;
    for (let i = 0; i < count; i += 1) {
      if (this.activeParticles.length >= 72) {
        break;
      }
      const angle = (i / count) * Math.PI * 2;
      const speed = 120 + (i % 3) * 45;
      this.spawnParticle(
        originX,
        originY,
        Math.cos(angle) * speed,
        Math.sin(angle) * speed,
        0.34,
        colorHex,
        7,
      );
    }
  }

  public updateRacers(racers: readonly RacerRenderState[], cameraX: number, dt: number): void {
    this.timeSec += dt;
    const activeIds = new Set<number>();

    for (const r of racers) {
      activeIds.add(r.racerId);
      let slot = this.slots.get(r.racerId);
      if (slot === undefined) {
        slot = this.createSlot(r);
        this.slots.set(r.racerId, slot);
      }

      if (slot.characterId !== r.characterId) {
        slot.characterId = r.characterId;
        this.applyPoseFrame(slot, slot.pose, true);
      }

      // Smooth visual coordinates: local player is already fixed-timestep interpolated;
      // remote racers get gentle exponential damping to eliminate residual network jitter.
      if (!slot.initializedPos || Math.abs(r.x - slot.displayX) > 10) {
        slot.displayX = r.x;
        slot.displayY = r.y;
        slot.initializedPos = true;
      } else if (r.isLocal) {
        slot.displayX = r.x;
        slot.displayY = r.y;
      } else {
        const smooth = 1 - Math.exp(-16 * dt);
        slot.displayX += (r.x - slot.displayX) * smooth;
        slot.displayY += (r.y - slot.displayY) * smooth;
      }

      const screenX = (slot.displayX - cameraX) * WORLD_PX_PER_METER;
      const screenY = TRACK_GROUND_OFFSET_Y + slot.displayY * WORLD_PX_PER_METER;
      const jetting = (r.flags & RacerFlag.JETTING) !== 0;
      const stunned = (r.flags & RacerFlag.STUNNED) !== 0;
      const boosted = (r.flags & RacerFlag.BOOSTED) !== 0;
      const airborne = slot.displayY > 0.18;

      if (slot.wasAirborne && !airborne) {
        slot.squash = 0.76;
        // Little landing dust puff
        this.spawnParticle(screenX - 10, TRACK_GROUND_OFFSET_Y + 4, -75, 25, 0.24, '#FFFFFF', 7);
        this.spawnParticle(screenX + 10, TRACK_GROUND_OFFSET_Y + 4, 40, 22, 0.24, '#FFFFFF', 6);
      } else if (!slot.wasAirborne && airborne && jetting) {
        slot.squash = 1.22;
      }
      slot.wasAirborne = airborne;
      slot.squash += (1 - slot.squash) * Math.min(1, dt * 12);

      // Advance running stride phase proportional to horizontal speed.
      const isMoving = r.vx > 1;
      const strideSpeed = isMoving ? Math.max(8, r.vx * 0.42) : 4.5;
      slot.stridePhase += dt * strideSpeed;

      // Choose animation pose: superhero fly when airborne/jetting, alternating stride on ground.
      let targetPose: PoseKey;
      if (airborne || jetting) {
        targetPose = 'fly';
      } else if (isMoving) {
        targetPose = Math.floor(slot.stridePhase / Math.PI) % 2 === 0 ? 'run1' : 'run2';
        const stepHalf = Math.floor(slot.stridePhase / Math.PI);
        if (stepHalf !== slot.lastStepHalf) {
          slot.lastStepHalf = stepHalf;
          if (this.activeParticles.length < 64) {
            this.spawnParticle(
              screenX - 18,
              TRACK_GROUND_OFFSET_Y + 4,
              -85 - Math.random() * 40,
              18 + Math.random() * 20,
              0.22,
              '#FEF3C7',
              5,
            );
          }
        }
      } else {
        targetPose = 'run1';
      }
      this.applyPoseFrame(slot, targetPose, false);

      // Pin shadow to ground & scale smoothly with altitude.
      slot.root.setPosition(screenX, TRACK_GROUND_OFFSET_Y, 0);
      const shadowScale = Math.max(0.3, 1 - slot.displayY / 13);
      slot.shadow.setScale(shadowScale, shadowScale * 0.44, 1);

      // Expressive stride bounce + rhythmic squash + velocity-driven flight pitch.
      const runBob = airborne
        ? Math.sin(this.timeSec * 8 + r.racerId) * 2.5
        : isMoving
          ? Math.abs(Math.sin(slot.stridePhase)) * 12
          : Math.abs(Math.sin(slot.stridePhase * 0.7)) * 4;
      const localY = screenY - TRACK_GROUND_OFFSET_Y + runBob;
      slot.spriteHolder.setPosition(0, localY, 0);

      const strideStretch = !airborne && isMoving ? 1 + Math.sin(slot.stridePhase * 2) * 0.055 : 1;
      const scaleY = slot.squash * strideStretch;
      const scaleX = 1 / scaleY;
      slot.spriteHolder.setScale(scaleX, scaleY, 1);

      // Positive Z rotation in Cocos tilts CCW (nose UP when facing RIGHT).
      const targetTilt =
        airborne || jetting
          ? clamp(r.vy * 1.1, -12, 16)
          : isMoving
            ? (boosted ? -6 : 0) + Math.sin(slot.stridePhase) * 6.5
            : 0;
      slot.smoothTilt += (targetTilt - slot.smoothTilt) * Math.min(1, dt * 14);
      slot.spriteHolder.setRotationFromEuler(0, 0, slot.smoothTilt);

      // Stun invulnerability flash.
      slot.opacity.opacity = stunned && Math.floor(this.timeSec * 18) % 2 === 0 ? 135 : 255;

      // Floating "YOU" marker above local racer.
      slot.tagBg.active = r.isLocal;
      if (r.isLocal) {
        slot.tagBg.setPosition(0, localY + 104, 0);
      }

      // Jetpack flame trail when thrusting or boosted.
      if ((jetting || boosted) && this.activeParticles.length < 68 && Math.random() < 0.9) {
        const flameColor = boosted
          ? PALETTE.boostPad
          : Math.random() > 0.42
            ? PALETTE.starGold
            : PALETTE.accentPink;
        this.spawnParticle(
          screenX - 28,
          screenY + 26,
          -150 - Math.random() * 70,
          (jetting ? -120 : -20) - Math.random() * 55,
          0.24 + Math.random() * 0.14,
          flameColor,
          7 + Math.random() * 4,
        );
      }
    }

    for (const [id, slot] of this.slots) {
      if (!activeIds.has(id)) {
        slot.root.destroy();
        this.slots.delete(id);
      }
    }

    this.updateParticles(dt);
  }

  public clear(): void {
    for (const slot of this.slots.values()) {
      slot.root.destroy();
    }
    this.slots.clear();
    this.activeParticles.length = 0;
    this.particlePool.releaseAll();
  }

  private spawnParticle(
    x: number,
    y: number,
    vx: number,
    vy: number,
    life: number,
    colorHex: string,
    radius: number,
  ): void {
    const node = this.particlePool.acquire(this.particleLayer);
    node.layer = this.particleLayer.layer;
    node.setPosition(x, y, 0);
    const g = node.getComponent(Graphics);
    if (g !== null) {
      g.clear();
      g.fillColor = hexColor(colorHex);
      g.circle(0, 0, radius);
      g.fill();
    }
    const opacity = node.getComponent(UIOpacity) ?? node.addComponent(UIOpacity);
    opacity.opacity = 255;
    this.activeParticles.push({ node, opacity, vx, vy, life, maxLife: life });
  }

  private updateParticles(dt: number): void {
    for (let i = this.activeParticles.length - 1; i >= 0; i -= 1) {
      const p = this.activeParticles[i];
      if (p === undefined) {
        continue;
      }
      p.life -= dt;
      if (p.life <= 0) {
        this.particlePool.release(p.node);
        this.activeParticles.splice(i, 1);
        continue;
      }
      const pos = p.node.getPosition();
      p.node.setPosition(pos.x + p.vx * dt, pos.y + p.vy * dt, 0);
      const ratio = p.life / p.maxLife;
      p.node.setScale(ratio, ratio, 1);
      p.opacity.opacity = Math.round(ratio * 255);
    }
  }

  private createSlot(r: RacerRenderState): RacerVisualSlot {
    const root = new Node(`Racer_${String(r.racerId)}`);
    root.layer = this.racerLayer.layer;
    this.racerLayer.addChild(root);

    const shadow = new Node('Shadow');
    shadow.layer = this.racerLayer.layer;
    const sg = shadow.addComponent(Graphics);
    sg.fillColor = hexColor(PALETTE.inkDark, 52);
    sg.ellipse(0, 0, 32, 15);
    sg.fill();
    root.addChild(shadow);

    const spriteHolder = new Node('SpriteHolder');
    spriteHolder.layer = this.racerLayer.layer;
    const opacity = spriteHolder.addComponent(UIOpacity);
    root.addChild(spriteHolder);

    const spriteNode = new Node('CharacterSprite');
    spriteNode.layer = this.racerLayer.layer;
    const ui = spriteNode.addComponent(UITransform);
    ui.setContentSize(92, 92);
    ui.setAnchorPoint(0.5, 0.04);
    const sprite = spriteNode.addComponent(Sprite);
    sprite.sizeMode = Sprite.SizeMode.CUSTOM;
    spriteHolder.addChild(spriteNode);

    const fallback = new Node('FallbackBadge');
    fallback.layer = this.racerLayer.layer;
    const fg = fallback.addComponent(Graphics);
    const meta = CHARACTER_ROSTER[r.characterId] ?? CHARACTER_ROSTER[0];
    fg.fillColor = hexColor(meta !== undefined ? meta.primaryHex : PALETTE.accentPink);
    fg.strokeColor = hexColor('#FFFFFF');
    fg.lineWidth = 4;
    fg.circle(0, 40, 28);
    fg.fill();
    fg.stroke();
    spriteHolder.addChild(fallback);

    const tagBg = new Node('YouTag');
    tagBg.layer = this.racerLayer.layer;
    const tg = tagBg.addComponent(Graphics);
    tg.fillColor = hexColor(PALETTE.accentPink);
    tg.roundRect(-24, -10, 48, 22, 11);
    tg.fill();
    const tagLabelNode = new Node('YouLabel');
    tagLabelNode.layer = this.racerLayer.layer;
    tagLabelNode.addComponent(UITransform).setContentSize(48, 22);
    const tagLabel = tagLabelNode.addComponent(Label);
    tagLabel.string = 'YOU';
    tagLabel.fontSize = 12;
    tagLabel.isBold = true;
    tagLabel.color = hexColor('#FFFFFF');
    tagLabel.horizontalAlign = Label.HorizontalAlign.CENTER;
    tagLabel.verticalAlign = Label.VerticalAlign.CENTER;
    tagBg.addChild(tagLabelNode);
    root.addChild(tagBg);

    const slot: RacerVisualSlot = {
      root,
      spriteHolder,
      sprite,
      fallback,
      shadow,
      tagBg,
      opacity,
      squash: 1,
      wasAirborne: false,
      characterId: r.characterId,
      pose: 'run1',
      stridePhase: r.racerId * 1.1,
      lastStepHalf: -1,
      displayX: r.x,
      displayY: r.y,
      initializedPos: false,
      smoothTilt: 0,
    };

    this.applyPoseFrame(slot, 'run1', true);
    return slot;
  }

  private applyPoseFrame(slot: RacerVisualSlot, pose: PoseKey, force: boolean): void {
    if (!force && slot.pose === pose) {
      return;
    }
    slot.pose = pose;
    const set = this.spriteSets.get(slot.characterId);
    if (set !== undefined) {
      const frame = set[pose];
      slot.sprite.node.layer = this.racerLayer.layer;
      slot.sprite.node.active = true;
      slot.sprite.sizeMode = Sprite.SizeMode.CUSTOM;
      slot.sprite.spriteFrame = frame;
      slot.sprite.node.getComponent(UITransform)?.setContentSize(92, 92);
      slot.fallback.active = false;
    } else {
      slot.sprite.node.active = false;
      slot.fallback.active = true;
    }
  }
}
