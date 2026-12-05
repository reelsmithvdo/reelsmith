// Blog and tutorials, served from the D1 database on every request (like algomatryx.com): nothing about posts
// is in GitHub. Pages use the same templates as the static build (site/render.js) and are kept in Cloudflare's
// edge cache under a "content version" (see version()): any change in the database — a post saved, a scheduled
// post's time reached, a category renamed, an image added — makes a new version, so visitors see it at once.
//
//   /blog/  /blog/<slug>/  /tutorials/  /tutorials/<slug>/   article and list pages
//   /sitemap.xml  /llms.txt  /search-index.json                 static pages (worker/site-data.json) + posts
//   /assets/blog/<file>[?w=400|640|960|1280]                    images uploaded in the admin (D1 media)
//
// handleSite(request, src, opts) takes a content source, so the test runner can serve fixture posts the same way:
//   src = { version(), posts(), media(filename), mediaInfo() }   (d1Source(env.DB) below is the real one)
import createSite from '../site/render.js';
import DATA from './site-data.json' with { type: 'json' };

export const UPLOAD_WIDTHS = [400, 640, 960, 1280];
let mediaSizes = new Map(); // '/assets/blog/<file>' → { width, height, variants: [w…] } for the render in progress
const R = createSite({
  SITE: DATA.SITE,
  sizeOf: (src) => { const m = mediaSizes.get(src); return m && m.width ? [m.width, m.height] : DATA.sizes[src] || null; },
  srcsetOf: (src) => { const m = mediaSizes.get(src); return m && m.variants.length ? m.variants.map((w) => `${src}?w=${w} ${w}w`).concat(`${src} ${m.width}w`).join(', ') : ''; },
});

export const SITE_PATHS = /^\/(blog|tutorials)(\/|$)|^\/(sitemap\.xml|llms\.txt|search-index\.json)$|^\/assets\/blog\//;

// ---------------------------------------------------------------- D1 source
const PUBLISHED = "status = 'published' AND publish_at <= ?1";
export function d1Source(db) {
  return {
    async version(now) {
      const r = await db.prepare(`SELECT (SELECT COUNT(*) FROM posts WHERE ${PUBLISHED}) AS n, (SELECT MAX(updated_at) FROM posts) AS u,
        (SELECT group_concat(slug || '=' || name, ',') FROM categories) AS c, (SELECT COUNT(*) || '-' || ifnull(MAX(uploaded_at), 0) FROM media) AS m`).bind(now).first();
      return [r.n, r.u, r.m, hash(r.c || '')].join('.');
    },
    async posts(now) {
      const [{ results: rows }, { results: cats }] = await db.batch([
        db.prepare(`SELECT section, slug, title, publish_at, updated_at, category, content_html, doc FROM posts WHERE ${PUBLISHED}`).bind(now),
        db.prepare('SELECT slug, name FROM categories'),
      ]);
      const catName = Object.fromEntries(cats.map((c) => [c.slug, c.name]));
      return rows.map((r) => { let d = {}; try { d = JSON.parse(r.doc || '{}'); } catch { /* keep empty */ } return toPost({ ...d, ...r, categoryName: catName[r.category] || '' }); });
    },
    async mediaInfo() {
      const { results } = await db.prepare('SELECT m.filename, m.width, m.height, (SELECT group_concat(v.width) FROM media_variants v WHERE v.media_id = m.id) AS vs FROM media m').all();
      return results.map((m) => ({ filename: m.filename, width: m.width, height: m.height, variants: m.vs ? String(m.vs).split(',').map(Number).sort((a, b) => a - b) : [] }));
    },
    // The bytes of an image (or of its WebP variant of that width, when there is one).
    async media(filename, w) {
      const m = await db.prepare('SELECT id, content_type FROM media WHERE filename = ?').bind(filename).first();
      if (!m) return null;
      if (w) {
        const v = await db.prepare('SELECT data FROM media_variants WHERE media_id = ? AND width = ?').bind(m.id, w).first();
        if (v) return { type: 'image/webp', bytes: bytes(v.data) };
      }
      const { results } = await db.prepare('SELECT data FROM media_chunks WHERE media_id = ? ORDER BY n').bind(m.id).all();
      const parts = results.map((p) => bytes(p.data));
      const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
      let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
      return { type: m.content_type, bytes: out };
    },
  };
}
const bytes = (v) => (v instanceof ArrayBuffer ? new Uint8Array(v) : ArrayBuffer.isView(v) ? new Uint8Array(v.buffer, v.byteOffset, v.byteLength) : Uint8Array.from(v || []));
const hash = (s) => { let h = 0; for (let i = 0; i < s.length; i++) h = (Math.imul(31, h) + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36); };
const day = (ms) => new Date(+ms).toISOString().slice(0, 10);
// A posts row (columns + JSON doc) as the page fields the templates use.
export function toPost(p) {
  return {
    section: p.section, slug: p.slug, title: p.title, metaTitle: p.metaTitle || '', description: p.metaDescription || p.excerpt || '',
    excerpt: p.excerpt || '', date: day(p.publish_at), updated: day(p.updated_at || p.publish_at),
    image: (p.featuredImage && p.featuredImage.src) || '', imageAlt: (p.featuredImage && p.featuredImage.alt) || '',
    category: p.category || '', categoryName: p.categoryName || '', keywords: p.keywords || [], order: p.order ?? 99, html: p.content_html || '',
  };
}

