import { describe, expect, it } from 'vitest';
import {
  HEADER_BYTE_LENGTH,
  MAX_PAYLOAD_BYTES,
  MatchEventType,
  MatchPhase,
  MsgType,
  PACKET_MAGIC,
  PROTOCOL_VERSION,
  PacketFramer,
  RACER_SNAPSHOT_BYTES,
  RacerFlag,
  ServerErrorCode,
  SpeedPreset,
  decodePacket,
  encodePacket,
  writePacketSeq,
  type MatchSnapshotMessage,
  type ProtocolMessage,
} from '../src/index.js';

describe('binary protocol codec', () => {
  const cases: readonly { name: string; msg: ProtocolMessage }[] = [
    {
      name: 'joinRoom with UTF-8 Chinese nickname and private roomCode',
      msg: {
        kind: 'joinRoom',
        nickname: '麻糬飛俠 #07',
        characterId: 5,
        reconnectToken: 'tok_abc123',
        roomCode: '7K2P',
        speedPreset: SpeedPreset.SLOW,
      },
    },
    {
      name: 'startMatch',
      msg: { kind: 'startMatch' },
    },
    {
      name: 'playerInput held=true',
      msg: { kind: 'playerInput', inputSeq: 42, jetpackHeld: true },
    },
    {
      name: 'ping',
      msg: { kind: 'ping', clientTimeMs: 1735000000123.5 },
    },
    {
      name: 'rematchRequest',
      msg: { kind: 'rematchRequest' },
    },
    {
      name: 'welcome',
      msg: {
        kind: 'welcome',
        roomId: 'room-1',
        racerId: 2,
        reconnectToken: 'deadbeef01234567',
        reconnected: true,
        courseSeed: 987654321,
        courseLengthM: 3000,
        serverTimeMs: 1735000000999,
        speedPreset: SpeedPreset.NORMAL,
      },
    },
    {
      name: 'roomState with multiple racers and private room host',
      msg: {
        kind: 'roomState',
        phase: MatchPhase.COUNTDOWN,
        countdownMs: 2500,
        courseSeed: 12345,
        courseLengthM: 3000,
        racers: [
          { racerId: 1, characterId: 0, isBot: false, nickname: '小兔飛' },
          { racerId: 2, characterId: 3, isBot: true, nickname: 'Turbo Fox Bot' },
        ],
        roomCode: '7K2P',
        hostRacerId: 1,
        speedPreset: SpeedPreset.SLOW,
      },
    },
    {
      name: 'matchEvent stomp',
      msg: {
        kind: 'matchEvent',
        eventType: MatchEventType.STOMP,
        actorRacerId: 1,
        targetId: 4,
        value: 0,
      },
    },
    {
      name: 'matchEvent coinBoost',
      msg: {
        kind: 'matchEvent',
        eventType: MatchEventType.COIN_BOOST,
        actorRacerId: 1,
        targetId: 10,
        value: 1100,
      },
    },
    {
      name: 'matchResult',
      msg: {
        kind: 'matchResult',
        elapsedMs: 49500,
        entries: [
          {
            racerId: 1,
            characterId: 0,
            isBot: false,
            nickname: '冠軍貓',
            rank: 1,
            finishTimeMs: 49500,
            stars: 17,
            score: 1850,
            stomps: 2,
            hazardHits: 1,
          },
        ],
      },
    },
    {
      name: 'pong',
      msg: { kind: 'pong', clientTimeMs: 1000, serverTimeMs: 1020 },
    },
    {
      name: 'error',
      msg: {
        kind: 'error',
        code: ServerErrorCode.INVALID_PACKET,
        message: 'Bad header',
      },
    },
  ];

  for (const testCase of cases) {
    it(`round-trips ${testCase.name}`, () => {
      const encoded = encodePacket(testCase.msg, 77);
      const decoded = decodePacket(encoded);
      expect(decoded.ok).toBe(true);
      if (!decoded.ok) {
        return;
      }
      expect(decoded.bytesConsumed).toBe(encoded.byteLength);
      expect(decoded.frame.version).toBe(PROTOCOL_VERSION);
      expect(decoded.frame.seq).toBe(77);
      expect(decoded.frame.message).toEqual(testCase.msg);
    });
  }

  it('encodes 6-racer matchSnapshot in exactly 117 bytes with bounded quantization error', () => {
    const snapshot: MatchSnapshotMessage = {
      kind: 'matchSnapshot',
      serverTick: 120,
      elapsedMs: 6000,
      racers: Array.from({ length: 6 }, (_, i) => ({
        racerId: i + 1,
        lastProcessedInputSeq: 100 + i,
        x: 345.6 + i * 12.3,
        y: 3.45 + i * 0.5,
        vx: 60,
        vy: i % 2 === 0 ? 4.25 : -6.5,
        energy: 0.75,
        stars: i * 2,
        flags: i % 2 === 0 ? RacerFlag.JETTING : RacerFlag.BOOSTED,
      })),
    };

    const bytes = encodePacket(snapshot, 120);
    expect(bytes.byteLength).toBe(HEADER_BYTE_LENGTH + 9 + 6 * RACER_SNAPSHOT_BYTES);
    expect(bytes.byteLength).toBe(117);

    const decoded = decodePacket(bytes);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok || decoded.frame.message.kind !== 'matchSnapshot') {
      return;
    }

    expect(decoded.frame.message.serverTick).toBe(120);
    expect(decoded.frame.message.elapsedMs).toBe(6000);
    expect(decoded.frame.message.racers).toHaveLength(6);

    for (let i = 0; i < 6; i += 1) {
      const orig = snapshot.racers[i];
      const out = decoded.frame.message.racers[i];
      expect(orig).toBeDefined();
      expect(out).toBeDefined();
      if (orig === undefined || out === undefined) {
        continue;
      }
      expect(out.racerId).toBe(orig.racerId);
      expect(out.lastProcessedInputSeq).toBe(orig.lastProcessedInputSeq);
      expect(out.x).toBeCloseTo(orig.x, 1);
      expect(out.y).toBeCloseTo(orig.y, 2);
      expect(out.vx).toBeCloseTo(orig.vx, 2);
      expect(out.vy).toBeCloseTo(orig.vy, 2);
      expect(Math.abs(out.energy - orig.energy)).toBeLessThan(0.01);
      expect(out.stars).toBe(orig.stars);
      expect(out.flags).toBe(orig.flags);
    }
  });

  it('decodes accurately from a Uint8Array view with non-zero byteOffset', () => {
    const packet = encodePacket({ kind: 'playerInput', inputSeq: 99, jetpackHeld: true }, 5);
    const backing = new ArrayBuffer(packet.byteLength + 17);
    const padded = new Uint8Array(backing);
    padded.fill(0xaa);
    padded.set(packet, 11);

    const view = new Uint8Array(backing, 11, packet.byteLength);
    const decoded = decodePacket(view);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) {
      return;
    }
    expect(decoded.frame.seq).toBe(5);
    expect(decoded.frame.message).toEqual({
      kind: 'playerInput',
      inputSeq: 99,
      jetpackHeld: true,
    });
  });

  it('rejects malformed headers and payloads without throwing', () => {
    expect(decodePacket(new Uint8Array(4))).toEqual({ ok: false, error: 'TRUNCATED_HEADER' });

    const valid = encodePacket({ kind: 'rematchRequest' }, 1);

    const badMagic = valid.slice();
    badMagic[0] = 0x00;
    expect(decodePacket(badMagic)).toEqual({ ok: false, error: 'INVALID_MAGIC' });

    const badVersion = valid.slice();
    badVersion[2] = 99;
    expect(decodePacket(badVersion)).toEqual({ ok: false, error: 'UNSUPPORTED_VERSION' });

    const oversized = valid.slice();
    new DataView(oversized.buffer).setUint32(8, MAX_PAYLOAD_BYTES + 1, false);
    expect(decodePacket(oversized)).toEqual({ ok: false, error: 'PAYLOAD_TOO_LARGE' });

    const unknownType = valid.slice();
    unknownType[3] = 0xfe;
    expect(decodePacket(unknownType)).toEqual({ ok: false, error: 'UNKNOWN_MSG_TYPE' });

    const truncatedInput = encodePacket(
      { kind: 'playerInput', inputSeq: 1, jetpackHeld: false },
      2,
    );
    expect(decodePacket(truncatedInput.subarray(0, truncatedInput.byteLength - 1))).toEqual({
      ok: false,
      error: 'TRUNCATED_PAYLOAD',
    });

    const badChar = encodePacket(
      { kind: 'joinRoom', nickname: 'test', characterId: 0, reconnectToken: '' },
      3,
    );
    // Offset: header(12) + strLen(1) + 'test'(4) = 17
    badChar[17] = 9;
    expect(decodePacket(badChar)).toEqual({ ok: false, error: 'MALFORMED_PAYLOAD' });
  });

  it('handles fragmented, sticky, and corrupted streams in PacketFramer', () => {
    const framer = new PacketFramer();
    const p1 = encodePacket({ kind: 'ping', clientTimeMs: 111 }, 1);
    const p2 = encodePacket({ kind: 'playerInput', inputSeq: 7, jetpackHeld: true }, 2);
    const p3 = encodePacket({ kind: 'rematchRequest' }, 3);

    // Sticky packets (p1 + p2 in one chunk)
    const sticky = new Uint8Array(p1.byteLength + p2.byteLength);
    sticky.set(p1, 0);
    sticky.set(p2, p1.byteLength);
    const stickyResults = framer.push(sticky);
    expect(stickyResults).toHaveLength(2);
    expect(stickyResults[0]?.ok).toBe(true);
    expect(stickyResults[1]?.ok).toBe(true);
    expect(framer.bufferedBytes).toBe(0);

    // Byte-by-byte fragmentation
    const collected = [];
    for (const byte of p3) {
      collected.push(...framer.push(new Uint8Array([byte])));
    }
    expect(collected).toHaveLength(1);
    expect(collected[0]?.ok).toBe(true);
    if (collected[0]?.ok) {
      expect(collected[0].frame.message).toEqual({ kind: 'rematchRequest' });
    }

    // Corrupted prefix followed by a valid frame recovers cleanly
    const noise = new Uint8Array([0xde, 0xad, 0xbe, 0xef]);
    const noisy = new Uint8Array(noise.byteLength + p1.byteLength);
    noisy.set(noise, 0);
    noisy.set(p1, noise.byteLength);
    const recovered = framer.push(noisy);
    expect(recovered.some((r) => !r.ok && r.error === 'INVALID_MAGIC')).toBe(true);
    expect(recovered.some((r) => r.ok && r.frame.message.kind === 'ping')).toBe(true);

    // Header magic/msgType sanity check
    expect(p1[0]).toBe((PACKET_MAGIC >> 8) & 0xff);
    expect(p1[1]).toBe(PACKET_MAGIC & 0xff);
    expect(p1[3]).toBe(MsgType.PING);
  });

  it('stamps sequence numbers with writePacketSeq without altering payload', () => {
    const originalMsg: ProtocolMessage = { kind: 'playerInput', inputSeq: 55, jetpackHeld: true };
    const encoded = encodePacket(originalMsg, 1);
    const backing = new ArrayBuffer(encoded.byteLength + 10);
    const padded = new Uint8Array(backing);
    padded.set(encoded, 5);
    const view = new Uint8Array(backing, 5, encoded.byteLength);

    writePacketSeq(view, 999_001);
    const decoded = decodePacket(view);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) {
      return;
    }
    expect(decoded.frame.seq).toBe(999_001);
    expect(decoded.frame.message).toEqual(originalMsg);
  });

  it('decodes single, sticky, fragmented, and offset-view chunks via PacketFramer', () => {
    const framer = new PacketFramer();
    const p1 = encodePacket({ kind: 'ping', clientTimeMs: 42 }, 10);
    const p2 = encodePacket({ kind: 'rematchRequest' }, 11);

    // Single full packet with non-zero byteOffset
    const backing = new ArrayBuffer(p1.byteLength + 9);
    const padded = new Uint8Array(backing);
    padded.fill(0x55);
    padded.set(p1, 4);
    const offsetView = new Uint8Array(backing, 4, p1.byteLength);
    const singleRes = framer.push(offsetView);
    expect(singleRes).toHaveLength(1);
    expect(singleRes[0]?.ok).toBe(true);
    if (singleRes[0]?.ok) {
      expect(singleRes[0].frame.seq).toBe(10);
      expect(singleRes[0].frame.message).toEqual({ kind: 'ping', clientTimeMs: 42 });
    }
    expect(framer.bufferedBytes).toBe(0);

    // Partial chunk followed by remainder + sticky next packet
    const split = 6;
    expect(framer.push(p1.subarray(0, split))).toHaveLength(0);
    expect(framer.bufferedBytes).toBe(split);

    const restAndNext = new Uint8Array(p1.byteLength - split + p2.byteLength);
    restAndNext.set(p1.subarray(split), 0);
    restAndNext.set(p2, p1.byteLength - split);
    const combinedRes = framer.push(restAndNext);
    expect(combinedRes).toHaveLength(2);
    expect(combinedRes[0]?.ok).toBe(true);
    expect(combinedRes[1]?.ok).toBe(true);
    if (combinedRes[1]?.ok) {
      expect(combinedRes[1].frame.message).toEqual({ kind: 'rematchRequest' });
    }
    expect(framer.bufferedBytes).toBe(0);
  });
});
