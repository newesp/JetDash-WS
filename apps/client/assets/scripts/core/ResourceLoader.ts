import { resources, SpriteFrame } from 'cc';
import { CHARACTER_ROSTER, type CharacterId } from '../vendor/protocol/index.js';

function loadSpriteFrame(path: string): Promise<SpriteFrame | null> {
  return new Promise((resolve) => {
    resources.load(path, SpriteFrame, (err, asset) => {
      if (err !== null || asset === null) {
        resolve(null);
        return;
      }
      resolve(asset);
    });
  });
}

/**
 * Loads all 6 animal racer SpriteFrames from the Auto Atlas-backed resources/racers folder.
 */
export async function loadRacerSprites(): Promise<Map<CharacterId, SpriteFrame>> {
  const sprites = new Map<CharacterId, SpriteFrame>();
  const tasks = CHARACTER_ROSTER.map(async (meta) => {
    const frame = await loadSpriteFrame(`racers/${meta.slug}/spriteFrame`);
    if (frame !== null) {
      sprites.set(meta.id, frame);
    }
  });
  await Promise.all(tasks);
  return sprites;
}
