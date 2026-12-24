export const FIXED_TICK_RATE = 20;
export const FIXED_DT = 1 / FIXED_TICK_RATE;
export const FIXED_DT_MS = 50;

export const DEFAULT_COURSE_LENGTH_M = 3000;
export const MAX_RACERS_PER_MATCH = 6;

export const BASE_SPEED_X = 60;
export const BOOST_SPEED_MULTIPLIER = 1.4;
export const STUN_SPEED_MULTIPLIER = 0.55;
export const STOMP_VICTIM_SLOW_MULTIPLIER = 0.65;

export const GROUND_Y = 0;
export const CEILING_Y = 12;

export const GRAVITY = 38;
export const JETPACK_ACCEL = 68;
export const MAX_VY = 16;
export const MIN_VY = -18;

export const ENERGY_DRAIN_PER_SEC = 0.45;
export const ENERGY_REGEN_GROUND_PER_SEC = 0.7;
export const ENERGY_REGEN_AIR_PER_SEC = 0.28;

export const STUN_DURATION_SEC = 0.8;
export const INVULNERABLE_DURATION_SEC = 1.4;
export const BOOST_DURATION_SEC = 1.2;

export const STOMP_BOUNCE_VY = 14;
export const STOMP_SLOW_DURATION_SEC = 0.6;
export const STOMP_INVULN_DURATION_SEC = 0.6;
export const STOMP_MIN_FALL_VY = -1.5;

export const RACER_HALF_W = 0.9;
export const RACER_HEIGHT = 1.8;

export const SAFE_START_ZONE_M = 120;
export const SAFE_FINISH_ZONE_M = 120;

export const RANK_BONUSES = [1000, 750, 550, 400, 280, 200] as const;
export const STAR_SCORE_VALUE = 50;

export const BOT_DISPLAY_NAMES = [
  'Jet Bunny Bot',
  'Rocket Bear Bot',
  'Sparky Cat Bot',
  'Turbo Fox Bot',
  'Astro Frog Bot',
  'Dash Panda Bot',
] as const;
