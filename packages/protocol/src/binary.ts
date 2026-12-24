import { MAX_UTF8_STRING_BYTES } from './constants.js';

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: true });

export class BinaryWriter {
  private buffer: ArrayBuffer;
  private view: DataView;
  private bytes: Uint8Array;
  private cursor = 0;

  public constructor(initialCapacity = 128) {
    this.buffer = new ArrayBuffer(initialCapacity);
    this.view = new DataView(this.buffer);
    this.bytes = new Uint8Array(this.buffer);
  }

  public get offset(): number {
    return this.cursor;
  }

  public reset(): void {
    this.cursor = 0;
  }

  private ensureCapacity(extraBytes: number): void {
    const required = this.cursor + extraBytes;
    if (required <= this.buffer.byteLength) {
      return;
    }
    let nextSize = this.buffer.byteLength * 2;
    while (nextSize < required) {
      nextSize *= 2;
    }
    const nextBuffer = new ArrayBuffer(nextSize);
    const nextBytes = new Uint8Array(nextBuffer);
    nextBytes.set(this.bytes.subarray(0, this.cursor));
    this.buffer = nextBuffer;
    this.view = new DataView(nextBuffer);
    this.bytes = nextBytes;
  }

  public writeUint8(value: number): void {
    this.ensureCapacity(1);
    this.view.setUint8(this.cursor, value & 0xff);
    this.cursor += 1;
  }

  public writeUint16(value: number): void {
    this.ensureCapacity(2);
    this.view.setUint16(this.cursor, value & 0xffff, false);
    this.cursor += 2;
  }

  public writeInt16(value: number): void {
    this.ensureCapacity(2);
    this.view.setInt16(this.cursor, value, false);
    this.cursor += 2;
  }

  public writeUint32(value: number): void {
    this.ensureCapacity(4);
    this.view.setUint32(this.cursor, value >>> 0, false);
    this.cursor += 4;
  }

  public writeFloat64(value: number): void {
    this.ensureCapacity(8);
    this.view.setFloat64(this.cursor, value, false);
    this.cursor += 8;
  }

  public writeString(value: string): void {
    const encoded = textEncoder.encode(value);
    if (encoded.byteLength > MAX_UTF8_STRING_BYTES) {
      throw new RangeError(
        `UTF-8 string exceeds ${String(MAX_UTF8_STRING_BYTES)} bytes (${String(encoded.byteLength)})`,
      );
    }
    this.writeUint8(encoded.byteLength);
    this.ensureCapacity(encoded.byteLength);
    this.bytes.set(encoded, this.cursor);
    this.cursor += encoded.byteLength;
  }

  public writeUint32At(offset: number, value: number): void {
    this.view.setUint32(offset, value >>> 0, false);
  }

  public writeUint8At(offset: number, value: number): void {
    this.view.setUint8(offset, value & 0xff);
  }

  public toUint8Array(): Uint8Array {
    return this.bytes.slice(0, this.cursor);
  }
}

export class BinaryReader {
  private readonly view: DataView;
  private readonly bytes: Uint8Array;
  private cursor: number;
  private readonly limit: number;

  public constructor(bytes: Uint8Array, startOffset = 0, length = bytes.byteLength - startOffset) {
    // Always bind DataView to byteOffset and byteLength (critical for Node Buffer views).
    this.view = new DataView(bytes.buffer, bytes.byteOffset + startOffset, length);
    this.bytes = bytes.subarray(startOffset, startOffset + length);
    this.cursor = 0;
    this.limit = length;
  }

  public get offset(): number {
    return this.cursor;
  }

  public get remaining(): number {
    return this.limit - this.cursor;
  }

  public readUint8(): number | undefined {
    if (this.remaining < 1) {
      return undefined;
    }
    const value = this.view.getUint8(this.cursor);
    this.cursor += 1;
    return value;
  }

  public readUint16(): number | undefined {
    if (this.remaining < 2) {
      return undefined;
    }
    const value = this.view.getUint16(this.cursor, false);
    this.cursor += 2;
    return value;
  }

  public readInt16(): number | undefined {
    if (this.remaining < 2) {
      return undefined;
    }
    const value = this.view.getInt16(this.cursor, false);
    this.cursor += 2;
    return value;
  }

  public readUint32(): number | undefined {
    if (this.remaining < 4) {
      return undefined;
    }
    const value = this.view.getUint32(this.cursor, false);
    this.cursor += 4;
    return value;
  }

  public readFloat64(): number | undefined {
    if (this.remaining < 8) {
      return undefined;
    }
    const value = this.view.getFloat64(this.cursor, false);
    this.cursor += 8;
    return value;
  }

  public readString(): string | undefined {
    const byteLen = this.readUint8();
    if (byteLen === undefined || this.remaining < byteLen) {
      return undefined;
    }
    const slice = this.bytes.subarray(this.cursor, this.cursor + byteLen);
    this.cursor += byteLen;
    try {
      return textDecoder.decode(slice);
    } catch {
      return undefined;
    }
  }
}

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

/** Quantizes horizontal position in meters to Uint16 (0.1 m resolution, max 6553.5 m). */
export function quantizeX(meters: number): number {
  return clamp(Math.round(meters * 10), 0, 0xffff);
}

export function dequantizeX(raw: number): number {
  return raw / 10;
}

/** Quantizes vertical position in meters to Uint16 (0.01 m resolution, max 655.35 m). */
export function quantizeY(meters: number): number {
  return clamp(Math.round(meters * 100), 0, 0xffff);
}

export function dequantizeY(raw: number): number {
  return raw / 100;
}

/** Quantizes velocity in m/s to Int16 (0.01 m/s resolution, range ±327.67 m/s). */
export function quantizeVel(mps: number): number {
  return clamp(Math.round(mps * 100), -0x8000, 0x7fff);
}

export function dequantizeVel(raw: number): number {
  return raw / 100;
}

/** Quantizes normalized [0, 1] resource values (such as Jetpack Energy) to Uint8. */
export function quantizeUnit(value: number): number {
  return clamp(Math.round(value * 255), 0, 0xff);
}

export function dequantizeUnit(raw: number): number {
  return raw / 255;
}
