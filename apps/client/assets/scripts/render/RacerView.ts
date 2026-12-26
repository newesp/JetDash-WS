import { type Color, Label, Node, Sprite, UIOpacity, UITransform } from 'cc';
import { PALETTE, TRACK_GROUND_OFFSET_Y, WORLD_PX_PER_METER, hexColor } from '../config';
import { NodePoolManager } from '../core/NodePoolManager';
import type { RacerSpriteSet } from '../core/ResourceLoader';
import { CHARACTER_ROSTER, RacerFlag, type CharacterId } from '../vendor/protocol/index';
import { getProceduralAtlas } from './ProceduralAtlas';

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
  readonly spriteHolder: Node;
  readonly sprite: Sprite;
  readonly fallback: Node;
  readonly shadow: Node;
  readonly shield: Node;
  readonly shieldOpacity: UIOpacity;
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
  readonly sprite: Sprite;
  readonly opacity: UIOpacity;
  x: number;
  y: number;
  vx: number;
  vy: number;
  baseScale: number;
  life: number;
  maxLife: number;
}

function clamp(val: number, min: number, max: number): number {
  return val < min ? min : val > max ? max : val;
}

/**
 * Renders all 6 animated animal Racers with 3-frame stride/flight animation,
 * layered batching (Shadows -> Racer Sprites -> Particles -> YOU Tag) so Graphics
 * never interrupts Sprite batching, and a zero-GC 72-node pooled Sprite particle system.
 */
export class RacerView {
  private readonly shadowLayer: Node;
  private readonly shieldLayer: Node;
  private readonly spriteLayer: Node;
  private readonly particleContainer: Node;
  private readonly youTagBg: Node;
  private readonly youTagLabelNode: Node;

  private readonly spriteSets = new Map<CharacterId, RacerSpriteSet>();
  private readonly slots = new Map<number, RacerVisualSlot>();
  private readonly activeIdsScratch = new Set<number>();
  private readonly colorCache = new Map<string, Color>();
  private readonly particlePool: NodePoolManager;
  private readonly particleSlotByNode = new Map<Node, ParticleState>();
  private readonly activeParticles: ParticleState[] = [];
  private timeSec = 0;

