import { crc32, deflateRawSync } from "node:zlib";
import { FL_RECORD_LENGTH } from "../src/fl-names/records.js";

/**
 * Florida's name check from the state's bulk data (dos.sunbiz.org/data-definitions/cor.html): 1440-character
 * records, number at 1, name at 13, status at 205, filing type at 206, file date (MMDDYYYY) at 473. Test data only.
 */
export function cor(doc: string, name: string, status = "A", type = "FLAL", fileDate = "11242026"): string {
  const line = doc.padEnd(12) + name.padEnd(192) + status + type.padEnd(15) + "".padEnd(252) + fileDate;
  return line.padEnd(FL_RECORD_LENGTH);
}

/** A zip the way the state ships cordata.zip: one text file per part; stored and deflated entries. */
export function zip(files: { name: string; data: string; deflate?: boolean }[]): Buffer {
  const parts: Buffer[] = []; const central: Buffer[] = []; let offset = 0;
  for (const f of files) {
    const raw = Buffer.from(f.data, "latin1"); const body = f.deflate ? deflateRawSync(raw) : raw;
    const name = Buffer.from(f.name); const crc = crc32(raw) >>> 0; const method = f.deflate ? 8 : 0;
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(method, 8); lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(body.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(name.length, 26);
    parts.push(lh, name, body);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(method, 10); ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(body.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(name.length, 28); ch.writeUInt32LE(offset, 42);
    central.push(ch, name);
    offset += 30 + name.length + body.length;
  }
  const cd = Buffer.concat(central); const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, end]);
}
