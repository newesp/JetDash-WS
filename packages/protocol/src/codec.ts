import {
  BinaryReader,
  BinaryWriter,
  dequantizeUnit,
  dequantizeVel,
  dequantizeX,
  dequantizeY,
  quantizeUnit,
  quantizeVel,
  quantizeX,
  quantizeY,
} from './binary.js';
import {
  DEFAULT_SPEED_PRESET,
  HEADER_BYTE_LENGTH,
  HEADER_SEQ_OFFSET,
  MAX_PAYLOAD_BYTES,
  MAX_ROOM_RACERS,
  MsgType,
  PACKET_MAGIC,
  PROTOCOL_VERSION,
} from './constants.js';
import type {
  DecodeResult,
  MatchResultEntry,
  ProtocolMessage,
  RacerProfile,
  RacerSnapshot,
} from './types.js';
import {
  isCharacterId,
  isMatchEventType,
  isMatchPhase,
  isServerErrorCode,
  isSpeedPreset,
} from './types.js';

const sharedWriter = new BinaryWriter(256);

export function writePacketSeq(frame: Uint8Array, seq: number): void {
  const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
  view.setUint32(HEADER_SEQ_OFFSET, seq >>> 0, false);
}

export function encodePacket(message: ProtocolMessage, seq: number): Uint8Array {
  sharedWriter.reset();
  const writer = sharedWriter;
  // Reserve 12-byte header; fill msgType & payloadLen after writing body.
  writer.writeUint16(PACKET_MAGIC);
  writer.writeUint8(PROTOCOL_VERSION);
  const msgTypeOffset = writer.offset;
  writer.writeUint8(0);
  writer.writeUint32(seq);
  const payloadLenOffset = writer.offset;
  writer.writeUint32(0);

  let msgType: number;

  switch (message.kind) {
    case 'joinRoom':
      msgType = MsgType.JOIN_ROOM;
      writer.writeString(message.nickname);
      writer.writeUint8(message.characterId);
      writer.writeString(message.reconnectToken);
      writer.writeString(message.roomCode ?? '');
      writer.writeUint8(message.speedPreset ?? DEFAULT_SPEED_PRESET);
      break;
    case 'playerInput':
      msgType = MsgType.PLAYER_INPUT;
      writer.writeUint32(message.inputSeq);
      writer.writeUint8(message.jetpackHeld ? 1 : 0);
      break;
    case 'ping':
      msgType = MsgType.PING;
      writer.writeFloat64(message.clientTimeMs);
      break;
    case 'rematchRequest':
      msgType = MsgType.REMATCH_REQUEST;
      break;
    case 'startMatch':
      msgType = MsgType.START_MATCH;
      break;
    case 'welcome':
      msgType = MsgType.WELCOME;
      writer.writeString(message.roomId);
      writer.writeUint8(message.racerId);
      writer.writeString(message.reconnectToken);
      writer.writeUint8(message.reconnected ? 1 : 0);
      writer.writeUint32(message.courseSeed);
      writer.writeUint32(message.courseLengthM);
      writer.writeFloat64(message.serverTimeMs);
      writer.writeUint8(message.speedPreset ?? DEFAULT_SPEED_PRESET);
      break;
    case 'roomState':
      msgType = MsgType.ROOM_STATE;
      writer.writeUint8(message.phase);
      writer.writeUint32(message.countdownMs);
      writer.writeUint32(message.courseSeed);
      writer.writeUint32(message.courseLengthM);
      writer.writeUint8(message.racers.length);
      for (const racer of message.racers) {
        writer.writeUint8(racer.racerId);
        writer.writeUint8(racer.characterId);
        writer.writeUint8(racer.isBot ? 1 : 0);
        writer.writeString(racer.nickname);
      }
      writer.writeString(message.roomCode);
      writer.writeUint8(message.hostRacerId);
      writer.writeUint8(message.speedPreset ?? DEFAULT_SPEED_PRESET);
      break;
    case 'matchSnapshot':
      msgType = MsgType.MATCH_SNAPSHOT;
      writer.writeUint32(message.serverTick);
      writer.writeUint32(message.elapsedMs);
      writer.writeUint8(message.racers.length);
      for (const racer of message.racers) {
        // 16 bytes per racer
        writer.writeUint8(racer.racerId);
        writer.writeUint32(racer.lastProcessedInputSeq);
        writer.writeUint16(quantizeX(racer.x));
        writer.writeUint16(quantizeY(racer.y));
        writer.writeInt16(quantizeVel(racer.vx));
        writer.writeInt16(quantizeVel(racer.vy));
        writer.writeUint8(quantizeUnit(racer.energy));
        writer.writeUint8(Math.min(255, Math.max(0, Math.round(racer.stars))));
        writer.writeUint8(racer.flags);
      }
      break;
    case 'matchEvent':
      msgType = MsgType.MATCH_EVENT;
      writer.writeUint8(message.eventType);
      writer.writeUint8(message.actorRacerId);
      writer.writeUint32(message.targetId);
      writer.writeUint32(message.value);
      break;
    case 'matchResult':
      msgType = MsgType.MATCH_RESULT;
      writer.writeUint32(message.elapsedMs);
      writer.writeUint8(message.entries.length);
      for (const entry of message.entries) {
        writer.writeUint8(entry.racerId);
        writer.writeUint8(entry.characterId);
        writer.writeUint8(entry.isBot ? 1 : 0);
        writer.writeString(entry.nickname);
        writer.writeUint8(entry.rank);
        writer.writeUint32(entry.finishTimeMs);
        writer.writeUint16(Math.min(0xffff, Math.max(0, Math.round(entry.stars))));
        writer.writeUint32(Math.max(0, Math.round(entry.score)));
        writer.writeUint8(Math.min(255, Math.max(0, Math.round(entry.stomps ?? 0))));
        writer.writeUint8(Math.min(255, Math.max(0, Math.round(entry.hazardHits ?? 0))));
      }
      break;
    case 'pong':
      msgType = MsgType.PONG;
      writer.writeFloat64(message.clientTimeMs);
      writer.writeFloat64(message.serverTimeMs);
      break;
    case 'error':
      msgType = MsgType.ERROR;
      writer.writeUint8(message.code);
      writer.writeString(message.message);
      break;
    default: {
      const _exhaustive: never = message;
      throw new Error(`Unhandled protocol message: ${JSON.stringify(_exhaustive)}`);
    }
  }

  const payloadLen = writer.offset - HEADER_BYTE_LENGTH;
  if (payloadLen > MAX_PAYLOAD_BYTES) {
    throw new RangeError(
      `Encoded payload exceeds ${String(MAX_PAYLOAD_BYTES)} bytes (${String(payloadLen)})`,
    );
  }

  writer.writeUint8At(msgTypeOffset, msgType);
  writer.writeUint32At(payloadLenOffset, payloadLen);
  return writer.toUint8Array();
}

