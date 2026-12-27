const HEADER_SIZE = 6;
const ENTRY_SIZE = 16;

/** One PNG per entry; a size of 256 or more is stored as 0, as the format requires. */
export function toIco(images: { size: number; png: Uint8Array }[]): Uint8Array {
  const out = new Uint8Array(
    HEADER_SIZE +
      ENTRY_SIZE * images.length +
      images.reduce((total, image) => total + image.png.length, 0),
  );
  const view = new DataView(out.buffer);
  view.setUint16(2, 1, true);
  view.setUint16(4, images.length, true);

  let offset = HEADER_SIZE + ENTRY_SIZE * images.length;
  images.forEach(({ size, png }, index) => {
    const entry = HEADER_SIZE + ENTRY_SIZE * index;
    const dimension = size >= 256 ? 0 : size;
    view.setUint8(entry, dimension);
    view.setUint8(entry + 1, dimension);
    view.setUint16(entry + 4, 1, true);
    view.setUint16(entry + 6, 32, true);
    view.setUint32(entry + 8, png.length, true);
    view.setUint32(entry + 12, offset, true);
    out.set(png, offset);
    offset += png.length;
  });
  return out;
}
