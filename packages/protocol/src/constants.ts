/** Big-Endian 2-byte frame marker "JD" (0x4A44). */
export const PACKET_MAGIC = 0x4a44;

export const PROTOCOL_VERSION = 1;

/** Fixed header layout: magic(u16) + version(u8) + msgType(u8) + seq(u32) + payloadLen(u32). */
export const HEADER_BYTE_LENGTH = 12;
export const HEADER_MSG_TYPE_OFFSET = 3;
export const HEADER_SEQ_OFFSET = 4;

export const MAX_PAYLOAD_BYTES = 4096;

export const CHARACTER_COUNT = 6;

export type CharacterId = 0 | 1 | 2 | 3 | 4 | 5;

export interface CharacterMetadata {
  readonly id: CharacterId;
  readonly slug: string;
  readonly displayName: string;
  readonly primaryHex: string;
}

export const CHARACTER_ROSTER: readonly CharacterMetadata[] = [
  { id: 0, slug: 'jet-bunny', displayName: 'Jet Bunny', primaryHex: '#14B8A6' },
  { id: 1, slug: 'rocket-bear', displayName: 'Rocket Bear', primaryHex: '#EF4444' },
  { id: 2, slug: 'sparky-cat', displayName: 'Sparky Cat', primaryHex: '#A855F7' },
  { id: 3, slug: 'turbo-fox', displayName: 'Turbo Fox', primaryHex: '#F59E0B' },
  { id: 4, slug: 'astro-frog', displayName: 'Astro Frog', primaryHex: '#3B82F6' },
  { id: 5, slug: 'dash-panda', displayName: 'Dash Panda', primaryHex: '#EC4899' },
] as const;

export const MsgType = {
  JOIN_ROOM: 0x01,
  PLAYER_INPUT: 0x02,
  PING: 0x03,
  REMATCH_REQUEST: 0x04,
  START_MATCH: 0x05,

  WELCOME: 0x81,
  ROOM_STATE: 0x82,
  MATCH_SNAPSHOT: 0x83,
  MATCH_EVENT: 0x84,
  MATCH_RESULT: 0x85,
  PONG: 0x86,
  ERROR: 0x87,
} as const;

export type MsgTypeValue = (typeof MsgType)[keyof typeof MsgType];

export const MatchPhase = {
  WAITING: 0,
  COUNTDOWN: 1,
  RACING: 2,
  FINISHED: 3,
} as const;

export type MatchPhaseValue = (typeof MatchPhase)[keyof typeof MatchPhase];

export const MatchEventType = {
  STOMP: 1,
  STAR_COLLECTED: 2,
  BOOST_PAD: 3,
  HAZARD_HIT: 4,
  RACER_FINISHED: 5,
} as const;

export type MatchEventTypeValue = (typeof MatchEventType)[keyof typeof MatchEventType];

export const RacerFlag = {
  JETTING: 1 << 0,
  BOOSTED: 1 << 1,
  STUNNED: 1 << 2,
  FINISHED: 1 << 3,
} as const;

export const ServerErrorCode = {
  INVALID_PACKET: 1,
  ROOM_FULL: 2,
  INVALID_RECONNECT: 3,
  NOT_IN_ROOM: 4,
  ROOM_NOT_FOUND: 5,
  NOT_HOST: 6,
} as const;

export type ServerErrorCodeValue = (typeof ServerErrorCode)[keyof typeof ServerErrorCode];

export type ProtocolErrorCode =
  | 'TRUNCATED_HEADER'
  | 'INVALID_MAGIC'
  | 'UNSUPPORTED_VERSION'
  | 'PAYLOAD_TOO_LARGE'
  | 'TRUNCATED_PAYLOAD'
  | 'UNKNOWN_MSG_TYPE'
  | 'MALFORMED_PAYLOAD';

export const RACER_SNAPSHOT_BYTES = 16;
export const MAX_UTF8_STRING_BYTES = 255;
export const MAX_ROOM_RACERS = 16;