function decodeBody(
  msgType: number,
  reader: BinaryReader,
): ProtocolMessage | 'UNKNOWN' | undefined {
  switch (msgType) {
    case MsgType.JOIN_ROOM: {
      const nickname = reader.readString();
      const characterId = reader.readUint8();
      const reconnectToken = reader.readString();
      if (nickname === undefined || characterId === undefined || reconnectToken === undefined) {
        return undefined;
      }
      if (!isCharacterId(characterId)) {
        return undefined;
      }
      const roomCode = reader.remaining > 0 ? reader.readString() : '';
      if (roomCode === undefined) {
        return undefined;
      }
      const speedPresetRaw = reader.remaining > 0 ? reader.readUint8() : DEFAULT_SPEED_PRESET;
      if (speedPresetRaw === undefined || !isSpeedPreset(speedPresetRaw)) {
        return undefined;
      }
      return {
        kind: 'joinRoom',
        nickname,
        characterId,
        reconnectToken,
        roomCode,
        speedPreset: speedPresetRaw,
      };
    }
    case MsgType.PLAYER_INPUT: {
      const inputSeq = reader.readUint32();
      const heldByte = reader.readUint8();
      if (inputSeq === undefined || heldByte === undefined || (heldByte !== 0 && heldByte !== 1)) {
        return undefined;
      }
      return { kind: 'playerInput', inputSeq, jetpackHeld: heldByte === 1 };
    }
    case MsgType.PING: {
      const clientTimeMs = reader.readFloat64();
      if (clientTimeMs === undefined || !Number.isFinite(clientTimeMs)) {
        return undefined;
      }
      return { kind: 'ping', clientTimeMs };
    }
    case MsgType.REMATCH_REQUEST:
      return { kind: 'rematchRequest' };
    case MsgType.START_MATCH:
      return { kind: 'startMatch' };
    case MsgType.WELCOME: {
      const roomId = reader.readString();
      const racerId = reader.readUint8();
      const reconnectToken = reader.readString();
      const reconnectedByte = reader.readUint8();
      const courseSeed = reader.readUint32();
      const courseLengthM = reader.readUint32();
      const serverTimeMs = reader.readFloat64();
      const speedPresetRaw = reader.remaining > 0 ? reader.readUint8() : DEFAULT_SPEED_PRESET;
      if (
        roomId === undefined ||
        racerId === undefined ||
        reconnectToken === undefined ||
        reconnectedByte === undefined ||
        (reconnectedByte !== 0 && reconnectedByte !== 1) ||
        courseSeed === undefined ||
        courseLengthM === undefined ||
        serverTimeMs === undefined ||
        !Number.isFinite(serverTimeMs) ||
        speedPresetRaw === undefined ||
        !isSpeedPreset(speedPresetRaw)
      ) {
        return undefined;
      }
      return {
        kind: 'welcome',
        roomId,
        racerId,
        reconnectToken,
        reconnected: reconnectedByte === 1,
        courseSeed,
        courseLengthM,
        serverTimeMs,
        speedPreset: speedPresetRaw,
      };
    }
    case MsgType.ROOM_STATE: {
      const phase = reader.readUint8();
      const countdownMs = reader.readUint32();
      const courseSeed = reader.readUint32();
      const courseLengthM = reader.readUint32();
      const racerCount = reader.readUint8();
      if (
        phase === undefined ||
        !isMatchPhase(phase) ||
        countdownMs === undefined ||
        courseSeed === undefined ||
        courseLengthM === undefined ||
        racerCount === undefined ||
        racerCount > MAX_ROOM_RACERS
      ) {
        return undefined;
      }
      const racers: RacerProfile[] = [];
      for (let i = 0; i < racerCount; i += 1) {
        const racerId = reader.readUint8();
        const characterId = reader.readUint8();
        const isBotByte = reader.readUint8();
        const nickname = reader.readString();
        if (
          racerId === undefined ||
          characterId === undefined ||
          !isCharacterId(characterId) ||
          isBotByte === undefined ||
          (isBotByte !== 0 && isBotByte !== 1) ||
          nickname === undefined
        ) {
          return undefined;
        }
        racers.push({ racerId, characterId, isBot: isBotByte === 1, nickname });
      }
      const roomCode = reader.remaining > 0 ? reader.readString() : '';
      const hostRacerId = reader.remaining > 0 ? reader.readUint8() : 0;
      const speedPresetRaw = reader.remaining > 0 ? reader.readUint8() : DEFAULT_SPEED_PRESET;
      if (
        roomCode === undefined ||
        hostRacerId === undefined ||
        speedPresetRaw === undefined ||
        !isSpeedPreset(speedPresetRaw)
      ) {
        return undefined;
      }
      return {
        kind: 'roomState',
        phase,
        countdownMs,
        courseSeed,
        courseLengthM,
        racers,
        roomCode,
        hostRacerId,
        speedPreset: speedPresetRaw,
      };
    }
    case MsgType.MATCH_SNAPSHOT: {
      const serverTick = reader.readUint32();
      const elapsedMs = reader.readUint32();
      const racerCount = reader.readUint8();
      if (
        serverTick === undefined ||
        elapsedMs === undefined ||
        racerCount === undefined ||
        racerCount > MAX_ROOM_RACERS
      ) {
        return undefined;
      }
      const racers: RacerSnapshot[] = [];
      for (let i = 0; i < racerCount; i += 1) {
        const racerId = reader.readUint8();
        const lastProcessedInputSeq = reader.readUint32();
        const xRaw = reader.readUint16();
        const yRaw = reader.readUint16();
        const vxRaw = reader.readInt16();
        const vyRaw = reader.readInt16();
        const energyRaw = reader.readUint8();
        const stars = reader.readUint8();
        const flags = reader.readUint8();
        if (
          racerId === undefined ||
          lastProcessedInputSeq === undefined ||
          xRaw === undefined ||
          yRaw === undefined ||
          vxRaw === undefined ||
          vyRaw === undefined ||
          energyRaw === undefined ||
          stars === undefined ||
          flags === undefined
        ) {
          return undefined;
        }
        racers.push({
          racerId,
          lastProcessedInputSeq,
          x: dequantizeX(xRaw),
          y: dequantizeY(yRaw),
          vx: dequantizeVel(vxRaw),
          vy: dequantizeVel(vyRaw),
          energy: dequantizeUnit(energyRaw),
          stars,
          flags,
        });
      }
      return { kind: 'matchSnapshot', serverTick, elapsedMs, racers };
    }
    case MsgType.MATCH_EVENT: {
      const eventType = reader.readUint8();
      const actorRacerId = reader.readUint8();
      const targetId = reader.readUint32();
      const value = reader.readUint32();
      if (
        eventType === undefined ||
        !isMatchEventType(eventType) ||
        actorRacerId === undefined ||
        targetId === undefined ||
        value === undefined
      ) {
        return undefined;
      }
      return { kind: 'matchEvent', eventType, actorRacerId, targetId, value };
    }
    case MsgType.MATCH_RESULT: {
      const elapsedMs = reader.readUint32();
      const entryCount = reader.readUint8();
      if (elapsedMs === undefined || entryCount === undefined || entryCount > MAX_ROOM_RACERS) {
        return undefined;
      }
      const entries: MatchResultEntry[] = [];
      for (let i = 0; i < entryCount; i += 1) {
        const racerId = reader.readUint8();
        const characterId = reader.readUint8();
        const isBotByte = reader.readUint8();
        const nickname = reader.readString();
        const rank = reader.readUint8();
        const finishTimeMs = reader.readUint32();
        const stars = reader.readUint16();
        const score = reader.readUint32();
        const stomps = reader.readUint8();
        const hazardHits = reader.readUint8();
        if (
          racerId === undefined ||
          characterId === undefined ||
          !isCharacterId(characterId) ||
          isBotByte === undefined ||
          (isBotByte !== 0 && isBotByte !== 1) ||
          nickname === undefined ||
          rank === undefined ||
          finishTimeMs === undefined ||
          stars === undefined ||
          score === undefined ||
          stomps === undefined ||
          hazardHits === undefined
        ) {
          return undefined;
        }
        entries.push({
          racerId,
          characterId,
          isBot: isBotByte === 1,
          nickname,
          rank,
          finishTimeMs,
          stars,
          score,
          stomps,
          hazardHits,
        });
      }
      return { kind: 'matchResult', elapsedMs, entries };
    }
    case MsgType.PONG: {
      const clientTimeMs = reader.readFloat64();
      const serverTimeMs = reader.readFloat64();
      if (
        clientTimeMs === undefined ||
        serverTimeMs === undefined ||
        !Number.isFinite(clientTimeMs) ||
        !Number.isFinite(serverTimeMs)
      ) {
        return undefined;
      }
      return { kind: 'pong', clientTimeMs, serverTimeMs };
    }
    case MsgType.ERROR: {
      const code = reader.readUint8();
      const message = reader.readString();
      if (code === undefined || !isServerErrorCode(code) || message === undefined) {
        return undefined;
      }
      return { kind: 'error', code, message };
    }
    default:
      return 'UNKNOWN';
  }
}

