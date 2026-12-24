import { ImageAsset, Rect, Size, SpriteFrame, Texture2D, resources } from 'cc';
import { CHARACTER_ROSTER, type CharacterId } from '../vendor/protocol/index';

export interface RacerSpriteSet {
  readonly run1: SpriteFrame;
  readonly run2: SpriteFrame;
  readonly fly: SpriteFrame;
}

function loadSpriteFrameDirect(path: string): Promise<SpriteFrame | null> {
  return new Promise((resolve) => {
    resources.load(path, SpriteFrame, (err, asset) => {
      if (Boolean(err) || asset === null) {
        resolve(null);
        return;
      }
      resolve(asset);
    });
  });
}

function loadFromTexture2D(path: string): Promise<SpriteFrame | null> {
  return new Promise((resolve) => {
    resources.load(path, Texture2D, (err, asset) => {
      if (Boolean(err) || asset === null || asset.width <= 0 || asset.height <= 0) {
        resolve(null);
        return;
      }
      const frame = new SpriteFrame();
      frame.packable = false;
      frame.reset({
        texture: asset,
        rect: new Rect(0, 0, asset.width, asset.height),
        originalSize: new Size(asset.width, asset.height),
      });
      resolve(frame);
    });
  });
}

function loadFromImageAsset(path: string): Promise<SpriteFrame | null> {
  return new Promise((resolve) => {
    resources.load(path, ImageAsset, (err, asset) => {
      if (Boolean(err) || asset === null) {
        resolve(null);
        return;
      }
      const frame = SpriteFrame.createWithImage(asset);
      frame.packable = false;
      resolve(frame);
    });
  });
}

async function loadAnySpriteFrame(basePath: string): Promise<SpriteFrame | null> {
  const direct =
    (await loadSpriteFrameDirect(`${basePath}/spriteFrame`)) ??
    (await loadSpriteFrameDirect(basePath));
  if (direct !== null) {
    return direct;
  }
  const fromTex =
    (await loadFromTexture2D(basePath)) ?? (await loadFromTexture2D(`${basePath}/texture`));
  if (fromTex !== null) {
    return fromTex;
  }
  return loadFromImageAsset(basePath);
}

/**
 * Loads animated SpriteFrame sets (run1, run2, fly) for all 6 animal racers.
 * Gracefully falls back to run1 if an optional animation frame is absent.
 */
export async function loadRacerSpriteSets(): Promise<Map<CharacterId, RacerSpriteSet>> {
  const sets = new Map<CharacterId, RacerSpriteSet>();
  const tasks = CHARACTER_ROSTER.map(async (meta) => {
    const base = `racers/${meta.slug}`;
    const [run1, run2, fly] = await Promise.all([
      loadAnySpriteFrame(base),
      loadAnySpriteFrame(`${base}-run2`),
      loadAnySpriteFrame(`${base}-fly`),
    ]);
    if (run1 !== null) {
      sets.set(meta.id, {
        run1,
        run2: run2 ?? run1,
        fly: fly ?? run1,
      });
    }
  });
  await Promise.all(tasks);
  return sets;
}

/** Convenience helper extracting portrait frames for Lobby/Result views. */
export function extractPortraitFrames(
  sets: Map<CharacterId, RacerSpriteSet>,
): Map<CharacterId, SpriteFrame> {
  const portraits = new Map<CharacterId, SpriteFrame>();
  for (const [id, set] of sets) {
    portraits.set(id, set.run1);
  }
  return portraits;
}
