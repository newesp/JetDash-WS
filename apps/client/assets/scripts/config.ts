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