export function decodePacket(bytes: Uint8Array): DecodeResult {
  if (bytes.byteLength < HEADER_BYTE_LENGTH) {
    return { ok: false, error: 'TRUNCATED_HEADER' };
  }

  const header = new BinaryReader(bytes, 0, HEADER_BYTE_LENGTH);
  const magic = header.readUint16();
  const version = header.readUint8();
  const msgType = header.readUint8();
  const seq = header.readUint32();
  const payloadLen = header.readUint32();

  if (
    magic === undefined ||
    version === undefined ||
    msgType === undefined ||
    seq === undefined ||
    payloadLen === undefined
  ) {
    return { ok: false, error: 'TRUNCATED_HEADER' };
  }

  if (magic !== PACKET_MAGIC) {
    return { ok: false, error: 'INVALID_MAGIC' };
  }
  if (version !== PROTOCOL_VERSION) {
    return { ok: false, error: 'UNSUPPORTED_VERSION' };
  }
  if (payloadLen > MAX_PAYLOAD_BYTES) {
    return { ok: false, error: 'PAYLOAD_TOO_LARGE' };
  }

  const totalBytes = HEADER_BYTE_LENGTH + payloadLen;
  if (bytes.byteLength < totalBytes) {
    return { ok: false, error: 'TRUNCATED_PAYLOAD' };
  }

  const bodyReader = new BinaryReader(bytes, HEADER_BYTE_LENGTH, payloadLen);
  const message = decodeBody(msgType, bodyReader);
  if (message === 'UNKNOWN') {
    return { ok: false, error: 'UNKNOWN_MSG_TYPE' };
  }
  if (message === undefined || bodyReader.remaining !== 0) {
    return { ok: false, error: 'MALFORMED_PAYLOAD' };
  }

  return {
    ok: true,
    frame: { version, seq, message },
    bytesConsumed: totalBytes,
  };
}
