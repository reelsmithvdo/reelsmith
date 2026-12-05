// Content API for the owner's post scripts (admin/scripts/content/*.mjs --live), so they work without a wrangler
// login. Only two things are possible: save a post (create or update by section + slug) and upload an image to
// the media library. Auth: "Authorization: Bearer <ADMIN_API_TOKEN>" — a secret on this Worker, the same value in
// admin/.env.local (never committed). Without the secret set, the API is off.
//   POST { action: 'savePost', post, images? }   images = [{ filename, contentType, data (base64), alt, width, height,
//                                                          variants: [{ width, data (base64) }] }]  (each uploaded once)
//   → { ok, id, created, imagesAdded, status, publishAt, seo: { score, words, todo: [...] } }
import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { all, run } from '@/lib/db';
import { savePost, findPost, getPost, effectiveStatus } from '@/lib/posts';
import { findMedia, saveMedia, VARIANT_MAX } from '@/lib/media';
import { seoReport } from '@/lib/score';
import { autoPublish } from '@/lib/autopublish';

const MAX = 2 * 1024 * 1024;
const TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
function allowed(req) {
  const want = process.env.ADMIN_API_TOKEN || '';
  const got = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (want.length < 32 || got.length !== want.length) return false;
  return crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want));
}
const b64 = (s) => new Uint8Array(Buffer.from(String(s || ''), 'base64'));

async function saveImage(img) {
  if (!/^[\w.-]{1,120}$/.test(img.filename || '')) throw new Error('Image filename: letters, digits, - _ . only');
  if (await findMedia(img.filename)) return false;
  if (!TYPES.has(img.contentType)) throw new Error('Image type must be JPEG, PNG, WebP or GIF');
  const data = b64(img.data);
  if (!data.byteLength || data.byteLength > MAX) throw new Error('Image must be under 2 MB');
  const variants = (img.variants || []).map((v) => ({ width: +v.width, data: b64(v.data) })).filter((v) => v.data.byteLength <= VARIANT_MAX);
  await saveMedia({ filename: img.filename, contentType: img.contentType, data, alt: img.alt || '', width: +img.width || 0, height: +img.height || 0, variants });
  return true;
}

export async function POST(req) {
  if (!allowed(req)) return NextResponse.json({ error: 'Not allowed' }, { status: 401 });
  try {
    const body = await req.json();
    if (body.action !== 'savePost' || !body.post) return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
    let imagesAdded = 0;
    for (const img of (body.images || []).slice(0, 20)) if (await saveImage(img)) imagesAdded++;
    const p = body.post;
    const prev = await findPost(p.section || 'blog', p.slug);
    const r = await savePost(prev ? prev._id : null, p, { email: 'content-script' });
    const now = await getPost(r.id);
    const others = (await all(`SELECT title, json_extract(doc, '$.focusKeyword') AS k FROM posts WHERE id <> ? AND ifnull(json_extract(doc, '$.focusKeyword'), '') <> ''`, r.id)).map((x) => ({ title: x.title, focusKeyphrase: x.k }));
    const rep = seoReport(now, others);
    await run(`UPDATE posts SET doc = json_set(doc, '$.seoScore', ?) WHERE id = ?`, rep.score, r.id);
    if (r.affectsSite) await autoPublish();
    const todo = [...rep.seo, ...rep.read].filter((x) => x.status !== 'good').map((x) => x.label + ': ' + x.text);
    return NextResponse.json({ ok: true, id: r.id, created: !prev, imagesAdded, status: effectiveStatus(now), publishAt: now.publishAt, seo: { score: rep.score, words: rep.words, todo } });
  } catch (e) { return NextResponse.json({ error: e.message }, { status: 400 }); }
}
