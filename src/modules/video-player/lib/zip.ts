/** Minimal ZIP reader that never loads the whole archive: it reads the central directory with File.slice and extracts single entries.
 *  Stored (method 0) entries are a zero-copy slice; deflated (method 8) entries stream through DecompressionStream. Encrypted archives are not supported. */
export interface ZipEntry { name: string; method: number; comp: number; size: number; offset: number; encrypted: boolean; dir: boolean }

const td = new TextDecoder('utf-8');
const u16 = (d: DataView, o: number) => d.getUint16(o, true);
const u32 = (d: DataView, o: number) => d.getUint32(o, true);
const u64 = (d: DataView, o: number) => Number(d.getBigUint64(o, true));
const read = async (b: Blob, s: number, e: number) => new DataView(await b.slice(s, e).arrayBuffer());

export async function readZipIndex(file: Blob): Promise<ZipEntry[]> {
  const tailLen = Math.min(file.size, 65_557 + 22);
  const tail = await read(file, file.size - tailLen, file.size);
  let eocd = -1;
  for (let i = tail.byteLength - 22; i >= 0; i--) if (u32(tail, i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('This is not a valid ZIP file (or it is damaged).');
  let count = u16(tail, eocd + 10), cdSize = u32(tail, eocd + 12), cdOff = u32(tail, eocd + 16);
  if (count === 0xffff || cdOff === 0xffffffff || cdSize === 0xffffffff) { // ZIP64
    const locAt = file.size - tailLen + eocd - 20;
    const loc = await read(file, locAt, locAt + 20);
    if (u32(loc, 0) !== 0x07064b50) throw new Error('Unsupported ZIP64 layout.');
    const z = await read(file, u64(loc, 8), u64(loc, 8) + 56);
    count = u64(z, 32); cdSize = u64(z, 40); cdOff = u64(z, 48);
  }
  const cd = await read(file, cdOff, cdOff + cdSize);
  const out: ZipEntry[] = [];
  let p = 0;
  for (let n = 0; n < count && p + 46 <= cd.byteLength; n++) {
    if (u32(cd, p) !== 0x02014b50) break;
    const flags = u16(cd, p + 8), method = u16(cd, p + 10);
    let comp = u32(cd, p + 20), size = u32(cd, p + 24), offset = u32(cd, p + 42);
    const nl = u16(cd, p + 28), el = u16(cd, p + 30), cl = u16(cd, p + 32);
    const name = td.decode(new Uint8Array(cd.buffer, p + 46, nl));
    // ZIP64 extra field
    let q = p + 46 + nl; const end = q + el;
    while (q + 4 <= end) {
      const id = u16(cd, q), len = u16(cd, q + 2);
      if (id === 1) { let r = q + 4; if (size === 0xffffffff) { size = u64(cd, r); r += 8; } if (comp === 0xffffffff) { comp = u64(cd, r); r += 8; } if (offset === 0xffffffff) { offset = u64(cd, r); } }
      q += 4 + len;
    }
    out.push({ name, method, comp, size, offset, encrypted: (flags & 1) === 1, dir: name.endsWith('/') });
    p += 46 + nl + el + cl;
  }
  return out;
}

export async function extractEntry(file: Blob, e: ZipEntry, type: string): Promise<Blob> {
  if (e.encrypted) throw new Error('This file is password-protected. Encrypted ZIPs are not supported.');
  const h = await read(file, e.offset, e.offset + 30);
  if (u32(h, 0) !== 0x04034b50) throw new Error('Damaged ZIP entry.');
  const start = e.offset + 30 + u16(h, 26) + u16(h, 28);
  const raw = file.slice(start, start + e.comp);
  if (e.method === 0) return raw.slice(0, e.size, type);
  if (e.method === 8) {
    if (typeof DecompressionStream === 'undefined') throw new Error('This WebView cannot unpack compressed ZIPs (needs a newer Android System WebView).');
    const stream = raw.stream().pipeThrough(new DecompressionStream('deflate-raw'));
    const b = await new Response(stream).blob();
    return b.slice(0, b.size, type);
  }
  throw new Error(`Unsupported ZIP compression (method ${e.method}).`);
}
