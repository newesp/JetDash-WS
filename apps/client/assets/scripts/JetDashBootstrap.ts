import { Component, Node, ResolutionPolicy, UITransform, _decorator, view } from 'cc';
import { DESIGN_HEIGHT, DESIGN_WIDTH, isTouchDevice, tryLockLandscapeOrientation } from './config';
import { JetDashGameController } from './JetDashGameController';

const { ccclass } = _decorator;

/**
 * Single scene entry component attached to the Canvas node in Main.scene.
 * Programmatically builds layered rendering/UI containers and drives JetDashGameController.
 */
@ccclass('JetDashBootstrap')
export class JetDashBootstrap extends Component {
  private controller: JetDashGameController | null = null;

  protected override onLoad(): void {
    view.setDesignResolutionSize(DESIGN_WIDTH, DESIGN_HEIGHT, ResolutionPolicy.FIXED_HEIGHT);
    if (isTouchDevice()) {
      tryLockLandscapeOrientation();
    }

    const background = this.createLayer('BackgroundLayer');
    const course = this.createLayer('CourseLayer');
    const racers = this.createLayer('RacerLayer');
    const particles = this.createLayer('ParticleLayer');
    const touchStage = this.createLayer('TouchStage');
    touchStage.addComponent(UITransform).setContentSize(DESIGN_WIDTH * 3, DESIGN_HEIGHT * 2);

    const hud = this.createLayer('HudLayer');
    const lobby = this.createLayer('LobbyLayer');
    const result = this.createLayer('ResultLayer');

    this.controller = new JetDashGameController({
      background,
      course,
      racers,
      particles,
      hud,
      lobby,
      result,
      touchStage,
    });

    this.syncLayerTree(this.node, this.node.layer);
  }

  protected override update(dt: number): void {
    this.controller?.tick(dt);
  }

  protected override onDestroy(): void {
    this.controller?.dispose();
    this.controller = null;
  }

  private createLayer(name: string): Node {
    const node = new Node(name);
    node.layer = this.node.layer;
    this.node.addChild(node);
    return node;
  }

  private syncLayerTree(root: Node, targetLayer: number): void {
    for (const child of root.children) {
      if (child.layer !== targetLayer) {
        child.layer = targetLayer;
      }
      if (child.children.length > 0) {
        this.syncLayerTree(child, targetLayer);
      }
    }
  }
}
