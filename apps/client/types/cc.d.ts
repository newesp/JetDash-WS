declare module 'cc' {
  export interface DecoratorClass {
    new (...args: never[]): object;
  }

  export const _decorator: {
    ccclass(name?: string): <T extends DecoratorClass>(target: T) => T;
    property(type?: unknown): (target: object, propertyKey: string) => void;
  };

  export class Color {
    public r: number;
    public g: number;
    public b: number;
    public a: number;
    public constructor(r?: number, g?: number, b?: number, a?: number);
    public fromHEX(hexString: string): this;
    public static readonly WHITE: Readonly<Color>;
    public static readonly BLACK: Readonly<Color>;
    public static readonly TRANSPARENT: Readonly<Color>;
  }

  export class Size {
    public width: number;
    public height: number;
    public constructor(width?: number, height?: number);
  }

  export class Rect {
    public x: number;
    public y: number;
    public width: number;
    public height: number;
    public constructor(x?: number, y?: number, width?: number, height?: number);
  }

  export class Vec3 {
    public x: number;
    public y: number;
    public z: number;
    public constructor(x?: number, y?: number, z?: number);
  }

  export class EventKeyboard {
    public keyCode: KeyCode;
  }

  export class EventTouch {
    public getLocationX(): number;
    public getLocationY(): number;
  }

  export enum KeyCode {
    SPACE = 32,
  }

  export enum InputEventType {
    KEY_DOWN = 'key-down',
    KEY_UP = 'key-up',
    TOUCH_START = 'touch-start',
    TOUCH_END = 'touch-end',
    TOUCH_CANCEL = 'touch-cancel',
  }

  export class Input {
    public static readonly EventType: typeof InputEventType;
    public on(type: InputEventType, callback: (event: EventKeyboard) => void, target?: object): void;
    public off(type: InputEventType, callback: (event: EventKeyboard) => void, target?: object): void;
  }

  export const input: Input;

  export class NodeEventType {
    public static readonly TOUCH_START: string;
    public static readonly TOUCH_END: string;
    public static readonly TOUCH_CANCEL: string;
    public static readonly MOUSE_DOWN: string;
    public static readonly MOUSE_UP: string;
  }

  export class Asset {}

  export class ImageAsset extends Asset {
    public constructor(nativeAsset?: HTMLCanvasElement | HTMLImageElement);
  }

  export class Texture2D extends Asset {
    public readonly width: number;
    public readonly height: number;
    public image: ImageAsset | null;
  }

  export class SpriteFrame extends Asset {
    public readonly originalSize: Readonly<Size>;
    public texture: Texture2D | null;
    public packable: boolean;
    public reset(info?: {
      readonly texture?: Texture2D;
      readonly originalSize?: Size;
      readonly rect?: Rect;
    }): void;
    public static createWithImage(imageAsset: ImageAsset): SpriteFrame;
  }

  export class Component {
    public readonly node: Node;
    public addComponent<T extends Component>(ctor: new () => T): T;
    public getComponent<T extends Component>(ctor: new () => T): T | null;
    protected onLoad?(): void;
    protected start?(): void;
    protected update?(dt: number): void;
    protected onDestroy?(): void;
  }

  export class Node {
    public name: string;
    public active: boolean;
    public layer: number;
    public parent: Node | null;
    public readonly children: readonly Node[];
    public static readonly EventType: typeof NodeEventType;
    public constructor(name?: string);
    public addChild(child: Node): void;
    public removeFromParent(): void;
    public destroy(): boolean;
    public setPosition(x: number, y: number, z?: number): void;
    public getPosition(out?: Vec3): Vec3;
    public setScale(x: number, y: number, z?: number): void;
    public setRotationFromEuler(x: number, y: number, z: number): void;
    public setSiblingIndex(index: number): void;
    public addComponent<T extends Component>(ctor: new () => T): T;
    public getComponent<T extends Component>(ctor: new () => T): T | null;
    public on(type: string, callback: (...args: never[]) => void, target?: object): void;
    public off(type: string, callback: (...args: never[]) => void, target?: object): void;
  }

  export class UITransform extends Component {
    public contentSize: Size;
    public anchorX: number;
    public anchorY: number;
    public setContentSize(width: number, height: number): void;
    public setAnchorPoint(x: number, y: number): void;
  }

  export class UIOpacity extends Component {
    public opacity: number;
  }

  export class Graphics extends Component {
    public lineWidth: number;
    public fillColor: Color;
    public strokeColor: Color;
    public clear(): void;
    public rect(x: number, y: number, w: number, h: number): void;
    public roundRect(x: number, y: number, w: number, h: number, r: number): void;
    public circle(cx: number, cy: number, r: number): void;
    public ellipse(cx: number, cy: number, rx: number, ry: number): void;
    public moveTo(x: number, y: number): void;
    public lineTo(x: number, y: number): void;
    public close(): void;
    public fill(): void;
    public stroke(): void;
  }

  export enum SpriteSizeMode {
    CUSTOM = 0,
    TRIMMED = 1,
    RAW = 2,
  }

  export class Sprite extends Component {
    public static readonly SizeMode: typeof SpriteSizeMode;
    public spriteFrame: SpriteFrame | null;
    public sizeMode: SpriteSizeMode;
    public color: Color;
  }

  export enum HorizontalTextAlignment {
    LEFT = 0,
    CENTER = 1,
    RIGHT = 2,
  }

  export enum VerticalTextAlignment {
    TOP = 0,
    CENTER = 1,
    BOTTOM = 2,
  }

  export class Label extends Component {
    public static readonly HorizontalAlign: typeof HorizontalTextAlignment;
    public static readonly VerticalAlign: typeof VerticalTextAlignment;
    public string: string;
    public fontSize: number;
    public lineHeight: number;
    public color: Color;
    public isBold: boolean;
    public horizontalAlign: HorizontalTextAlignment;
    public verticalAlign: VerticalTextAlignment;
  }

  export class Button extends Component {
    public static readonly Transition: {
      readonly NONE: 0;
      readonly COLOR: 1;
      readonly SPRITE: 2;
      readonly SCALE: 3;
    };
    public static readonly EventType: {
      readonly CLICK: 'click';
    };
    public transition: number;
    public zoomScale: number;
    public interactable: boolean;
  }

  export class BlockInputEvents extends Component {}

  export class Widget extends Component {
    public isAlignTop: boolean;
    public isAlignBottom: boolean;
    public isAlignLeft: boolean;
    public isAlignRight: boolean;
    public top: number;
    public bottom: number;
    public left: number;
    public right: number;
    public updateAlignment(): void;
  }

  export class Canvas extends Component {
    public cameraComponent: Camera | null;
  }

  export class Camera extends Component {}

  export const resources: {
    load<T extends Asset>(
      path: string,
      type: new () => T,
      onComplete: (err: Error | null, asset: T | null) => void,
    ): void;
  };

  export const director: {
    getScene(): Node | null;
  };

  export enum ResolutionPolicy {
    SHOW_ALL = 2,
    FIXED_HEIGHT = 3,
    FIXED_WIDTH = 4,
  }

  export const view: {
    setDesignResolutionSize(width: number, height: number, policy: ResolutionPolicy): void;
    getVisibleSize(): Size;
  };

  export const sys: {
    localStorage: {
      getItem(key: string): string | null;
      setItem(key: string, value: string): void;
      removeItem(key: string): void;
    };
  };
}
