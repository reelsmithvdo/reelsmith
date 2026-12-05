// Image optimisation for scripts — the same rules as the admin's browser upload (components/MediaPicker.js),
// like the Algo Matryx admin: longest side ≤ 1600 px, WebP at quality 82 (stepping down until ≤ 400 KB), plus
// responsive WebP versions 400/640/960/1280 px wide (only those narrower than the image). Uses sharp (installed
// with Next.js). GIFs are kept as they are (animation).
import fs from 'fs';
import sharp from 'sharp';

const TARGET = 400 * 1024;
const WIDTHS = [400, 640, 960, 1280];
// file: a path or a Buffer → { contentType, data (Buffer), width, height, variants: [{ width, data }], before }
export async function optimizeImage(file) {
  const input = Buffer.isBuffer(file) ? file : fs.readFileSync(file);
  const meta = await sharp(input).metadata();
  if (meta.format === 'gif') return { contentType: 'image/gif', data: input, width: meta.width, height: meta.height, variants: [], before: input.length };
  let data, width, height;
  for (const [max, q] of [[1600, 82], [1600, 74], [1600, 66], [1280, 70], [1024, 68]]) {
    const r = await sharp(input).rotate().resize({ width: max, height: max, fit: 'inside', withoutEnlargement: true }).webp({ quality: q }).toBuffer({ resolveWithObject: true });
    ({ data } = r); ({ width, height } = r.info);
    if (data.length <= TARGET) break;
  }
  const variants = [];
  for (const w of WIDTHS) {
    if (w >= width) break;
    variants.push({ width: w, data: await sharp(input).rotate().resize({ width: w }).webp({ quality: 80 }).toBuffer() });
  }
  return { contentType: 'image/webp', data, width, height, variants, before: input.length };
}
