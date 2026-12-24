export interface ObjectPoolOptions<T> {
  readonly factory: () => T;
  readonly reset: (item: T) => void;
  readonly initialSize?: number;
  readonly maxSize?: number;
}

/**
 * Reusable object pool to prevent GC spikes on hot loops (particles, props, snapshots).
 */
export class ObjectPool<T> {
  private readonly factory: () => T;
  private readonly reset: (item: T) => void;
  private readonly maxSize: number;
  private readonly available: T[] = [];
  private readonly active = new Set<T>();
  private createdCount = 0;

  public constructor(options: ObjectPoolOptions<T>) {
    this.factory = options.factory;
    this.reset = options.reset;
    this.maxSize = options.maxSize ?? Number.POSITIVE_INFINITY;

    const initialSize = Math.min(options.initialSize ?? 0, this.maxSize);
    for (let i = 0; i < initialSize; i += 1) {
      const item = this.factory();
      this.createdCount += 1;
      this.available.push(item);
    }
  }

  public get activeCount(): number {
    return this.active.size;
  }

  public get availableCount(): number {
    return this.available.length;
  }

  public get totalCreated(): number {
    return this.createdCount;
  }

  public acquire(): T {
    const recycled = this.available.pop();
    if (recycled !== undefined) {
      this.active.add(recycled);
      return recycled;
    }

    const item = this.factory();
    this.createdCount += 1;
    this.active.add(item);
    return item;
  }

  public release(item: T): boolean {
    if (!this.active.delete(item)) {
      return false;
    }
    this.reset(item);
    if (this.available.length < this.maxSize) {
      this.available.push(item);
    }
    return true;
  }

  public releaseAll(): void {
    for (const item of this.active) {
      this.reset(item);
      if (this.available.length < this.maxSize) {
        this.available.push(item);
      }
    }
    this.active.clear();
  }
}
