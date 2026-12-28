/** EXIF orientation of a PNG or JPEG, which resvg does not apply. */

const ORIENTATION_TAG = 0x0112;
const SHORT = 3;

const unreadable = () =>
  new Error(
    "The image has EXIF data whose orientation cannot be read reliably: save it again upright, without EXIF, and try again.",
  );

const view = (bytes: Uint8Array) =>
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

const ascii = (bytes: Uint8Array, from: number, to: number) =>
  String.fromCharCode(...bytes.subarray(from, to));

/** The orientations declared in the first directory of a TIFF block. */
function tiffOrientations(tiff: Uint8Array): number[] {
  const data = view(tiff);
  const order = ascii(tiff, 0, 2);
  const little = order === "II";
  if (
    !(little || order === "MM") ||
    tiff.length < 8 ||
    data.getUint16(2, little) !== 42
  ) {
    throw unreadable();
  }
  const directory = data.getUint32(4, little);
  if (directory < 8 || directory + 2 > tiff.length) throw unreadable();
  const count = data.getUint16(directory, little);
  if (directory + 2 + count * 12 > tiff.length) throw unreadable();

  const found: number[] = [];
  for (let i = 0; i < count; i++) {
    const at = directory + 2 + i * 12;
    if (data.getUint16(at, little) !== ORIENTATION_TAG) continue;
    const value = data.getUint16(at + 8, little);
    if (
      data.getUint16(at + 2, little) !== SHORT ||
      data.getUint32(at + 4, little) !== 1 ||
      value < 1 ||
      value > 8
    ) {
      throw unreadable();
    }
    found.push(value);
  }
  return found;
}

/** 1 (upright) when nothing is declared; declarations that disagree are refused. */
function single(blocks: Uint8Array[]): number {
  const [first = 1, ...rest] = blocks.flatMap(tiffOrientations);
  if (rest.some((value) => value !== first)) throw unreadable();
  return first;
}

/**
 * From the eXIf chunk. Viewers ignore one that follows the image data, so there
 * only an upright declaration is accepted.
 */
export function pngOrientation(bytes: Uint8Array): number {
  const blocks: Uint8Array[] = [];
  let afterPixels = false;
  let at = 8;
  while (at + 8 <= bytes.length) {
    const length = view(bytes).getUint32(at);
    const type = ascii(bytes, at + 4, at + 8);
    if (type === "IEND") break;
    if (at + 12 + length > bytes.length) throw unreadable();
    if (type === "IDAT") afterPixels = true;
    if (type === "eXIf") {
      const block = bytes.subarray(at + 8, at + 8 + length);
      if (afterPixels && tiffOrientations(block).some((value) => value !== 1)) {
        throw unreadable();
      }
      blocks.push(block);
    }
    at += 12 + length;
  }
  return single(blocks);
}

/** From the APP1 Exif segments ahead of the image data. */
export function jpegOrientation(bytes: Uint8Array): number {
  const blocks: Uint8Array[] = [];
  let at = 2;
  while (at + 1 < bytes.length) {
    const marker = bytes[at + 1];
    // Stray bytes between segments (FF 00 included): go on to the next marker.
    if (bytes[at] !== 0xff || marker === 0x00) {
      at += 1;
      continue;
    }
    // Start of scan or end of image: no more headers.
    if (marker === 0xda || marker === 0xd9) return single(blocks);
    if (marker === 0xff) {
      at += 1;
    } else if (
      marker === 0x01 ||
      (marker && marker >= 0xd0 && marker <= 0xd8)
    ) {
      at += 2;
    } else {
      if (at + 4 > bytes.length) break;
      const end = at + 2 + view(bytes).getUint16(at + 2);
      if (end < at + 4 || end > bytes.length) break;
      if (
        marker === 0xe1 &&
        at + 10 <= end &&
        ascii(bytes, at + 4, at + 10) === "Exif\0\0"
      ) {
        blocks.push(bytes.subarray(at + 10, end));
      }
      at = end;
    }
  }
  // The headers could not be walked to the image data.
  throw unreadable();
}
