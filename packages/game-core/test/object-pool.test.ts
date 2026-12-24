import { describe, expect, it, vi } from 'vitest';
import { ObjectPool } from '../src/index.js';

interface TestParticle {
  id: number;
  active: boolean;
  x: number;
}

describe('ObjectPool', () => {
  it('pre-allocates initialSize items and reuses released instances without extra allocations', () => {
    let nextId = 1;
    const resetSpy = vi.fn((item: TestParticle) => {
      item.active = false;
      item.x = 0;
    });

    const pool = new ObjectPool<TestParticle>({
      factory: () => ({ id: nextId++, active: false, x: 0 }),
      reset: resetSpy,
      initialSize: 3,
      maxSize: 5,
    });

    expect(pool.totalCreated).toBe(3);
    expect(pool.availableCount).toBe(3);
    expect(pool.activeCount).toBe(0);

    const a = pool.acquire();
    const b = pool.acquire();
    a.active = true;
    a.x = 42;
    expect(pool.activeCount).toBe(2);
    expect(pool.availableCount).toBe(1);
    expect(pool.totalCreated).toBe(3);

    expect(pool.release(a)).toBe(true);
    expect(resetSpy).toHaveBeenCalledTimes(1);
    expect(a.active).toBe(false);
    expect(a.x).toBe(0);

    // Double-release is ignored safely
    expect(pool.release(a)).toBe(false);
    expect(resetSpy).toHaveBeenCalledTimes(1);

    const reused = pool.acquire();
    expect(reused).toBe(a);
    expect(pool.totalCreated).toBe(3);

    pool.releaseAll();
    expect(pool.activeCount).toBe(0);
    expect(pool.availableCount).toBe(3);
    expect(b.active).toBe(false);
  });

  it('caps retained instances at maxSize', () => {
    const pool = new ObjectPool<{ v: number }>({
      factory: () => ({ v: 0 }),
      reset: (item) => {
        item.v = 0;
      },
      maxSize: 2,
    });

    const items = [pool.acquire(), pool.acquire(), pool.acquire(), pool.acquire()];
    expect(pool.totalCreated).toBe(4);
    for (const item of items) {
      pool.release(item);
    }
    expect(pool.availableCount).toBe(2);
    expect(pool.activeCount).toBe(0);
  });
});
