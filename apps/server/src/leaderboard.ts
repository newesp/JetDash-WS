import type { CharacterId } from '@jetdash/protocol';

export interface LeaderboardEntry {
  readonly nickname: string;
  readonly characterId: CharacterId;
  readonly score: number;
  readonly stars: number;
  readonly finishTimeMs: number;
  readonly isBot: boolean;
  readonly recordedAt: string;
}

const DEFAULT_MAX_ENTRIES = 20;

const BASELINE_RECORDS: readonly Omit<LeaderboardEntry, 'recordedAt'>[] = [
  {
    nickname: 'Jet Bunny Ace',
    characterId: 0,
    score: 1750,
    stars: 15,
    finishTimeMs: 49200,
    isBot: true,
  },
  {
    nickname: 'Dash Panda Pro',
    characterId: 5,
    score: 1620,
    stars: 14,
    finishTimeMs: 49850,
    isBot: true,
  },
  {
    nickname: 'Turbo Fox Kid',
    characterId: 3,
    score: 1490,
    stars: 12,
    finishTimeMs: 50400,
    isBot: true,
  },
  {
    nickname: 'Sparky Cat Nova',
    characterId: 2,
    score: 1360,
    stars: 11,
    finishTimeMs: 51100,
    isBot: true,
  },
  {
    nickname: 'Rocket Bear Rex',
    characterId: 1,
    score: 1210,
    stars: 9,
    finishTimeMs: 52300,
    isBot: true,
  },
  {
    nickname: 'Astro Frog Hop',
    characterId: 4,
    score: 1080,
    stars: 8,
    finishTimeMs: 53150,
    isBot: true,
  },
];

/**
 * In-memory Top-20 Leaderboard seeded with baseline bot scores on startup
 * (Render free tier has no persistent disk).
 */
export class LeaderboardStore {
  private readonly maxEntries: number;
  private entries: LeaderboardEntry[];

  public constructor(maxEntries = DEFAULT_MAX_ENTRIES) {
    this.maxEntries = maxEntries;
    const nowIso = new Date().toISOString();
    this.entries = BASELINE_RECORDS.map((record) => ({
      ...record,
      recordedAt: nowIso,
    }));
  }

  public record(entry: Omit<LeaderboardEntry, 'recordedAt'>): void {
    this.entries.push({
      ...entry,
      recordedAt: new Date().toISOString(),
    });
    this.entries.sort((a, b) => b.score - a.score || a.finishTimeMs - b.finishTimeMs);
    if (this.entries.length > this.maxEntries) {
      this.entries.length = this.maxEntries;
    }
  }

  public getTop(limit = this.maxEntries): readonly LeaderboardEntry[] {
    const safeLimit = Math.max(0, Math.min(limit, this.entries.length));
    return this.entries.slice(0, safeLimit);
  }
}
