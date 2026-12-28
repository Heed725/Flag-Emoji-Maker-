"use strict";

// PNG files are already compressed. Store them directly and keep the original
// Blobs as archive parts so large batches do not need a second byte buffer.
const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) {
    value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
  }
  return value >>> 0;
});

class EmojiZip {
  constructor() {
    this.parts = [];
    this.directory = [];
    this.offset = 0;
    this.directorySize = 0;
    this.encoder = new TextEncoder();
  }

  async add(name, blob) {
    const filename = this.encoder.encode(name);
    const localSize = 30 + filename.length;
    const centralSize = 46 + filename.length;
    const archiveSize = this.offset + localSize + blob.size + this.directorySize + centralSize + 22;
    if (this.directory.length >= 65534 || filename.length > 65535 || archiveSize >= 0xffffffff) {
      throw new RangeError("This ZIP is too large. Export at a smaller size or select fewer files.");
    }

    let crc = 0xffffffff;
    for (const byte of new Uint8Array(await blob.arrayBuffer())) {
      crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
    }
    crc = (crc ^ 0xffffffff) >>> 0;

    const local = new DataView(new ArrayBuffer(localSize));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true);
    local.setUint16(12, 0x0021, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, blob.size, true);
    local.setUint32(22, blob.size, true);
    local.setUint16(26, filename.length, true);
    new Uint8Array(local.buffer).set(filename, 30);

    const central = new DataView(new ArrayBuffer(centralSize));
    central.setUint32(0, 0x02014b50, true);
    central.setUint16(4, 20, true);
    central.setUint16(6, 20, true);
    central.setUint16(8, 0x0800, true);
    central.setUint16(14, 0x0021, true);
    central.setUint32(16, crc, true);
    central.setUint32(20, blob.size, true);
    central.setUint32(24, blob.size, true);
    central.setUint16(28, filename.length, true);
    central.setUint32(42, this.offset, true);
    new Uint8Array(central.buffer).set(filename, 46);

    this.parts.push(local.buffer, blob);
    this.directory.push(central.buffer);
    this.offset += localSize + blob.size;
    this.directorySize += centralSize;
  }

  finish() {
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, this.directory.length, true);
    end.setUint16(10, this.directory.length, true);
    end.setUint32(12, this.directorySize, true);
    end.setUint32(16, this.offset, true);
    return new Blob([...this.parts, ...this.directory, end.buffer], { type: "application/zip" });
  }
}
