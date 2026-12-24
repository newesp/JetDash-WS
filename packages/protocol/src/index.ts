export {
  CHARACTER_COUNT,
  CHARACTER_ROSTER,
  HEADER_BYTE_LENGTH,
  HEADER_MSG_TYPE_OFFSET,
  HEADER_SEQ_OFFSET,
  MAX_PAYLOAD_BYTES,
  MAX_ROOM_RACERS,
  MAX_UTF8_STRING_BYTES,
  MatchEventType,
  MatchPhase,
  MsgType,
  PACKET_MAGIC,
  PROTOCOL_VERSION,
  RACER_SNAPSHOT_BYTES,
  RacerFlag,
  ServerErrorCode,
} from './constants.js';
export type {
  CharacterId,
  CharacterMetadata,
  MatchEventTypeValue,
  MatchPhaseValue,
  MsgTypeValue,
  ProtocolErrorCode,
  ServerErrorCodeValue,
} from './constants.js';

export {
  dequantizeUnit,
  dequantizeVel,
  dequantizeX,
  dequantizeY,
  quantizeUnit,
  quantizeVel,
  quantizeX,
  quantizeY,
} from './binary.js';

export { decodePacket, encodePacket, writePacketSeq } from './codec.js';
export { PacketFramer } from './framer.js';

export { isCharacterId, isMatchEventType, isMatchPhase, isServerErrorCode } from './types.js';
export type {
  DecodeResult,
  ErrorMessage,
  JoinRoomMessage,
  MatchEventMessage,
  MatchResultEntry,
  MatchResultMessage,
  MatchSnapshotMessage,
  PacketFrame,
  PingMessage,
  PlayerInputMessage,
  PongMessage,
  ProtocolMessage,
  RacerProfile,
  RacerSnapshot,
  RematchRequestMessage,
  RoomStateMessage,
  WelcomeMessage,
} from './types.js';
