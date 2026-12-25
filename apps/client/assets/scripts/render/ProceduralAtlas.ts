import { ImageAsset, Rect, Size, SpriteFrame, Texture2D } from 'cc';
import { PALETTE } from '../config';

export interface ProceduralAtlasFrames {
  readonly white: SpriteFrame;
  readonly circle: SpriteFrame;
  readonly curb: SpriteFrame;
  readonly cloud: SpriteFrame;
  readonly star: SpriteFrame;
  readonly hazardGround: SpriteFrame;
  readonly aerialLaser: SpriteFrame;
  readonly boostPad: SpriteFrame;
  readonly finishArch: SpriteFrame;
  readonly farHill: SpriteFrame;
  readonly nearHill: SpriteFrame;
  readonly pill: SpriteFrame;
}

const ATLAS_SIZE = 512;

let cachedFrames: ProceduralAtlasFrames | null = null;

function drawRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function sliceFrame(texture: Texture2D, x: number, y: number, w: number, h: number): SpriteFrame {
  const frame = new SpriteFrame();
  frame.packable = false;
  frame.reset({
    texture,
    rect: new Rect(x, y, w, h),
    originalSize: new Size(w, h),
  });
  return frame;
}

/**
 * Generates a single 512x512 offscreen-canvas Texture2D containing all procedural
 * world, course, particle, shadow, and HUD sprites so Cocos Batcher2D merges them
 * into minimal Draw Calls with zero runtime Graphics mesh rebuilds.
 */
