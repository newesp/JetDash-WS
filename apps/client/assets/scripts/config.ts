import { Color } from 'cc';

export const DESIGN_WIDTH = 1280;
export const DESIGN_HEIGHT = 720;

export const WORLD_PX_PER_METER = 28;
export const TRACK_GROUND_OFFSET_Y = -215;
export const CAMERA_PLAYER_OFFSET_X = -340;

export interface ClientEndpoints {
  readonly wsUrl: string;
  readonly apiBaseUrl: string;
}

interface GlobalJetDashConfig {
  readonly wsUrl?: string;
  readonly apiBaseUrl?: string;
}

export function hexColor(hex: string, alpha = 255): Color {
  const c = new Color(255, 255, 255, alpha);
  c.fromHEX(hex);
  c.a = alpha;
  return c;
}

export const PALETTE = {
  skyTop: '#7DD3FC',
  skyMid: '#E0F2FE',
  skyHorizon: '#FEF3C7',
  cloud: '#FFFFFF',
  hillFar: '#BAE6FD',
  hillNear: '#A7F3D0',
  grassTop: '#34D399',
  trackBody: '#FFFBEB',
  curbCoral: '#FDA4AF',
  hazardGround: '#FB7185',
  hazardStripe: '#FDE047',
  laserGlow: '#F43F5E',
  laserCore: '#FFF1F2',
  laserCap: '#475569',
  boostPad: '#06B6D4',
  boostChevron: '#ECFEFF',
  starGold: '#FBBF24',
  starRim: '#FFFBEB',
  inkDark: '#1E293B',
  inkMuted: '#64748B',
  cardBg: '#FFFFFF',
  accentPink: '#FF6B9D',
  accentOrange: '#FB923C',
  accentSky: '#38BDF8',
  accentMint: '#10B981',
  accentAmber: '#F59E0B',
  accentRed: '#EF4444',
  goldPodium: '#FCD34D',
  silverPodium: '#CBD5E1',
  bronzePodium: '#FDBA74',
} as const;

export const CUTE_NICKNAMES = [
  '麻糬飛俠',
  '奶蓋兔兔',
  '焦糖布丁',
  '抹茶糰子',
  '芋泥波波',
  '橘子汽水',
  '雲朵鬆餅',
  '草莓大福',
] as const;

export function pickRandomNickname(): string {
  const idx = Math.floor(Math.random() * CUTE_NICKNAMES.length);
  const name = CUTE_NICKNAMES[idx] ?? '麻糬飛俠';
  const num = String(Math.floor(Math.random() * 90) + 10);
  return `${name}#${num}`;
}

export function resolveClientConfig(): ClientEndpoints {
  const globalObj = globalThis as {
    readonly __JETDASH_CONFIG__?: GlobalJetDashConfig;
    readonly location?: { readonly search: string; readonly hostname: string };
  };

  const injected = globalObj.__JETDASH_CONFIG__;
  if (injected?.wsUrl !== undefined && injected.apiBaseUrl !== undefined) {
    return { wsUrl: injected.wsUrl, apiBaseUrl: injected.apiBaseUrl };
  }

  const loc = globalObj.location;
  if (loc !== undefined) {
    const params = new URLSearchParams(loc.search);
    const queryWs = params.get('ws');
    const queryApi = params.get('api');
    if (queryWs !== null && queryApi !== null) {
      return { wsUrl: queryWs, apiBaseUrl: queryApi };
    }
    if (loc.hostname === 'localhost' || loc.hostname === '127.0.0.1') {
      return {
        wsUrl: 'ws://localhost:3001/ws',
        apiBaseUrl: 'http://localhost:3001',
      };
    }
  }

  // Replace with your deployed Render service URL after provisioning render.yaml.
  return {
    wsUrl: 'wss://jetdash-ws-server.onrender.com/ws',
    apiBaseUrl: 'https://jetdash-ws-server.onrender.com',
  };
}

export function resolveInitialRoomCode(): string {
  const loc = (globalThis as { readonly location?: { readonly search: string } }).location;
  if (loc === undefined) {
    return '';
  }
  const raw = new URLSearchParams(loc.search).get('room') ?? '';
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 12);
}

