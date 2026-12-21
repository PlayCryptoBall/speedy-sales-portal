// Read one attribute table (.dbf) out of a large zipped shapefile without downloading the whole file: the zip's directory sits at the
// end, so two small range requests find the .dbf entry, one more streams just that entry, and records are decoded as they arrive.
// Used for district data that is only published as a daily shapefile download (Southwest Florida WMD ERPs).

const u16 = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8);
const u32 = (b: Uint8Array, o: number) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

export interface ZipEntry { name: string; method: number; compSize: number; size: number; offset: number }

// End-of-central-directory record: the last 22+ bytes of the file (a comment can follow it).
export function zipDirectoryRange(tail: Uint8Array, fileSize: number): { cdOffset: number; cdSize: number } {
  for (let i = tail.length - 22; i >= 0; i--) {
    if (u32(tail, i) === 0x06054b50) return { cdSize: u32(tail, i + 12), cdOffset: u32(tail, i + 16) };
  }
  throw new Error(`zip directory not found in the last ${tail.length} of ${fileSize} bytes`);
}
export function zipEntries(cd: Uint8Array): ZipEntry[] {
  const out: ZipEntry[] = [];
  for (let o = 0; o + 46 <= cd.length && u32(cd, o) === 0x02014b50;) {
    const nameLen = u16(cd, o + 28), extraLen = u16(cd, o + 30), commentLen = u16(cd, o + 32);
    out.push({ method: u16(cd, o + 10), compSize: u32(cd, o + 20), size: u32(cd, o + 24), offset: u32(cd, o + 42),
      name: new TextDecoder().decode(cd.subarray(o + 46, o + 46 + nameLen)) });
    o += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

export interface DbfField { name: string; type: string; offset: number; length: number }
export interface DbfHeader { records: number; headerLength: number; recordLength: number; fields: DbfField[] }
export function dbfHeader(b: Uint8Array): DbfHeader | null {
  if (b.length < 32) return null;
  const headerLength = u16(b, 8);
  if (b.length < headerLength) return null;
  const fields: DbfField[] = [];
  let off = 1;
  for (let p = 32; p + 32 <= headerLength && b[p] !== 0x0d; p += 32) {
    const raw = b.subarray(p, p + 11);
    const end = raw.indexOf(0);
    const name = new TextDecoder('latin1').decode(end >= 0 ? raw.subarray(0, end) : raw).trim();
    const length = b[p + 16];
    fields.push({ name, type: String.fromCharCode(b[p + 11]), offset: off, length });
    off += length;
  }
  return { records: u32(b, 4), headerLength, recordLength: u16(b, 10), fields };
}
const latin1 = new TextDecoder('utf-8');   // district files are UTF-8 (their .cpg says so); plain ASCII decodes the same
export function dbfValue(rec: Uint8Array, f: DbfField): string | number | null {
  const s = latin1.decode(rec.subarray(f.offset, f.offset + f.length)).trim();
  if (!s) return null;
  if (f.type === 'D') return /^\d{8}$/.test(s) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}` : null;
  if (f.type === 'N' || f.type === 'F') { const n = Number(s); return isFinite(n) ? n : null; }
  return s;
}

// Stream an inflated .dbf; `keep` sees each record's raw bytes and decides cheaply (e.g. by the date field) whether to decode it.
export async function readDbf(stream: ReadableStream<Uint8Array>, keep: (rec: Uint8Array, h: DbfHeader) => boolean,
  limit = 5000): Promise<{ header: DbfHeader; rows: Record<string, unknown>[]; scanned: number }> {
  const reader = stream.getReader();
  let buf = new Uint8Array(0), header: DbfHeader | null = null, pos = 0, scanned = 0;
  const rows: Record<string, unknown>[] = [];
  const append = (c: Uint8Array) => { const n = new Uint8Array(buf.length - pos + c.length); n.set(buf.subarray(pos)); n.set(c, buf.length - pos); buf = n; pos = 0; };
  for (;;) {
    const { value, done } = await reader.read();
    if (value) append(value);
    if (!header) { header = dbfHeader(buf); if (!header) { if (done) break; continue; } pos = header.headerLength; }
    while (buf.length - pos >= header.recordLength) {
      const rec = buf.subarray(pos, pos + header.recordLength);
      pos += header.recordLength;
      if (rec[0] === 0x1a) { pos = buf.length; break; }
      scanned++;
      if (rec[0] !== 0x2a && keep(rec, header) && rows.length < limit) {
        const row: Record<string, unknown> = { __rec: scanned };
        for (const f of header.fields) row[f.name] = dbfValue(rec, f);
        rows.push(row);
      }
    }
    if (done || (header && scanned >= header.records)) break;
  }
  try { await reader.cancel(); } catch { /* already closed */ }
  if (!header) throw new Error('the .dbf header could not be read');
  return { header, rows, scanned };
}

// Shapefile geometry: walk the record stream and keep only the bounding boxes of the wanted record numbers (1-based, same order as
// the .dbf). Records are skipped without being copied, so a large .shp streams through in constant memory.
export async function shpBoxes(stream: ReadableStream<Uint8Array>, wanted: Set<number>): Promise<Map<number, [number, number, number, number]>> {
  const out = new Map<number, [number, number, number, number]>();
  if (!wanted.size) return out;
  const reader = stream.getReader();
  let skip = 100;                       // file header
  let need = 0, recNo = 0, keepBox = false;
  let hdr = new Uint8Array(0);          // partial 8-byte record header or 36-byte content start
  const take = (chunk: Uint8Array, i: number, n: number) => { const t = new Uint8Array(hdr.length + n); t.set(hdr); t.set(chunk.subarray(i, i + n), hdr.length); hdr = t; };
  let state: 'skip' | 'rechead' | 'box' = 'skip';
  let after: 'rechead' = 'rechead';
  for (;;) {
    const { value, done } = await reader.read();
    if (done || !value) break;
    let i = 0;
    while (i < value.length) {
      if (state === 'skip') {
        const n = Math.min(skip, value.length - i); i += n; skip -= n;
        if (skip === 0) { state = after; hdr = new Uint8Array(0); }
      } else if (state === 'rechead') {
        const n = Math.min(8 - hdr.length, value.length - i); take(value, i, n); i += n;
        if (hdr.length === 8) {
          const dv = new DataView(hdr.buffer);
          recNo = dv.getInt32(0, false); need = dv.getInt32(4, false) * 2;
          keepBox = wanted.has(recNo) && need >= 36;
          hdr = new Uint8Array(0);
          if (keepBox) state = 'box'; else { state = 'skip'; skip = need; after = 'rechead'; }
        }
      } else {
        const n = Math.min(36 - hdr.length, value.length - i); take(value, i, n); i += n;
        if (hdr.length === 36) {
          const dv = new DataView(hdr.buffer);
          out.set(recNo, [dv.getFloat64(4, true), dv.getFloat64(12, true), dv.getFloat64(20, true), dv.getFloat64(28, true)]);
          state = 'skip'; skip = need - 36; after = 'rechead'; hdr = new Uint8Array(0);
          if (out.size === wanted.size) { try { await reader.cancel(); } catch { /* closed */ } return out; }
        }
      }
    }
  }
  return out;
}

// NAD83 / Florida state plane (transverse Mercator zones East and West, US survey feet) to longitude/latitude, after Snyder (1987).
export interface TmZone { lon0: number; lat0: number; k0: number; fe: number; fn: number; unit: number }
export const FL_WEST_FT: TmZone = { lon0: -82, lat0: 24 + 1 / 3, k0: 0.9999411764705882, fe: 656166.6666666665, fn: 0, unit: 0.3048006096012192 };
export const FL_EAST_FT: TmZone = { lon0: -81, lat0: 24 + 1 / 3, k0: 0.9999411764705882, fe: 656166.6666666665, fn: 0, unit: 0.3048006096012192 };
const A = 6378137, F = 1 / 298.257222101, E2 = 2 * F - F * F, EP2 = E2 / (1 - E2), RAD = Math.PI / 180;
const meridian = (p: number) => A * ((1 - E2 / 4 - 3 * E2 ** 2 / 64 - 5 * E2 ** 3 / 256) * p - (3 * E2 / 8 + 3 * E2 ** 2 / 32 + 45 * E2 ** 3 / 1024) * Math.sin(2 * p)
  + (15 * E2 ** 2 / 256 + 45 * E2 ** 3 / 1024) * Math.sin(4 * p) - (35 * E2 ** 3 / 3072) * Math.sin(6 * p));
export function tmToLonLat(X: number, Y: number, z: TmZone): [number, number] {
  const x = (X - z.fe) * z.unit, y = (Y - z.fn) * z.unit;
  const M = meridian(z.lat0 * RAD) + y / z.k0;
  const mu = M / (A * (1 - E2 / 4 - 3 * E2 ** 2 / 64 - 5 * E2 ** 3 / 256));
  const e1 = (1 - Math.sqrt(1 - E2)) / (1 + Math.sqrt(1 - E2));
  const p1 = mu + (3 * e1 / 2 - 27 * e1 ** 3 / 32) * Math.sin(2 * mu) + (21 * e1 ** 2 / 16 - 55 * e1 ** 4 / 32) * Math.sin(4 * mu)
    + (151 * e1 ** 3 / 96) * Math.sin(6 * mu) + (1097 * e1 ** 4 / 512) * Math.sin(8 * mu);
  const s = Math.sin(p1), c = Math.cos(p1), t = Math.tan(p1);
  const C1 = EP2 * c * c, T1 = t * t, N1 = A / Math.sqrt(1 - E2 * s * s), R1 = A * (1 - E2) / (1 - E2 * s * s) ** 1.5, D = x / (N1 * z.k0);
  const lat = p1 - (N1 * t / R1) * (D ** 2 / 2 - (5 + 3 * T1 + 10 * C1 - 4 * C1 ** 2 - 9 * EP2) * D ** 4 / 24 + (61 + 90 * T1 + 298 * C1 + 45 * T1 ** 2 - 252 * EP2 - 3 * C1 ** 2) * D ** 6 / 720);
  const lon = z.lon0 * RAD + (D - (1 + 2 * T1 + C1) * D ** 3 / 6 + (5 - 2 * C1 + 28 * T1 - 3 * C1 ** 2 + 8 * EP2 + 24 * T1 ** 2) * D ** 5 / 120) / c;
  return [lon / RAD, lat / RAD];
}
export function lonLatToTm(lon: number, lat: number, z: TmZone): [number, number] {
  const p = lat * RAD, s = Math.sin(p), c = Math.cos(p), t = Math.tan(p);
  const N = A / Math.sqrt(1 - E2 * s * s), T = t * t, C = EP2 * c * c, Aa = (lon - z.lon0) * RAD * c;
  const M = meridian(p), M0 = meridian(z.lat0 * RAD);
  const x = z.k0 * N * (Aa + (1 - T + C) * Aa ** 3 / 6 + (5 - 18 * T + T * T + 72 * C - 58 * EP2) * Aa ** 5 / 120);
  const y = z.k0 * (M - M0 + N * t * (Aa ** 2 / 2 + (5 - T + 9 * C + 4 * C * C) * Aa ** 4 / 24 + (61 - 58 * T + T * T + 600 * C - 330 * EP2) * Aa ** 6 / 720));
  return [x / z.unit + z.fe, y / z.unit + z.fn];
}
