/**
 * A stored-method (uncompressed) ZIP writer. Hand-rolled so Phase 5 adds no
 * runtime dependency: a ZIP holding uncompressed files needs only CRC-32 and
 * three fixed record layouts.
 *
 * Moving to deflate (method 8) via `CompressionStream('deflate-raw')` would
 * change the method field and the compressed-size field and leave everything
 * else here intact.
 */

export interface ZipFile {
  path: string;
  text: string;
  /**
   * Epoch ms written as the entry's DOS timestamp. Passed in rather than read
   * from the clock so a repeated export of unchanged data is byte-identical.
   * Absent means the 1980 DOS epoch.
   */
  modifiedAt?: number;
}

export type ZipBuildResult =
  | { ok: true; bytes: Uint8Array }
  | { ok: false; code: 'EXPORT_TOO_LARGE' };

/** The end-of-central-directory entry count is 16-bit. */
export const zipMaxFiles = 65_535;
/** Local-header offsets in the central directory are 32-bit. */
export const zipMaxBytes = 0xffff_ffff;

const localHeaderSize = 30;
const centralHeaderSize = 46;
const eocdSize = 22;
const utf8NameFlag = 0x0800;
const versionNeeded = 20;

const crcTable = buildCrcTable();

function buildCrcTable(): Uint32Array {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) === 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
}

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let index = 0; index < bytes.length; index += 1) {
    crc = crcTable[(crc ^ bytes[index]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * DOS date/time, which counts years from 1980 and seconds in units of two.
 * Anything earlier clamps to the epoch rather than writing a negative year.
 */
function dosDateTime(epochMs: number | undefined): { date: number; time: number } {
  if (epochMs === undefined) return { date: 0x0021, time: 0 };
  const at = new Date(epochMs);
  const year = at.getFullYear();
  if (!Number.isFinite(year) || year < 1980) return { date: 0x0021, time: 0 };

  return {
    date: ((year - 1980) << 9) | ((at.getMonth() + 1) << 5) | at.getDate(),
    time: (at.getHours() << 11) | (at.getMinutes() << 5) | (at.getSeconds() >> 1),
  };
}

class ByteWriter {
  readonly bytes: Uint8Array;
  private readonly view: DataView;
  private offset = 0;

  constructor(size: number) {
    this.bytes = new Uint8Array(size);
    this.view = new DataView(this.bytes.buffer);
  }

  get position(): number {
    return this.offset;
  }

  u16(value: number): void {
    this.view.setUint16(this.offset, value, true);
    this.offset += 2;
  }

  u32(value: number): void {
    this.view.setUint32(this.offset, value >>> 0, true);
    this.offset += 4;
  }

  raw(value: Uint8Array): void {
    this.bytes.set(value, this.offset);
    this.offset += value.length;
  }
}

export function buildZip(files: ZipFile[]): ZipBuildResult {
  if (files.length > zipMaxFiles) return { ok: false, code: 'EXPORT_TOO_LARGE' };

  const encoder = new TextEncoder();
  const records = files.map((file) => {
    const nameBytes = encoder.encode(file.path);
    const body = encoder.encode(file.text);
    return { nameBytes, body, crc: crc32(body), ...dosDateTime(file.modifiedAt) };
  });

  // The name-length field below is 16-bit. `DataView.setUint16` truncates
  // modulo 2^16 rather than throwing, which would silently corrupt the
  // central-directory offset chain for every entry after this one.
  if (records.some((record) => record.nameBytes.length > 0xffff)) {
    return { ok: false, code: 'EXPORT_TOO_LARGE' };
  }

  const total = records.reduce(
    (sum, record) =>
      sum
      + localHeaderSize + record.nameBytes.length + record.body.length
      + centralHeaderSize + record.nameBytes.length,
    eocdSize,
  );
  if (total > zipMaxBytes) return { ok: false, code: 'EXPORT_TOO_LARGE' };

  const writer = new ByteWriter(total);
  const offsets: number[] = [];

  for (const record of records) {
    offsets.push(writer.position);
    writer.u32(0x04034b50);
    writer.u16(versionNeeded);
    writer.u16(utf8NameFlag);
    writer.u16(0);                       // stored
    writer.u16(record.time);
    writer.u16(record.date);
    writer.u32(record.crc);
    writer.u32(record.body.length);      // compressed size == uncompressed
    writer.u32(record.body.length);
    writer.u16(record.nameBytes.length);
    writer.u16(0);                       // no extra field
    writer.raw(record.nameBytes);
    writer.raw(record.body);
  }

  const centralStart = writer.position;

  records.forEach((record, index) => {
    writer.u32(0x02014b50);
    writer.u16(versionNeeded);           // version made by
    writer.u16(versionNeeded);
    writer.u16(utf8NameFlag);
    writer.u16(0);
    writer.u16(record.time);
    writer.u16(record.date);
    writer.u32(record.crc);
    writer.u32(record.body.length);
    writer.u32(record.body.length);
    writer.u16(record.nameBytes.length);
    writer.u16(0);                       // extra
    writer.u16(0);                       // comment
    writer.u16(0);                       // disk number start
    writer.u16(0);                       // internal attributes
    writer.u32(0);                       // external attributes
    writer.u32(offsets[index]);
    writer.raw(record.nameBytes);
  });

  const centralSize = writer.position - centralStart;

  writer.u32(0x06054b50);
  writer.u16(0);                         // this disk
  writer.u16(0);                         // disk with the central directory
  writer.u16(records.length);
  writer.u16(records.length);
  writer.u32(centralSize);
  writer.u32(centralStart);
  writer.u16(0);                         // no archive comment

  return { ok: true, bytes: writer.bytes };
}
