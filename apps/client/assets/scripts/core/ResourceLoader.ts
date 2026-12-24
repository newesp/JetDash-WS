import { ImageAsset, Rect, Size, SpriteFrame, Texture2D, resources } from 'cc';
import { CHARACTER_ROSTER, type CharacterId } from '../vendor/protocol/index';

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

/**
 * Loads all 6 animal racer SpriteFrames from resources/racers.
 * Handles sprite-frame (Auto Atlas), default Cocos texture (Texture2D redirect),
 * and raw ImageAsset import types seamlessly.
 */
export async function loadRacerSprites(): Promise<Map<CharacterId, SpriteFrame>> {
  const sprites = new Map<CharacterId, SpriteFrame>();
  const tasks = CHARACTER_ROSTER.map(async (meta) => {
    const base = `racers/${meta.slug}`;
    const direct =
      (await loadSpriteFrameDirect(`${base}/spriteFrame`)) ?? (await loadSpriteFrameDirect(base));
    if (direct !== null) {
      sprites.set(meta.id, direct);
      return;
    }
    const fromTex = (await loadFromTexture2D(base)) ?? (await loadFromTexture2D(`${base}/texture`));
    if (fromTex !== null) {
      sprites.set(meta.id, fromTex);
      return;
    }
    const fromImg = await loadFromImageAsset(base);
    if (fromImg !== null) {
      sprites.set(meta.id, fromImg);
    }
  });
  await Promise.all(tasks);
  return sprites;
}
