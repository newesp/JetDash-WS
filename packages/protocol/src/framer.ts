import { decodePacket } from './codec.js';
import { HEADER_BYTE_LENGTH, MAX_PAYLOAD_BYTES, PACKET_MAGIC } from './constants.js';
import type { DecodeResult } from './types.js';

const MAGIC_HIGH = (PACKET_MAGIC >> 8) & 0xff;
const MAGIC_LOW = PACKET_MAGIC & 0xff;

/**
 * Accumulates arbitrary binary chunks (handling fragmentation and sticky packets)
 * and extracts complete decoded frames while recovering from corrupted prefixes.
 */
export class PacketFramer {
  private buffer: Uint8Array = new Uint8Array(0);
  private readonly maxBufferBytes: number;

  public constructor(maxBufferBytes = (HEADER_BYTE_LENGTH + MAX_PAYLOAD_BYTES) * 4) {
    this.maxBufferBytes = maxBufferBytes;
  }

  public get bufferedBytes(): number {
    return this.buffer.byteLength;
  }

  public reset(): void {
    this.buffer = new Uint8Array(0);
  }

  public push(chunk: Uint8Array): DecodeResult[] {
    if (chunk.byteLength === 0) {
      return [];
    }

    const merged = new Uint8Array(this.buffer.byteLength + chunk.byteLength);
    merged.set(this.buffer, 0);
    merged.set(chunk, this.buffer.byteLength);
    this.buffer = merged;

    const results: DecodeResult[] = [];

    while (this.buffer.byteLength >= HEADER_BYTE_LENGTH) {
      const result = decodePacket(this.buffer);
      if (result.ok) {
        results.push(result);
        this.buffer = this.buffer.slice(result.bytesConsumed);
        continue;
      }

      if (result.error === 'TRUNCATED_PAYLOAD') {
        break;
      }

      results.push(result);

      if (result.error === 'INVALID_MAGIC') {
        const nextMagicIndex = this.findNextMagic(1);
        if (nextMagicIndex >= 0) {
          this.buffer = this.buffer.slice(nextMagicIndex);
        } else {
          // Keep trailing byte in case it is the first byte of PACKET_MAGIC across chunks.
          this.buffer =
            this.buffer[this.buffer.byteLength - 1] === MAGIC_HIGH
              ? this.buffer.slice(this.buffer.byteLength - 1)
              : new Uint8Array(0);
        }
        continue;
      }

      // Header was corrupted or payload was malformed: try resyncing on next magic sequence.
      const nextMagicIndex = this.findNextMagic(1);
      if (nextMagicIndex >= 0) {
        this.buffer = this.buffer.slice(nextMagicIndex);
      } else {
        this.buffer = new Uint8Array(0);
      }
    }

    if (this.buffer.byteLength > this.maxBufferBytes) {
      this.buffer = new Uint8Array(0);
      results.push({ ok: false, error: 'PAYLOAD_TOO_LARGE' });
    }

    return results;
  }

  private findNextMagic(startIndex: number): number {
    for (let i = startIndex; i < this.buffer.byteLength - 1; i += 1) {
      if (this.buffer[i] === MAGIC_HIGH && this.buffer[i + 1] === MAGIC_LOW) {
        return i;
      }
    }
    return -1;
  }
}