// ---------------------------------------------------------------- responses
const HEADERS = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin' };
const TYPES = { html: 'text/html; charset=utf-8', xml: 'application/xml; charset=utf-8', txt: 'text/plain; charset=utf-8', json: 'application/json; charset=utf-8' };
const page = (body, type, maxAge = 300) => new Response(body, { headers: { ...HEADERS, 'content-type': TYPES[type], 'cache-control': `public, max-age=${maxAge}` } });
const redirect = (to) => new Response(null, { status: 301, headers: { location: to } });

async function render(url, src, now) {
  const p = url.pathname;
  if (p.startsWith('/assets/blog/')) {
    const name = decodeURIComponent(p.slice(13));
    const w = UPLOAD_WIDTHS.includes(+url.searchParams.get('w')) ? +url.searchParams.get('w') : 0;
    const m = /^[\w.-]+$/.test(name) ? await src.media(name, w) : null;
    if (!m) return null;
    return new Response(m.bytes, { headers: { ...HEADERS, 'content-type': m.type || 'application/octet-stream', 'cache-control': 'public, max-age=604800' } });
  }
  const m = p.match(/^\/(blog|tutorials)(?:\/([\w-]+))?(\/?)$/);
  if (m && !m[3]) return redirect(url.origin + p + '/' + url.search);
  const all = await src.posts(now);
  mediaSizes = new Map((await src.mediaInfo()).map((x) => ['/assets/blog/' + x.filename, x]));
  const tutorials = all.filter((a) => a.section === 'tutorial').sort((a, b) => (+a.order || 99) - (+b.order || 99) || a.slug.localeCompare(b.slug));
  const posts = all.filter((a) => a.section === 'blog').sort((a, b) => b.date.localeCompare(a.date) || a.slug.localeCompare(b.slug));
  const lists = { tutorials, posts };
  if (m) {
    const kind = m[1] === 'blog' ? 'blog' : 'tutorial';
    if (!m[2]) return page(R.listPage(kind, kind === 'blog' ? posts : tutorials), 'html');
    const a = (kind === 'blog' ? posts : tutorials).find((x) => x.slug === m[2]);
    return a ? page(R.articlePage(kind, a, lists).html, 'html') : null;
  }
  const latest = (list) => list.reduce((d, a) => (a.updated > d ? a.updated : d), '2026-11-01');
  if (p === '/sitemap.xml') {
    const urls = [...DATA.sitemap,
      { loc: R.ORIGIN + '/tutorials/', lastmod: latest(tutorials), priority: 0.8 }, { loc: R.ORIGIN + '/blog/', lastmod: latest(posts), priority: 0.6 },
      ...tutorials.map((a) => ({ loc: `${R.ORIGIN}/tutorials/${a.slug}/`, lastmod: a.updated, priority: 0.8 })),
      ...posts.map((a) => ({ loc: `${R.ORIGIN}/blog/${a.slug}/`, lastmod: a.updated, priority: 0.8 }))];
    return page(R.sitemapXml(urls), 'xml', 600);
  }
  if (p === '/llms.txt') {
    const li = (base) => (a) => R.llmsLine(a.title, `/${base}/${a.slug}/`, a.description);
    return page(`${DATA.llms.head}## Tutorials\n${tutorials.map(li('tutorials')).join('\n')}\n\n## Blog\n${posts.map(li('blog')).join('\n')}\n\n${DATA.llms.tail}`, 'txt', 600);
  }
  if (p === '/search-index.json') return page(JSON.stringify([...DATA.search.before, ...tutorials.map(R.postSearchEntry), ...posts.map(R.postSearchEntry), ...DATA.search.after]), 'json', 600);
  return null;
}

// opts: { cache (Cache API, optional), ctx (waitUntil), notFound() → Response }
export async function handleSite(request, src, opts = {}) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405, headers: { allow: 'GET, HEAD' } });
  const url = new URL(request.url);
  const now = Date.now();
  let key = null;
  if (opts.cache) {
    const w = url.pathname.startsWith('/assets/blog/') ? url.searchParams.get('w') || '' : '';
    key = new Request(`https://cache.reelsmith.internal/${DATA.build}/${await src.version(now)}${url.pathname}${w ? '?w=' + w : ''}`);
    const hit = await opts.cache.match(key);
    if (hit) { // stored for a day at the edge; visitors' browsers get the page's own (short) max-age
      const h = new Headers(hit.headers); h.set('cache-control', h.get('x-rs-cc') || 'public, max-age=300'); h.delete('x-rs-cc');
      return new Response(hit.body, { status: hit.status, headers: h });
    }
  }
  const res = await render(url, src, now);
  if (!res) return opts.notFound ? opts.notFound() : new Response('Not found', { status: 404 });
  if (key && res.status === 200) {
    const copy = res.clone();
    const put = opts.cache.put(key, new Response(copy.body, { headers: { ...Object.fromEntries(copy.headers), 'x-rs-cc': copy.headers.get('cache-control'), 'cache-control': 'public, max-age=86400' } }));
    if (opts.ctx) opts.ctx.waitUntil(put); else await put;
  }
  return res;
}
