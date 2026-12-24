import { decodePacket } from './codec.js';
import { HEADER_BYTE_LENGTH, MAX_PAYLOAD_BYTES, PACKET_MAGIC } from './constants.js';
import type { DecodeResult } from './types.js';

const MAGIC_HIGH = (PACKET_MAGIC >> 8) & 0xff;
const MAGIC_LOW = PACKET_MAGIC & 0xff;
const EMPTY_BYTES = new Uint8Array(0);

/**
 * Accumulates arbitrary binary chunks (handling fragmentation and sticky packets)
 * and extracts complete decoded frames while recovering from corrupted prefixes.
 */
export class PacketFramer {
  private buffer: Uint8Array = EMPTY_BYTES;
  private readonly maxBufferBytes: number;

  public constructor(maxBufferBytes = (HEADER_BYTE_LENGTH + MAX_PAYLOAD_BYTES) * 4) {
    this.maxBufferBytes = maxBufferBytes;
  }

  public get bufferedBytes(): number {
    return this.buffer.byteLength;
  }

  public reset(): void {
    this.buffer = EMPTY_BYTES;
  }

  public push(chunk: Uint8Array): DecodeResult[] {
    if (chunk.byteLength === 0) {
      return [];
    }

    let working: Uint8Array;
    if (this.buffer.byteLength === 0) {
      // Zero-copy fast path for unfragmented chunks.
      working = chunk;
    } else {
      const merged = new Uint8Array(this.buffer.byteLength + chunk.byteLength);
      merged.set(this.buffer, 0);
      merged.set(chunk, this.buffer.byteLength);
      working = merged;
    }

    const results: DecodeResult[] = [];
    let offset = 0;

    while (working.byteLength - offset >= HEADER_BYTE_LENGTH) {
      const result = decodePacket(offset === 0 ? working : working.subarray(offset));
      if (result.ok) {
        results.push(result);
        offset += result.bytesConsumed;
        continue;
      }

      if (result.error === 'TRUNCATED_PAYLOAD') {
        break;
      }

      results.push(result);

      const nextMagicIndex = this.findNextMagic(working, offset + 1);
      if (nextMagicIndex >= 0) {
        offset = nextMagicIndex;
      } else if (
        result.error === 'INVALID_MAGIC' &&
        working[working.byteLength - 1] === MAGIC_HIGH
      ) {
        // Keep trailing byte in case it is the first byte of PACKET_MAGIC across chunks.
        offset = working.byteLength - 1;
      } else {
        offset = working.byteLength;
      }
    }

    const remaining = working.byteLength - offset;
    if (remaining === 0) {
      this.buffer = EMPTY_BYTES;
    } else if (remaining > this.maxBufferBytes) {
      this.buffer = EMPTY_BYTES;
      results.push({ ok: false, error: 'PAYLOAD_TOO_LARGE' });
    } else {
      // Only copy the unconsumed tail.
      this.buffer = working.slice(offset);
    }

    return results;
  }

  private findNextMagic(bytes: Uint8Array, startIndex: number): number {
    for (let i = startIndex; i < bytes.byteLength - 1; i += 1) {
      if (bytes[i] === MAGIC_HIGH && bytes[i + 1] === MAGIC_LOW) {
        return i;
      }
    }
    return -1;
  }
}