export function getProceduralAtlas(): ProceduralAtlasFrames {
  if (cachedFrames !== null) {
    return cachedFrames;
  }

  const canvas = document.createElement('canvas');
  canvas.width = ATLAS_SIZE;
  canvas.height = ATLAS_SIZE;
  const ctx = canvas.getContext('2d');
  if (ctx === null) {
    throw new Error('Failed to acquire 2D canvas context for ProceduralAtlas');
  }

  ctx.clearRect(0, 0, ATLAS_SIZE, ATLAS_SIZE);

  // 1. Solid white block (inset 1px to avoid linear-filter edge bleed)
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(1, 1, 10, 10);

  // 2. Anti-aliased solid white circle (for particles, shadows, HUD progress dots)
  ctx.beginPath();
  ctx.arc(32, 18, 14, 0, Math.PI * 2);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();

  // 3. Coral track curb pill (36x14 at 54, 4)
  ctx.fillStyle = PALETTE.curbCoral;
  drawRoundRect(ctx, 54, 4, 34, 12, 5);
  ctx.fill();

  // 4. Fluffy pastel cloud (120x74 at 96, 6)
  ctx.save();
  ctx.translate(156, 46);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.91)';
  ctx.beginPath();
  ctx.arc(-28, 4, 24, 0, Math.PI * 2);
  ctx.arc(0, -10, 32, 0, Math.PI * 2);
  ctx.arc(30, 2, 24, 0, Math.PI * 2);
  ctx.arc(4, 10, 25, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // 5. Shiny Gold Coin with Star Emblem (60x60 at 228, 4)
  ctx.save();
  ctx.translate(258, 34);
  // Warm gold outer halo
  ctx.fillStyle = 'rgba(251, 191, 36, 0.26)';
  ctx.beginPath();
  ctx.arc(0, 0, 27, 0, Math.PI * 2);
  ctx.fill();

  // Outer coin rim
  ctx.beginPath();
  ctx.arc(0, 0, 21, 0, Math.PI * 2);
  ctx.fillStyle = '#D97706';
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = '#92400E';
  ctx.stroke();

  // Bright gold coin face
  ctx.beginPath();
  ctx.arc(0, 0, 17, 0, Math.PI * 2);
  ctx.fillStyle = PALETTE.starGold;
  ctx.fill();

  // Top-left specular shine crescent
  ctx.beginPath();
  ctx.arc(-4, -5, 11, Math.PI * 0.9, Math.PI * 1.65);
  ctx.strokeStyle = '#FEF9C3';
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  ctx.stroke();

  // Center embossed star emblem
  ctx.beginPath();
  const outerR = 10;
  const innerR = 4.6;
  for (let i = 0; i < 10; i += 1) {
    const r = i % 2 === 0 ? outerR : innerR;
    const a = (i * Math.PI) / 5 - Math.PI / 2;
    const px = Math.cos(a) * r;
    const py = Math.sin(a) * r;
    if (i === 0) {
      ctx.moveTo(px, py);
    } else {
      ctx.lineTo(px, py);
    }
  }
  ctx.closePath();
  ctx.fillStyle = '#FFFBEB';
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = '#B45309';
  ctx.stroke();
  ctx.restore();

  // 6. Solid Mario-Style Pipe / Stone Pillar Obstacle (60x104 at 294, 4)
  ctx.save();
  ctx.translate(324, 4);
  // Lower pipe shaft (inset from cap, solid dark outline)
  ctx.fillStyle = '#16A34A';
  ctx.strokeStyle = PALETTE.inkDark;
  ctx.lineWidth = 4;
  ctx.fillRect(-21, 24, 42, 76);
  // Specular highlight stripe on left of shaft
  ctx.fillStyle = '#4ADE80';
  ctx.fillRect(-16, 26, 8, 72);
  ctx.fillStyle = '#86EFAC';
  ctx.fillRect(-14, 26, 3, 72);
  // Deep shadow stripe on right of shaft
  ctx.fillStyle = '#15803D';
  ctx.fillRect(8, 26, 11, 72);
  // Horizontal shadow seam right under pipe lip
  ctx.fillStyle = 'rgba(15, 23, 42, 0.32)';
  ctx.fillRect(-20, 26, 40, 7);
  // Subtle masonry/metal rivets near base so it feels heavy & anchored
  ctx.fillStyle = '#14532D';
  ctx.fillRect(-21, 90, 42, 10);
  ctx.strokeRect(-21, 24, 42, 76);

  // Flared overhanging top pipe cap (stands out unmistakably as a solid standable platform)
  ctx.fillStyle = '#22C55E';
  drawRoundRect(ctx, -27, 2, 54, 24, 5);
  ctx.fill();
  // Specular highlight & right shading on cap
  ctx.fillStyle = '#86EFAC';
  ctx.fillRect(-21, 5, 8, 18);
  ctx.fillStyle = '#15803D';
  ctx.fillRect(11, 5, 13, 18);
  // Top rim highlight line
  ctx.fillStyle = '#DCFCE7';
  ctx.fillRect(-23, 4, 46, 3);
  drawRoundRect(ctx, -27, 2, 54, 24, 5);
  ctx.stroke();
  ctx.restore();

  // 7. Solid Aerial Spiky Electric Barrier (52x112 at 358, 4)
  ctx.save();
  ctx.translate(384, 4);
  // Metallic side spikes along left & right edges
  ctx.fillStyle = '#475569';
  ctx.strokeStyle = PALETTE.inkDark;
  ctx.lineWidth = 2.5;
  for (let sy = 26; sy <= 82; sy += 18) {
    // Left spike
    ctx.beginPath();
    ctx.moveTo(-16, sy - 6);
    ctx.lineTo(-25, sy);
    ctx.lineTo(-16, sy + 6);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // Right spike
    ctx.beginPath();
    ctx.moveTo(16, sy - 6);
    ctx.lineTo(25, sy);
    ctx.lineTo(16, sy + 6);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
  // Solid crimson hazard body with dark outline
  ctx.fillStyle = '#DC2626';
  ctx.strokeStyle = PALETTE.inkDark;
  ctx.lineWidth = 3.5;
  drawRoundRect(ctx, -16, 18, 32, 74, 4);
  ctx.fill();
  ctx.stroke();
  // Pulsing bright inner plasma core
  ctx.fillStyle = '#FCA5A5';
  drawRoundRect(ctx, -7, 22, 14, 66, 3);
  ctx.fill();
  ctx.fillStyle = '#FFF1F2';
  ctx.fillRect(-3, 24, 6, 62);
  // Heavy dark-iron top & bottom emitter caps with yellow/black caution bands
  const drawCap = (capY: number): void => {
    ctx.fillStyle = '#334155';
    drawRoundRect(ctx, -21, capY, 42, 18, 5);
    ctx.fill();
    ctx.fillStyle = '#FACC15';
    ctx.fillRect(-14, capY + 5, 8, 8);
    ctx.fillRect(6, capY + 5, 8, 8);
    drawRoundRect(ctx, -21, capY, 42, 18, 5);
    ctx.stroke();
  };
  drawCap(2);
  drawCap(90);
  ctx.restore();

  // 8. White Rounded Pill (96x44 at 414, 4) - tinted for HUD pills & YOU tag
  ctx.fillStyle = '#FFFFFF';
  drawRoundRect(ctx, 416, 6, 92, 40, 20);
  ctx.fill();

  // 9. Boost Pad (150x22 at 4, 124)
  ctx.save();
  ctx.translate(79, 135);
  ctx.fillStyle = PALETTE.boostPad;
  drawRoundRect(ctx, -72, -8, 144, 16, 8);
  ctx.fill();
  ctx.strokeStyle = PALETTE.boostChevron;
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (let k = -1; k <= 1; k += 1) {
    const cx = k * 34;
    ctx.beginPath();
    ctx.moveTo(cx - 10, -4);
    ctx.lineTo(cx + 4, 0);
    ctx.lineTo(cx - 10, 4);
    ctx.stroke();
  }
  ctx.restore();

  // 10. Finish Arch (128x176 at 360, 124) -> scaled 2x vertically in scene (352px tall)
  ctx.save();
  ctx.translate(424, 126);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(-6, 0, 12, 170);
  for (let r = 0; r < 2; r += 1) {
    for (let c = 0; c < 6; c += 1) {
      ctx.fillStyle = (r + c) % 2 === 0 ? PALETTE.inkDark : '#FFFFFF';
      ctx.fillRect(-60 + c * 20, r * 14, 20, 14);
    }
  }
  ctx.restore();

  // 11. Far Hill seamless tile (draw with 4px horizontal bleed, slice inner 500px to avoid edge seam)
  ctx.save();
  ctx.beginPath();
  ctx.rect(2, 316, 508, 92);
  ctx.clip();
  ctx.translate(6, 316);
  ctx.fillStyle = PALETTE.hillFar;
  ctx.beginPath();
  ctx.moveTo(-4, 92);
  for (let x = -4; x <= 504; x += 4) {
    const t = x / 500;
    const h = 44 + Math.sin(t * Math.PI * 4) * 24 + Math.cos(t * Math.PI * 2) * 12;
    ctx.lineTo(x, 92 - h);
  }
  ctx.lineTo(504, 92);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // 12. Near Hill seamless tile (draw with 4px horizontal bleed, slice inner 500px to avoid edge seam)
  ctx.save();
  ctx.beginPath();
  ctx.rect(2, 420, 508, 84);
  ctx.clip();
  ctx.translate(6, 420);
  ctx.fillStyle = PALETTE.hillNear;
  ctx.beginPath();
  ctx.moveTo(-4, 84);
  for (let x = -4; x <= 504; x += 4) {
    const t = x / 500;
    const h = 34 + Math.sin(t * Math.PI * 6 + 0.8) * 22;
    ctx.lineTo(x, 84 - h);
  }
  ctx.lineTo(504, 84);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  const imageAsset = new ImageAsset(canvas);
  const texture = new Texture2D();
  texture.image = imageAsset;

  cachedFrames = {
    white: sliceFrame(texture, 2, 2, 8, 8),
    circle: sliceFrame(texture, 16, 2, 32, 32),
    curb: sliceFrame(texture, 53, 3, 36, 14),
    cloud: sliceFrame(texture, 96, 6, 120, 74),
    star: sliceFrame(texture, 228, 4, 60, 60),
    hazardGround: sliceFrame(texture, 294, 4, 60, 104),
    aerialLaser: sliceFrame(texture, 358, 4, 52, 112),
    pill: sliceFrame(texture, 415, 5, 94, 42),
    boostPad: sliceFrame(texture, 4, 124, 150, 22),
    finishArch: sliceFrame(texture, 360, 124, 128, 174),
    farHill: sliceFrame(texture, 6, 316, 500, 92),
    nearHill: sliceFrame(texture, 6, 420, 500, 84),
  };

  return cachedFrames;
}
