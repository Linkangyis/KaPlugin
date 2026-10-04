/** Browser adaptation: explicitly imported Buffer; original serializer unchanged. */
import { Buffer } from 'buffer/index.js';
/** Little-endian primitives used by the native CMX serializer. */
export const bytes = (value: string): Buffer => Buffer.from(value, 'hex');
export const cat = (...parts: Uint8Array[]): Buffer => Buffer.concat(parts);
function checked(n: number, low: number, high: number, message: string): number {
  n = Math.trunc(n);
  if (!Number.isFinite(n) || n < low || n > high) { const error = new RangeError(message); error.name = 'error'; throw error; }
  return n;
}
const ushort = (n: number): number => checked(n, 0, 65535, 'ushort format requires 0 <= number <= 0xffff');
const short = (n: number): number => checked(n, -32768, 32767, 'short format requires (-32768) <= number <= 32767');
const int32 = (n: number): number => checked(n, -2147483648, 2147483647, 'argument out of range');
/** Buffer.from silently wraps bytes; Python struct.pack deliberately rejects them. */
export function octets(values: readonly number[]): Buffer { return Buffer.from(values.map(n => checked(n, 0, 255, 'ubyte format requires 0 <= number <= 255'))); }
export function u16(n: number): Buffer { const b = Buffer.allocUnsafe(2); b.writeUInt16LE(ushort(n), 0); return b; }
export function u32(n: number): Buffer { const b = Buffer.allocUnsafe(4); b.writeUInt32LE(checked(n, 0, 4294967295, 'argument out of range'), 0); return b; }
export function i16(n: number): Buffer { const b = Buffer.allocUnsafe(2); b.writeInt16LE(short(n), 0); return b; }
export function i32(n: number): Buffer { const b = Buffer.allocUnsafe(4); b.writeInt32LE(int32(n), 0); return b; }
export function f64(n: number): Buffer { const b = Buffer.allocUnsafe(8); b.writeDoubleLE(n, 0); return b; }
export function words(values: readonly number[]): Buffer { const b = Buffer.allocUnsafe(values.length * 2); values.forEach((v, i) => b.writeUInt16LE(ushort(v), i * 2)); return b; }
export function coords(values: readonly number[], bits: 16 | 32): Buffer { const b = Buffer.allocUnsafe(values.length * (bits / 8)); values.forEach((v, i) => bits === 16 ? b.writeInt16LE(short(v), i * 2) : b.writeInt32LE(int32(v), i * 4)); return b; }
export function even(b: Buffer): Buffer { return b.length & 1 ? cat(b, Buffer.alloc(1)) : b; }
/** RIFF lengths exclude an odd trailing alignment byte. */
export function chunk(id: string, payload: Buffer): Buffer { return cat(Buffer.from(id, 'ascii'), u32(payload.length), even(payload)); }
export function list(name: string, payload: Buffer): Buffer { return chunk('LIST', cat(Buffer.from(name, 'ascii'), payload)); }
/** Python 2 round: halfway values round away from zero, without adding .5. */
export function py2round(value: number): number {
  if (!Number.isFinite(value)) { const error = new Error(Number.isNaN(value) ? 'cannot convert float NaN to integer' : 'cannot convert float infinity to integer'); error.name = Number.isNaN(value) ? 'ValueError' : 'OverflowError'; throw error; }
  if (value >= 0) { const n = Math.floor(value); return value - n >= .5 ? n + 1 : n; }
  const n = Math.ceil(value); return n - value >= .5 ? n - 1 : n;
}