export function buildRoomInviteUrl(roomCode: string): string {
  const loc = (
    globalThis as {
      readonly location?: {
        readonly origin: string;
        readonly pathname: string;
        readonly search: string;
      };
    }
  ).location;
  if (loc === undefined) {
    return `?room=${roomCode}`;
  }
  const params = new URLSearchParams(loc.search);
  params.set('room', roomCode);
  return `${loc.origin}${loc.pathname}?${params.toString()}`;
}

export function updateBrowserRoomParam(roomCode: string): void {
  const win = globalThis as {
    readonly location?: {
      readonly pathname: string;
      readonly search: string;
    };
    readonly history?: {
      replaceState(data: unknown, unused: string, url?: string | URL | null): void;
    };
  };
  if (win.location === undefined || win.history === undefined) {
    return;
  }
  try {
    const params = new URLSearchParams(win.location.search);
    if (roomCode.length > 0) {
      params.set('room', roomCode);
    } else {
      params.delete('room');
    }
    const qs = params.toString();
    const nextUrl = qs.length > 0 ? `${win.location.pathname}?${qs}` : win.location.pathname;
    win.history.replaceState(null, '', nextUrl);
  } catch {
    // Ignore history API restrictions in sandboxed iframes.
  }
}

export function isTouchDevice(): boolean {
  const g = globalThis as {
    readonly matchMedia?: (query: string) => { readonly matches: boolean };
    readonly navigator?: { readonly maxTouchPoints?: number };
  };
  if (g.matchMedia?.('(pointer: coarse)').matches === true) {
    return true;
  }
  return (g.navigator?.maxTouchPoints ?? 0) > 0;
}

interface FullscreenDocumentLike {
  readonly fullscreenEnabled?: boolean;
  readonly webkitFullscreenEnabled?: boolean;
  readonly fullscreenElement?: object | null;
  readonly webkitFullscreenElement?: object | null;
  readonly documentElement?: {
    readonly requestFullscreen?: () => Promise<void>;
    readonly webkitRequestFullscreen?: () => Promise<void> | void;
  };
  readonly exitFullscreen?: () => Promise<void>;
  readonly webkitExitFullscreen?: () => Promise<void> | void;
}

function getFullscreenDocument(): FullscreenDocumentLike | undefined {
  return (globalThis as { readonly document?: FullscreenDocumentLike }).document;
}

export function isFullscreenSupported(): boolean {
  const doc = getFullscreenDocument();
  if (doc === undefined) {
    return false;
  }
  const el = doc.documentElement;
  const canEnter = el?.requestFullscreen !== undefined || el?.webkitRequestFullscreen !== undefined;
  const enabled = doc.fullscreenEnabled !== false && doc.webkitFullscreenEnabled !== false;
  return canEnter && enabled;
}

export function isFullscreenActive(): boolean {
  const doc = getFullscreenDocument();
  return (doc?.fullscreenElement ?? doc?.webkitFullscreenElement ?? null) !== null;
}

interface ScreenOrientationLike {
  readonly lock?: (orientation: string) => Promise<void>;
}

export function tryLockLandscapeOrientation(): void {
  const g = globalThis as {
    readonly screen?: { readonly orientation?: ScreenOrientationLike };
  };
  const lockFn = g.screen?.orientation?.lock;
  if (lockFn === undefined) {
    return;
  }
  try {
    void lockFn.call(g.screen?.orientation, 'landscape').catch(() => undefined);
  } catch {
    // Ignore browsers that only allow orientation lock inside fullscreen or installed PWAs.
  }
}

export function toggleFullscreen(): void {
  const doc = getFullscreenDocument();
  if (doc === undefined) {
    return;
  }
  try {
    if (isFullscreenActive()) {
      if (doc.exitFullscreen !== undefined) {
        void doc.exitFullscreen().catch(() => undefined);
      } else {
        void doc.webkitExitFullscreen?.();
      }
      return;
    }
    const el = doc.documentElement;
    if (el?.requestFullscreen !== undefined) {
      void el
        .requestFullscreen()
        .then(() => {
          tryLockLandscapeOrientation();
        })
        .catch(() => undefined);
    } else if (el?.webkitRequestFullscreen !== undefined) {
      void el.webkitRequestFullscreen();
      tryLockLandscapeOrientation();
    }
  } catch {
    // Ignore browser gesture or WebView fullscreen restrictions.
  }
}
