import { detectImage } from './image-signature.js';

describe('detectImage (magic bytes)', () => {
  it('recognises JPEG, PNG and WebP by content', () => {
    expect(detectImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00]))?.type).toBe(
      'jpeg',
    );
    expect(
      detectImage(
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]),
      )?.type,
    ).toBe('png');
    const webp = Buffer.concat([
      Buffer.from('RIFF'),
      Buffer.from([1, 2, 3, 4]),
      Buffer.from('WEBPVP8 '),
    ]);
    expect(detectImage(webp)?.type).toBe('webp');
  });

  it('rejects everything else, whatever the file name says', () => {
    expect(detectImage(Buffer.from('MZ executable'))).toBeNull();
    expect(detectImage(Buffer.from('<svg onload=alert(1)></svg>'))).toBeNull();
    expect(detectImage(Buffer.from('GIF89a'))).toBeNull();
    expect(detectImage(Buffer.from('%PDF-1.7'))).toBeNull();
    expect(detectImage(Buffer.alloc(0))).toBeNull();
  });

  it('does not accept a RIFF file that is not WebP (e.g. WAV)', () => {
    const wav = Buffer.concat([
      Buffer.from('RIFF'),
      Buffer.from([1, 2, 3, 4]),
      Buffer.from('WAVEfmt '),
    ]);
    expect(detectImage(wav)).toBeNull();
  });
});
