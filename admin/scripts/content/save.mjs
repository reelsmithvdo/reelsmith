// Shared by the post scripts in this folder: saves one post (create or update by section + slug) and uploads its
// images to the media library in the database — nothing goes to GitHub.
//   node --env-file=.env.local scripts/content/<post>.mjs --live   → the LIVE site, through the admin's content API
//        (POST reelsmithapp.com/admin/api/content, needs ADMIN_API_TOKEN in admin/.env.local — no wrangler login)
//   node --env-file=.env.local scripts/content/<post>.mjs          → the local copy of the database (npm run dev)
// Images: every local screenshot the post refers to as /assets/shots/<name>.jpg|png (files in src/assets/shots,
// e.g. made with scripts/shoot.js) is optimised like an admin upload (scripts/lib/optimize.mjs: WebP ≤ 1600 px +
// 400–1280 px versions), uploaded as /assets/blog/<name>.webp, and the post is saved with that address.
// Extra images can be passed as images: [{ file, name (→ /assets/blog/<name>.webp), alt }].
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { optimizeImage } from '../lib/optimize.mjs';

const SHOTS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/assets/shots');
export const fig = (src, alt, cap) => `<figure><img src="${src}" alt="${alt}"><figcaption>${cap}</figcaption></figure>`;
export const tip = (html) => `<blockquote><p><strong>Tip:</strong> ${html}</p></blockquote>`;
const live = process.argv.includes('--live');

// Local /assets/shots/… images in the post → optimised uploads; returns the post with the new addresses.
async function collectImages(post, extra = []) {
  const out = [];
  const html = String(post.contentHtml || '');
  const refs = new Set([...html.matchAll(/\/assets\/shots\/([\w.-]+\.(?:jpe?g|png|webp))/g)].map((m) => m[1]));
  if (post.featuredImage && /^\/assets\/shots\//.test(post.featuredImage.src)) refs.add(post.featuredImage.src.slice('/assets/shots/'.length));
  const altOf = (n) => (post.featuredImage && post.featuredImage.src.endsWith('/' + n) && post.featuredImage.alt) || (html.match(new RegExp(`src="/assets/shots/${n.replace(/\./g, '\\.')}" alt="([^"]*)"`)) || [])[1] || '';
  const list = [...[...refs].map((n) => ({ file: path.join(SHOTS, n), from: '/assets/shots/' + n, name: n.replace(/\.\w+$/, ''), alt: altOf(n) })), ...extra.map((x) => ({ ...x, from: null }))];
  let next = { ...post, contentHtml: html, featuredImage: post.featuredImage ? { ...post.featuredImage } : null };
  for (const it of list) {
    if (!fs.existsSync(it.file)) throw new Error('Image not found: ' + it.file);
    const o = await optimizeImage(it.file);
    const filename = it.name + (o.contentType === 'image/gif' ? '.gif' : '.webp');
    out.push({ filename, contentType: o.contentType, data: o.data, alt: it.alt || '', width: o.width, height: o.height, variants: o.variants, before: o.before });
    if (it.from) {
      const to = '/assets/blog/' + filename;
      next.contentHtml = next.contentHtml.split(it.from).join(to);
      if (next.featuredImage && next.featuredImage.src === it.from) next.featuredImage.src = to;
    }
  }
  return { post: next, images: out };
}

async function saveLive(post, images) {
  const token = process.env.ADMIN_API_TOKEN;
  if (!token) throw new Error('ADMIN_API_TOKEN is missing — run with: node --env-file=.env.local <script> --live');
  const b64 = (b) => Buffer.from(b).toString('base64');
  const body = { action: 'savePost', post, images: images.map((i) => ({ ...i, data: b64(i.data), variants: i.variants.map((v) => ({ width: v.width, data: b64(v.data) })) })) };
  const r = await fetch((process.env.SITE_URL || 'https://reelsmithapp.com') + '/admin/api/content', { method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({ error: 'HTTP ' + r.status }));
  if (!r.ok) throw new Error('Content API: ' + (j.error || 'HTTP ' + r.status));
  return j;
}

async function saveLocal(post, images) {
  const { useD1 } = await import('../d1.mjs');
  const proxy = await useD1({ live: false });
  const { all, run } = await import('../../lib/db.js');
  const { savePost, findPost, getPost, effectiveStatus } = await import('../../lib/posts.js');
  const { findMedia, saveMedia } = await import('../../lib/media.js');
  const { seoReport } = await import('../../lib/score.js');
  let imagesAdded = 0;
  for (const i of images) if (!(await findMedia(i.filename))) { await saveMedia(i); imagesAdded++; }
  const prev = await findPost(post.section || 'blog', post.slug);
  const { id } = await savePost(prev ? prev._id : null, post, { email: 'content-script' });
  const now = await getPost(id);
  const others = (await all(`SELECT title, json_extract(doc, '$.focusKeyword') AS k FROM posts WHERE id <> ? AND ifnull(json_extract(doc, '$.focusKeyword'), '') <> ''`, id)).map((x) => ({ title: x.title, focusKeyphrase: x.k }));
  const rep = seoReport(now, others);
  await run(`UPDATE posts SET doc = json_set(doc, '$.seoScore', ?) WHERE id = ?`, rep.score, id);
  await proxy.dispose();
  return { created: !prev, imagesAdded, status: effectiveStatus(now), publishAt: now.publishAt, seo: { score: rep.score, words: rep.words, todo: [...rep.seo, ...rep.read].filter((x) => x.status !== 'good').map((x) => x.label + ': ' + x.text) } };
}

// post: the fields of the admin's post editor. opts.images: extra images [{ file, name, alt }].
export async function savePostScript(post, opts = {}) {
  const { post: p, images } = await collectImages(post, opts.images || []);
  for (const i of images) console.log(`  image ${i.filename}: ${Math.round(i.before / 1024)} KB → ${Math.round(i.data.length / 1024)} KB WebP ${i.width}×${i.height} + ${i.variants.length} smaller versions`);
  const r = live ? await saveLive(p, images) : await saveLocal(p, images);
  console.log(`${live ? 'LIVE' : 'local'}: ${r.created ? 'created' : 'updated'} ${post.slug} (${r.status}, publishes ${new Date(r.publishAt).toISOString()}) — SEO score ${r.seo.score}, ${r.seo.words} words${r.imagesAdded ? `, ${r.imagesAdded} new image(s)` : ''}`);
  if (r.seo.todo.length) console.log('  to improve:\n  ' + r.seo.todo.join('\n  '));
  return r;
}
