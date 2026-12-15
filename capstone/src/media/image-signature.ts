export type DetectedImage = { type: 'jpeg' | 'png' | 'webp'; mime: string };

const startsWith = (buf: Buffer, bytes: number[], offset = 0): boolean =>
  buf.length >= offset + bytes.length &&
  bytes.every((b, i) => buf[offset + i] === b);

/**
 * Identifies an image by its first bytes ("magic numbers"), ignoring the file name and the
 * Content-Type header, both of which the client controls. Returns null for anything else.
 */
export function detectImage(buf: Buffer): DetectedImage | null {
  if (startsWith(buf, [0xff, 0xd8, 0xff]))
    return { type: 'jpeg', mime: 'image/jpeg' };
  if (startsWith(buf, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return { type: 'png', mime: 'image/png' };
  }
  // WebP = "RIFF" + 4 size bytes + "WEBP"
  if (
    startsWith(buf, [0x52, 0x49, 0x46, 0x46]) &&
    startsWith(buf, [0x57, 0x45, 0x42, 0x50], 8)
  ) {
    return { type: 'webp', mime: 'image/webp' };
  }
  return null;
}
