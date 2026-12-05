// One-time move (2026-12-05): post images that were files in GitHub (src/assets/shots/…) → the media library in
// D1, optimised like an admin upload (WebP ≤ 1600 px + 400–1280 px versions); the posts' HTML and featured image
// then point to /assets/blog/<name>.webp. Also adds the responsive versions to older uploads that lack them.
// The posts' "updated" dates are not touched (only the image addresses change).
//   node --env-file=.env.local scripts/migrate-images-to-d1.mjs [--live] [--dry-run]
// (--live here uses wrangler's remote connection: a one-off maintenance job, not part of the daily workflow.)
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import sharp from 'sharp';
import { useD1 } from './d1.mjs';
import { optimizeImage } from './lib/optimize.mjs';

const SHOTS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src/assets/shots');
const dry = process.argv.includes('--dry-run');
const proxy = await useD1();
const { all, run } = await import('../lib/db.js');
const { findMedia, saveMedia, readMedia, VARIANT_WIDTHS } = await import('../lib/media.js');

const posts = await all("SELECT id, slug, content_html, doc FROM posts");
const uploaded = new Map(); // shots name → /assets/blog/<file>
let changedPosts = 0;
for (const p of posts) {
  const doc = JSON.parse(p.doc || '{}');
  let html = p.content_html || '';
  const feat = doc.featuredImage && doc.featuredImage.src;
  const names = new Set([...html.matchAll(/\/assets\/shots\/([\w.-]+\.(?:jpe?g|png|webp))/g)].map((m) => m[1]));
  if (feat && feat.startsWith('/assets/shots/')) names.add(feat.slice(14));
  if (!names.size) continue;
  let newFeat = feat;
  for (const n of names) {
    if (!uploaded.has(n)) {
      const filename = n.replace(/\.\w+$/, '') + '.webp';
      if (!(await findMedia(filename))) {
        const file = path.join(SHOTS, n);
        if (!fs.existsSync(file)) throw new Error(`${p.slug}: ${file} not found`);
        const alt = (feat === '/assets/shots/' + n && doc.featuredImage.alt) || (html.match(new RegExp(`src="/assets/shots/${n.replace(/\./g, '\\.')}" alt="([^"]*)"`)) || [])[1] || '';
        const o = await optimizeImage(file);
        console.log(`  upload ${filename}: ${Math.round(o.before / 1024)} KB → ${Math.round(o.data.length / 1024)} KB, ${o.width}×${o.height}, versions ${o.variants.map((v) => v.width).join('/')}`);
        if (!dry) await saveMedia({ filename, contentType: o.contentType, data: o.data, alt, width: o.width, height: o.height, variants: o.variants });
      }
      uploaded.set(n, '/assets/blog/' + filename);
    }
    html = html.split('/assets/shots/' + n).join(uploaded.get(n));
    if (newFeat === '/assets/shots/' + n) newFeat = uploaded.get(n);
  }
  console.log(`${p.slug}: ${[...names].join(', ')}`);
  changedPosts++;
  if (!dry) await run(`UPDATE posts SET content_html = ?, doc = json_set(doc, '$.featuredImage.src', ?) WHERE id = ?`, html, newFeat || '', p.id);
}

// Older uploads without responsive versions.
const old = await all('SELECT m.id, m.filename, m.width FROM media m WHERE NOT EXISTS (SELECT 1 FROM media_variants v WHERE v.media_id = m.id)');
for (const m of old) {
  if (/\.gif$/i.test(m.filename) || !m.width) continue;
  const buf = await readMedia(m.filename);
  const ws = VARIANT_WIDTHS.filter((w) => w < m.width);
  console.log(`  versions for ${m.filename}: ${ws.join('/') || 'none (small image)'}`);
  if (dry) continue;
  for (const w of ws) { const d = await sharp(buf).resize({ width: w }).webp({ quality: 80 }).toBuffer(); await run('INSERT OR REPLACE INTO media_variants (media_id, width, size, data) VALUES (?, ?, ?, ?)', m.id, w, d.length, d); }
}
console.log(`${dry ? '[dry run] ' : ''}${changedPosts} posts, ${uploaded.size} images`);
await proxy.dispose();