  public constructor(racerLayer: Node, particleLayer: Node) {
    const atlas = getProceduralAtlas();

    // Separate sublayers inside racerLayer: all shadows batch with Course/Background,
    // followed by all 6 character sprites consecutively (zero batch breaks).
    this.shadowLayer = new Node('ShadowLayer');
    this.shadowLayer.layer = racerLayer.layer;
    racerLayer.addChild(this.shadowLayer);

    this.shieldLayer = new Node('ShieldLayer');
    this.shieldLayer.layer = racerLayer.layer;
    racerLayer.addChild(this.shieldLayer);

    this.spriteLayer = new Node('RacerSpriteLayer');
    this.spriteLayer.layer = racerLayer.layer;
    racerLayer.addChild(this.spriteLayer);

    // Keep particles in a dedicated container before youTagBg/youTagLabelNode so
    // acquiring pooled particles never requires setSiblingIndex(0).
    this.particleContainer = new Node('ParticleContainer');
    this.particleContainer.layer = particleLayer.layer;
    particleLayer.addChild(this.particleContainer);

    // Single reusable "YOU" tag placed above particles (pill batches with particles).
    this.youTagBg = new Node('YouTagBg');
    this.youTagBg.layer = particleLayer.layer;
    this.youTagBg.addComponent(UITransform).setContentSize(48, 22);
    const tagSprite = this.youTagBg.addComponent(Sprite);
    tagSprite.sizeMode = Sprite.SizeMode.CUSTOM;
    tagSprite.spriteFrame = atlas.pill;
    tagSprite.color = hexColor(PALETTE.accentPink);
    this.youTagBg.active = false;
    particleLayer.addChild(this.youTagBg);

    this.youTagLabelNode = new Node('YouTagLabel');
    this.youTagLabelNode.layer = particleLayer.layer;
    this.youTagLabelNode.addComponent(UITransform).setContentSize(48, 22);
    const tagLabel = this.youTagLabelNode.addComponent(Label);
    tagLabel.string = 'YOU';
    tagLabel.fontSize = 12;
    tagLabel.lineHeight = 16;
    tagLabel.isBold = true;
    tagLabel.color = hexColor('#FFFFFF');
    tagLabel.horizontalAlign = Label.HorizontalAlign.CENTER;
    tagLabel.verticalAlign = Label.VerticalAlign.CENTER;
    this.youTagLabelNode.active = false;
    particleLayer.addChild(this.youTagLabelNode);

    this.particlePool = new NodePoolManager({
      factory: () => {
        const node = new Node('FlameParticle');
        node.layer = particleLayer.layer;
        node.addComponent(UITransform).setContentSize(16, 16);
        const opacity = node.addComponent(UIOpacity);
        const sprite = node.addComponent(Sprite);
        sprite.sizeMode = Sprite.SizeMode.CUSTOM;
        sprite.spriteFrame = atlas.circle;
        this.particleSlotByNode.set(node, {
          node,
          sprite,
          opacity,
          x: 0,
          y: 0,
          vx: 0,
          vy: 0,
          baseScale: 1,
          life: 0,
          maxLife: 1,
        });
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

  public updateRacers(
    racers: readonly RacerRenderState[],
    cameraX: number,
    dt: number,
    openingShieldRemainingSec = 0,
  ): void {
    this.timeSec += dt;
    this.activeIdsScratch.clear();
    let localTagVisible = false;

    for (let i = 0; i < racers.length; i += 1) {
      const r = racers[i];
      if (r === undefined) {
        continue;
      }
      this.activeIdsScratch.add(r.racerId);
      let slot = this.slots.get(r.racerId);
      if (slot === undefined) {
        slot = this.createSlot(r);
        this.slots.set(r.racerId, slot);
      }

      if (slot.characterId !== r.characterId) {
        slot.characterId = r.characterId;
        this.applyPoseFrame(slot, slot.pose, true);
      }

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
      const stunned = (r.flags & (RacerFlag.STUNNED | RacerFlag.KNOCKBACK)) !== 0;
      const boosted = (r.flags & RacerFlag.BOOSTED) !== 0;
      const onPipePlatform = slot.displayY > 0.18 && !jetting && Math.abs(r.vy) < 0.15;
      const airborne = slot.displayY > 0.18 && !onPipePlatform;

      if (slot.wasAirborne && !airborne) {
        slot.squash = 0.76;
        this.spawnParticle(screenX - 10, TRACK_GROUND_OFFSET_Y + 4, -75, 25, 0.24, '#FFFFFF', 7);
        this.spawnParticle(screenX + 10, TRACK_GROUND_OFFSET_Y + 4, 40, 22, 0.24, '#FFFFFF', 6);
      } else if (!slot.wasAirborne && airborne && jetting) {
        slot.squash = 1.22;
      }
      slot.wasAirborne = airborne;
      slot.squash += (1 - slot.squash) * Math.min(1, dt * 12);

      const isMoving = r.vx > 1;
      const strideSpeed = isMoving ? Math.max(8, r.vx * 0.42) : 4.5;
      slot.stridePhase += dt * strideSpeed;

      let targetPose: PoseKey;
      if (airborne || jetting) {
        targetPose = 'fly';
      } else if (isMoving) {
        const stepHalf = Math.floor(slot.stridePhase / Math.PI);
        targetPose = stepHalf % 2 === 0 ? 'run1' : 'run2';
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

      // Pin shadow to ground & scale smoothly with altitude (batched in shadowLayer).
      slot.shadow.setPosition(screenX, TRACK_GROUND_OFFSET_Y, 0);
      const shadowScale = Math.max(0.3, 1 - slot.displayY / 13);
      slot.shadow.setScale(shadowScale, shadowScale * 0.44, 1);

      const runBob = airborne
        ? Math.sin(this.timeSec * 8 + r.racerId) * 2.5
        : isMoving
          ? Math.abs(Math.sin(slot.stridePhase)) * 12
          : Math.abs(Math.sin(slot.stridePhase * 0.7)) * 4;
      const worldScreenY = screenY + runBob;
      slot.spriteHolder.setPosition(screenX, worldScreenY, 0);

      const strideStretch = !airborne && isMoving ? 1 + Math.sin(slot.stridePhase * 2) * 0.055 : 1;
      const scaleY = slot.squash * strideStretch;
      const scaleX = 1 / scaleY;
      slot.spriteHolder.setScale(scaleX, scaleY, 1);

      const targetTilt =
        airborne || jetting
          ? clamp(r.vy * 1.1, -12, 16)
          : isMoving
            ? (boosted ? -6 : 0) + Math.sin(slot.stridePhase) * 6.5
            : 0;
      slot.smoothTilt += (targetTilt - slot.smoothTilt) * Math.min(1, dt * 14);
      slot.spriteHolder.setRotationFromEuler(0, 0, slot.smoothTilt);

      slot.opacity.opacity = stunned && Math.floor(this.timeSec * 18) % 2 === 0 ? 135 : 255;

      if (openingShieldRemainingSec > 0) {
        slot.shield.active = true;
        slot.shield.setPosition(screenX, worldScreenY + 42, 0);
        const pulse = 1 + Math.sin(this.timeSec * 10 + r.racerId) * 0.06;
        slot.shield.setScale(pulse, pulse, 1);
        const expiring = openingShieldRemainingSec < 0.7;
        slot.shieldOpacity.opacity = expiring && Math.floor(this.timeSec * 16) % 2 === 0 ? 42 : 108;
      } else if (slot.shield.active) {
        slot.shield.active = false;
      }

      if (r.isLocal) {
        localTagVisible = true;
        const tagY = worldScreenY + 104;
        this.youTagBg.setPosition(screenX, tagY, 0);
        this.youTagLabelNode.setPosition(screenX, tagY, 0);
      }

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

    this.youTagBg.active = localTagVisible;
    this.youTagLabelNode.active = localTagVisible;

    for (const [id, slot] of this.slots) {
      if (!this.activeIdsScratch.has(id)) {
        slot.shadow.destroy();
        slot.shield.destroy();
        slot.spriteHolder.destroy();
        this.slots.delete(id);
      }
    }

    this.updateParticles(dt);
  }

  public clear(): void {
    for (const slot of this.slots.values()) {
      slot.shadow.destroy();
      slot.shield.destroy();
      slot.spriteHolder.destroy();
    }
    this.slots.clear();
    this.youTagBg.active = false;
    this.youTagLabelNode.active = false;
    this.activeParticles.length = 0;
    this.particlePool.releaseAll();
  }

  private getCachedColor(hex: string): Color {
    let color = this.colorCache.get(hex);
    if (color === undefined) {
      color = hexColor(hex);
      this.colorCache.set(hex, color);
    }
    return color;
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
    const node = this.particlePool.acquire(this.particleContainer);
    const slot = this.particleSlotByNode.get(node);
    if (slot === undefined) {
      this.particlePool.release(node);
      return;
    }

    node.setPosition(x, y, 0);
    const baseScale = radius / 8;
    node.setScale(baseScale, baseScale, 1);
    slot.sprite.color = this.getCachedColor(colorHex);
    slot.opacity.opacity = 255;
    slot.x = x;
    slot.y = y;
    slot.vx = vx;
    slot.vy = vy;
    slot.baseScale = baseScale;
    slot.life = life;
    slot.maxLife = life;
    this.activeParticles.push(slot);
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
        // Swap-with-last O(1) removal avoids shifting array elements.
        const last = this.activeParticles.pop();
        if (last !== undefined && i < this.activeParticles.length) {
          this.activeParticles[i] = last;
        }
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.node.setPosition(p.x, p.y, 0);
      const ratio = p.life / p.maxLife;
      const sc = p.baseScale * ratio;
      p.node.setScale(sc, sc, 1);
      p.opacity.opacity = Math.round(ratio * 255);
    }
  }

  private createSlot(r: RacerRenderState): RacerVisualSlot {
    const atlas = getProceduralAtlas();

    const shadow = new Node(`Shadow_${String(r.racerId)}`);
    shadow.layer = this.shadowLayer.layer;
    shadow.addComponent(UITransform).setContentSize(64, 30);
    const shadowSprite = shadow.addComponent(Sprite);
    shadowSprite.sizeMode = Sprite.SizeMode.CUSTOM;
    shadowSprite.spriteFrame = atlas.circle;
    shadowSprite.color = hexColor(PALETTE.inkDark, 56);
    this.shadowLayer.addChild(shadow);

    const shield = new Node(`Shield_${String(r.racerId)}`);
    shield.layer = this.shieldLayer.layer;
    shield.addComponent(UITransform).setContentSize(112, 112);
    const shieldOpacity = shield.addComponent(UIOpacity);
    shieldOpacity.opacity = 108;
    const shieldSprite = shield.addComponent(Sprite);
    shieldSprite.sizeMode = Sprite.SizeMode.CUSTOM;
    shieldSprite.spriteFrame = atlas.circle;
    shieldSprite.color = hexColor(PALETTE.accentSky);
    shield.active = false;
    this.shieldLayer.addChild(shield);

    const spriteHolder = new Node(`Racer_${String(r.racerId)}`);
    spriteHolder.layer = this.spriteLayer.layer;
    const opacity = spriteHolder.addComponent(UIOpacity);
    this.spriteLayer.addChild(spriteHolder);

    const spriteNode = new Node('CharacterSprite');
    spriteNode.layer = this.spriteLayer.layer;
    const ui = spriteNode.addComponent(UITransform);
    ui.setContentSize(92, 92);
    ui.setAnchorPoint(0.5, 0.04);
    const sprite = spriteNode.addComponent(Sprite);
    sprite.sizeMode = Sprite.SizeMode.CUSTOM;
    spriteHolder.addChild(spriteNode);

    const fallback = new Node('FallbackBadge');
    fallback.layer = this.spriteLayer.layer;
    fallback.setPosition(0, 40, 0);
    fallback.addComponent(UITransform).setContentSize(56, 56);
    const fallbackSprite = fallback.addComponent(Sprite);
    fallbackSprite.sizeMode = Sprite.SizeMode.CUSTOM;
    fallbackSprite.spriteFrame = atlas.circle;
    const meta = CHARACTER_ROSTER[r.characterId] ?? CHARACTER_ROSTER[0];
    fallbackSprite.color = hexColor(meta !== undefined ? meta.primaryHex : PALETTE.accentPink);
    spriteHolder.addChild(fallback);

    const slot: RacerVisualSlot = {
      spriteHolder,
      sprite,
      fallback,
      shadow,
      shield,
      shieldOpacity,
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
      slot.sprite.node.layer = this.spriteLayer.layer;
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
