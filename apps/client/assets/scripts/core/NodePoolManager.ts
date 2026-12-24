import { Node } from 'cc';
import { ObjectPool } from '../vendor/game-core/index';

export interface NodePoolOptions {
  readonly factory: () => Node;
  readonly reset?: (node: Node) => void;
  readonly initialSize?: number;
  readonly maxSize?: number;
}

/**
 * Cocos Creator Node pool backed by @jetdash/game-core's ObjectPool<T>.
 * Prevents runtime instantiate/destroy GC churn during races.
 */
export class NodePoolManager {
  private readonly pool: ObjectPool<Node>;

  public constructor(options: NodePoolOptions) {
    this.pool = new ObjectPool<Node>({
      factory: () => {
        const node = options.factory();
        node.active = false;
        return node;
      },
      reset: (node) => {
        node.active = false;
        node.removeFromParent();
        node.setScale(1, 1, 1);
        node.setRotationFromEuler(0, 0, 0);
        options.reset?.(node);
      },
      initialSize: options.initialSize ?? 0,
      maxSize: options.maxSize ?? 128,
    });
  }

  public get activeCount(): number {
    return this.pool.activeCount;
  }

  public get totalCreated(): number {
    return this.pool.totalCreated;
  }

  public acquire(parent: Node): Node {
    const node = this.pool.acquire();
    node.layer = parent.layer;
    node.active = true;
    parent.addChild(node);
    return node;
  }

  public release(node: Node): void {
    this.pool.release(node);
  }

  public releaseAll(): void {
    this.pool.releaseAll();
  }
}
