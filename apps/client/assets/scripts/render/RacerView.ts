import { Graphics, Label, Node, Sprite, SpriteFrame, UIOpacity, UITransform } from 'cc';
import { PALETTE, TRACK_GROUND_OFFSET_Y, WORLD_PX_PER_METER, hexColor } from '../config';
import { NodePoolManager } from '../core/NodePoolManager';
import { CHARACTER_ROSTER, RacerFlag, type CharacterId } from '../vendor/protocol/index';

export interface RacerRenderState {
  readonly racerId: number;
  readonly characterId: CharacterId;
  readonly nickname: string;
  readonly isLocal: boolean;
  readonly x: number;
  readonly y: number;
  readonly vy: number;
  readonly flags: number;
}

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
}

interface ParticleState {
  readonly node: Node;
  readonly opacity: UIOpacity;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
}

/**
 * Manages all 6 animal Racer sprites with dynamic altitude shadows, procedural
 * squash-and-stretch animations, stun blink feedback, and a 64-node pooled particle system.
 */
export class RacerView {
  private readonly racerLayer: Node;
  private readonly particleLayer: Node;
  private readonly sprites = new Map<CharacterId, SpriteFrame>();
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
      initialSize: 32,
      maxSize: 64,
    });
  }

  public setSpriteFrames(frames: Map<CharacterId, SpriteFrame>): void {
    this.sprites.clear();
    for (const [id, frame] of frames) {
      this.sprites.set(id, frame);
    }
    for (const slot of this.slots.values()) {
      this.applySprite(slot, slot.characterId);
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
    const originY = TRACK_GROUND_OFFSET_Y + worldY * WORLD_PX_PER_METER + 26;
    for (let i = 0; i < count; i += 1) {
      if (this.activeParticles.length >= 64) {
        break;
      }
      const angle = (i / count) * Math.PI * 2;
      const speed = 110 + (i % 3) * 45;
      this.spawnParticle(
        originX,
        originY,
        Math.cos(angle) * speed,
        Math.sin(angle) * speed,
        0.35,
        colorHex,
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
        this.applySprite(slot, r.characterId);
      }

      const screenX = (r.x - cameraX) * WORLD_PX_PER_METER;
      const screenY = TRACK_GROUND_OFFSET_Y + r.y * WORLD_PX_PER_METER;
      const jetting = (r.flags & RacerFlag.JETTING) !== 0;
      const stunned = (r.flags & RacerFlag.STUNNED) !== 0;
      const boosted = (r.flags & RacerFlag.BOOSTED) !== 0;
      const airborne = r.y > 0.12;

      if (slot.wasAirborne && !airborne && r.vy <= 0.1) {
        slot.squash = 0.78;
      }
      slot.wasAirborne = airborne;
      slot.squash += (1 - slot.squash) * Math.min(1, dt * 12);

      // Root holds horizontal position; shadow stays pinned to ground.
      slot.root.setPosition(screenX, TRACK_GROUND_OFFSET_Y, 0);
      const shadowScale = Math.max(0.32, 1 - r.y / 14);
      slot.shadow.setScale(shadowScale, shadowScale * 0.45, 1);

      // Character bounce, tilt, and squash-and-stretch.
      const runBob = airborne ? 0 : Math.abs(Math.sin(this.timeSec * 16 + r.racerId)) * 8;
      const localY = screenY - TRACK_GROUND_OFFSET_Y + runBob;
      slot.spriteHolder.setPosition(0, localY, 0);

      const scaleY = slot.squash;
      const scaleX = 1 / slot.squash;
      slot.spriteHolder.setScale(scaleX, scaleY, 1);

      const tiltDeg = jetting
        ? -10
        : boosted
          ? -14
          : airborne
            ? -4
            : Math.sin(this.timeSec * 16 + r.racerId) * 3;
      slot.spriteHolder.setRotationFromEuler(0, 0, tiltDeg);

      // Stun blink feedback.
      slot.opacity.opacity = stunned && Math.floor(this.timeSec * 18) % 2 === 0 ? 140 : 255;

      // Floating "YOU" marker above local racer.
      slot.tagBg.active = r.isLocal;
      if (r.isLocal) {
        slot.tagBg.setPosition(0, localY + 102, 0);
      }

      // Emit pooled jetpack flame trail while thrusting.
      if (jetting && this.activeParticles.length < 60 && Math.random() < 0.85) {
        const flameColor = boosted
          ? PALETTE.boostPad
          : Math.random() > 0.45
            ? PALETTE.starGold
            : PALETTE.accentPink;
        this.spawnParticle(
          screenX - 24,
          screenY + 24,
          -140 - Math.random() * 60,
          -110 - Math.random() * 60,
          0.26 + Math.random() * 0.14,
          flameColor,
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
  ): void {
    const node = this.particlePool.acquire(this.particleLayer);
    node.setPosition(x, y, 0);
    const g = node.getComponent(Graphics);
    if (g !== null) {
      g.clear();
      g.fillColor = hexColor(colorHex);
      g.circle(0, 0, 7 + Math.random() * 4);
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
    this.racerLayer.addChild(root);

    const shadow = new Node('Shadow');
    const sg = shadow.addComponent(Graphics);
    sg.fillColor = hexColor(PALETTE.inkDark, 50);
    sg.ellipse(0, 0, 32, 16);
    sg.fill();
    root.addChild(shadow);

    const spriteHolder = new Node('SpriteHolder');
    const opacity = spriteHolder.addComponent(UIOpacity);
    root.addChild(spriteHolder);

    const spriteNode = new Node('CharacterSprite');
    const ui = spriteNode.addComponent(UITransform);
    ui.setContentSize(88, 88);
    ui.setAnchorPoint(0.5, 0.05);
    const sprite = spriteNode.addComponent(Sprite);
    sprite.sizeMode = Sprite.SizeMode.CUSTOM;
    spriteHolder.addChild(spriteNode);

    const fallback = new Node('FallbackBadge');
    const fg = fallback.addComponent(Graphics);
    const meta = CHARACTER_ROSTER[r.characterId] ?? CHARACTER_ROSTER[0];
    fg.fillColor = hexColor(meta !== undefined ? meta.primaryHex : PALETTE.accentPink);
    fg.strokeColor = hexColor('#FFFFFF');
    fg.lineWidth = 4;
    fg.circle(0, 38, 28);
    fg.fill();
    fg.stroke();
    spriteHolder.addChild(fallback);

    const tagBg = new Node('YouTag');
    const tg = tagBg.addComponent(Graphics);
    tg.fillColor = hexColor(PALETTE.accentPink);
    tg.roundRect(-24, -10, 48, 22, 11);
    tg.fill();
    const tagLabelNode = new Node('YouLabel');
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
    };

    this.applySprite(slot, r.characterId);
    return slot;
  }

  private applySprite(slot: RacerVisualSlot, characterId: CharacterId): void {
    const frame = this.sprites.get(characterId);
    if (frame !== undefined) {
      slot.sprite.node.layer = this.racerLayer.layer;
      slot.sprite.node.active = true;
      slot.sprite.sizeMode = Sprite.SizeMode.CUSTOM;
      slot.sprite.spriteFrame = frame;
      slot.sprite.node.getComponent(UITransform)?.setContentSize(88, 88);
      slot.fallback.active = false;
    } else {
      slot.sprite.node.active = false;
      slot.fallback.active = true;
    }
  }
}
