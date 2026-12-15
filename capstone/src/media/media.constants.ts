export const MAX_UPLOAD_BYTES = 2 * 1024 * 1024; // 2 MB
/** Refuse images that decompress to more than ~25 megapixels (decompression-bomb protection). */
export const MAX_INPUT_PIXELS = 25_000_000;
export const POSTER_MAX_SIZE = 1200;
export const THUMB_MAX_SIZE = 320;
