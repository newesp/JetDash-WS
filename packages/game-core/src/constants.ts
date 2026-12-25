export const FIXED_TICK_RATE = 20;
export const FIXED_DT = 1 / FIXED_TICK_RATE;
export const FIXED_DT_MS = 50;

export const DEFAULT_COURSE_LENGTH_M = 1400;
export const MAX_RACERS_PER_MATCH = 6;

export const BASE_SPEED_X = 28;
export const BOOST_SPEED_MULTIPLIER = 1.42;
export const STUN_SPEED_MULTIPLIER = 0.65;
export const STOMP_VICTIM_SLOW_MULTIPLIER = 0.68;

export const GROUND_Y = 0;
export const CEILING_Y = 12;

export const GRAVITY = 42;
export const JETPACK_ACCEL = 96;
export const TAKEOFF_IMPULSE_VY = 9.5;
export const MAX_VY = 17;
export const MIN_VY = -16;

export const ENERGY_DRAIN_PER_SEC = 0.34;
export const ENERGY_REGEN_GROUND_PER_SEC = 0.85;
export const ENERGY_REGEN_AIR_PER_SEC = 0.35;

export const STUN_DURATION_SEC = 0.45;
export const INVULNERABLE_DURATION_SEC = 0.9;
export const START_INVULNERABLE_DURATION_SEC = 3;
export const BOOST_DURATION_SEC = 1.3;
export const KNOCKBACK_DURATION_SEC = 0.16;
export const KNOCKBACK_REPEAT_DURATION_SEC = 0.12;
export const KNOCKBACK_SPEED_X = -5;
export const KNOCKBACK_BOUNCE_VY = 4.5;
export const AERIAL_KNOCKBACK_VY = -4.5;
export const HAZARD_TOP_SNAP_TOLERANCE = 0.4;

export const COIN_ENERGY_GAIN = 0.07;
export const COINS_PER_BOOST = 10;
export const COIN_BOOST_DURATION_SEC = 1.1;
export const HAZARD_COIN_DROP = 3;

export const STOMP_BOUNCE_VY = 14.5;
export const STOMP_SLOW_DURATION_SEC = 0.6;
export const STOMP_INVULN_DURATION_SEC = 0.6;
export const STOMP_MIN_FALL_VY = -1.5;

export const RACER_HALF_W = 0.85;
export const RACER_HEIGHT = 1.75;
export const HAZARD_HITBOX_MARGIN = 0.25;
export const STAR_DEFAULT_RADIUS = 1.1;

export const SAFE_START_ZONE_M = 65;
export const SAFE_FINISH_ZONE_M = 70;

export const RANK_BONUSES = [1000, 750, 550, 400, 280, 200] as const;
export const STAR_SCORE_VALUE = 50;
export const STOMP_SCORE_VALUE = 100;
export const NO_HIT_BONUS = 150;

export const BOT_DISPLAY_NAMES = [
  'Jet Bunny Bot',
  'Rocket Bear Bot',
  'Sparky Cat Bot',
  'Turbo Fox Bot',
  'Astro Frog Bot',
  'Dash Panda Bot',
] as const;
