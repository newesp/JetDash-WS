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

  // 5. Golden Star with soft halo (60x60 at 228, 4)
  ctx.save();
  ctx.translate(258, 34);
  ctx.fillStyle = 'rgba(251, 191, 36, 0.28)';
  ctx.beginPath();
  ctx.arc(0, 0, 26, 0, Math.PI * 2);
  ctx.fill();

  ctx.beginPath();
  const outerR = 19;
  const innerR = 9;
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
  ctx.fillStyle = PALETTE.starGold;
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = PALETTE.starRim;
  ctx.stroke();
  ctx.restore();

  // 6. Ground Barrier Hazard (56x98 at 296, 4)
  ctx.save();
  ctx.translate(324, 4);
  ctx.fillStyle = PALETTE.hazardGround;
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = 4;
  drawRoundRect(ctx, -24, 2, 48, 92, 14);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = PALETTE.hazardStripe;
  drawRoundRect(ctx, -16, 36, 32, 12, 4);
  ctx.fill();
  drawRoundRect(ctx, -16, 64, 32, 12, 4);
  ctx.fill();

  ctx.fillStyle = '#FEF08A';
  ctx.beginPath();
  ctx.arc(0, 14, 8, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // 7. Aerial Laser Hazard (48x112 at 360, 4)
  ctx.save();
  ctx.translate(384, 4);
  ctx.fillStyle = 'rgba(244, 63, 94, 0.85)';
  drawRoundRect(ctx, -14, 16, 28, 76, 8);
  ctx.fill();
  ctx.fillStyle = PALETTE.laserCore;
  drawRoundRect(ctx, -6, 18, 12, 72, 4);
  ctx.fill();
  ctx.fillStyle = PALETTE.laserCap;
  drawRoundRect(ctx, -20, 0, 40, 18, 8);
  ctx.fill();
  drawRoundRect(ctx, -20, 90, 40, 18, 8);
  ctx.fill();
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
    hazardGround: sliceFrame(texture, 296, 4, 56, 98),
    aerialLaser: sliceFrame(texture, 360, 4, 48, 112),
    pill: sliceFrame(texture, 415, 5, 94, 42),
    boostPad: sliceFrame(texture, 4, 124, 150, 22),
    finishArch: sliceFrame(texture, 360, 124, 128, 174),
    farHill: sliceFrame(texture, 6, 316, 500, 92),
    nearHill: sliceFrame(texture, 6, 420, 500, 84),
  };

  return cachedFrames;
}
