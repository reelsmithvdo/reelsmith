// Builds the code-owned website pages (static HTML) into src/ so Cloudflare serves them next to the editor:
//   /features/  /tools/…  /docs/…  /about/  /privacy/  /terms/  /contact/  404.html  robots.txt
// Sources: src/js/help-content.js (docs), content/tools/*.md, content/pages/*.md. The output is not committed:
// Cloudflare runs this on every deploy (wrangler.jsonc build command); locally: npm run site.
// Blog posts and tutorials are NOT built here: they live in the D1 database and the website Worker renders them
// on request (worker/site.js), together with sitemap.xml, llms.txt and search-index.json. For those, this
// writes worker/site-data.json: the static pages' sitemap entries, llms.txt and search parts, image sizes.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'src');
const CONTENT = path.join(ROOT, 'content');
const ORIGIN = 'https://reelsmithapp.com';
const DATA_FILE = path.join(ROOT, 'worker', 'site-data.json');
const TODAY = new Date().toISOString().slice(0, 10);
const GENERATED = ['features', 'tools', 'docs', 'about', 'privacy', 'terms', 'contact'];
// Old build output (blog and tutorials are served by the Worker now; files there would hide it).
const REMOVED = ['tutorials', 'blog', 'assets/blog', 'sitemap.xml', 'llms.txt', 'search-index.json'];
// Site settings (content/site.json). adsenseClient = the AdSense publisher ID ("ca-pub-1234567890123456").
// Empty: no ad code anywhere. Set: verification meta tag on every page, /ads.txt, CSP opened for Google ads,
// and src/consent.js loads Auto ads on the website pages (never in the editor) after the visitor allows ads.
const SITE = JSON.parse(fs.readFileSync(path.join(CONTENT, 'site.json'), 'utf8'));
// Page templates shared with the website Worker (site/render.js).
const { ADSENSE, ADS_CSP, csp, adsMeta, AUTHOR, PERSON, MAKER, ORG, PUBLISHER, textOf, clip, faqLd, howToLd, authorByline, authorBox, esc, slug,
  SEARCH_BTN, NAV, layout, crumbs, crumbHtml, cta, fmtDate, sizeAttr, enhanceHtml, tocHtml, itemList, cards, llmsLine, searchEntry, cut } = require('../site/render.js')({ SITE, sizeOf: (src) => imgSize(src) });
if (ADSENSE && !/^ca-pub-\d{10,20}$/.test(ADSENSE)) throw new Error('content/site.json: adsenseClient must look like ca-pub-1234567890123456');
// IndexNow (Bing, Yandex, Seznam…): the key is public by design — it only proves we own the site. The file
// /<key>.txt is written below; admin/lib/indexnow.js sends changed URLs after each publish. Keep both in sync.
const INDEXNOW_KEY = 'dd8a04526feefacd0ecbed90af6f4b4e';


// Real "last changed" dates (sitemap lastmod, dateModified): content/lastmod.json keeps a hash of each page's
// content; the date moves only when the content changes. Commit the file after `npm run site`.
const LASTMOD_FILE = path.join(CONTENT, 'lastmod.json');
const lastmodOld = fs.existsSync(LASTMOD_FILE) ? JSON.parse(fs.readFileSync(LASTMOD_FILE, 'utf8')) : {};
const lastmodNew = {};
function changedOn(key, content) {
  const h = require('crypto').createHash('sha1').update(String(content)).digest('hex').slice(0, 12);
  const old = lastmodOld[key];
  return (lastmodNew[key] = old && old.h === h ? old : { h, d: TODAY }).d;
}

// ---------------------------------------------------------------- help content
const ctx = { globalThis: {} }; ctx.window = ctx.globalThis; vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(SRC, 'js', 'help-content.js'), 'utf8'), ctx);
const { HELP_CATEGORIES, HELP_ARTICLES, helpVariant } = ctx.window.RS;
const docs = HELP_ARTICLES.filter((a) => a.only !== 'desktop').map((a) => Object.assign({}, a, { body: helpVariant(a.body, 'web') }));
const docById = Object.fromEntries(docs.map((a) => [a.id, a]));

// ---------------------------------------------------------------- markdown
const brokenLinks = [];
function inline(s, where) {
  const codes = [];
  let t = esc(s).replace(/`([^`]+)`/g, (_, c) => { codes.push(c); return `\u0000${codes.length - 1}\u0000`; });
  t = t
    .replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+&quot;([^&]*)&quot;)?\)/g, (_, alt, src, cap) => `<figure><img src="${src}" alt="${alt}" loading="lazy" decoding="async">${cap ? `<figcaption>${cap}</figcaption>` : ''}</figure>`)
    .replace(/\[\[([\w-]+)\|([^\]]+)\]\]/g, (_, id, text) => {
      if (!docById[id]) { brokenLinks.push(`${where} → docs/${id}`); return text; }
      return `<a href="/docs/${id}/">${text}</a>`;
    })
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, text, href) => `<a href="${href}"${/^https?:/.test(href) ? ' rel="noopener" target="_blank"' : ''}>${text}</a>`)
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[\s(])\*([^*\s][^*]*)\*(?=[\s).,;:!?]|$)/g, '$1<em>$2</em>');
  return t.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codes[+i]}</code>`);
}
function markdown(src, where = '') {
  const out = [];
  let para = [];
  let list = null; // {tag, items:[{text, sub:[]}]}
  const flushPara = () => { if (para.length) { out.push(`<p>${inline(para.join(' '), where)}</p>`); para = []; } };
  const flushList = () => {
    if (!list) return;
    out.push(`<${list.tag}>` + list.items.map((i) => `<li>${inline(i.text, where)}${i.sub.length ? '<ul>' + i.sub.map((x) => `<li>${inline(x, where)}</li>`).join('') + '</ul>' : ''}</li>`).join('') + `</${list.tag}>`);
    list = null;
  };
  for (const raw of src.split('\n')) {
    const line = raw.trim();
    let m;
    if (!line) { flushPara(); flushList(); continue; }
    if ((m = line.match(/^(#{2,3}) (.*)$/))) { flushPara(); flushList(); out.push(m[1].length === 2 ? `<h2 id="${slug(m[2])}">${inline(m[2], where)}</h2>` : `<h3>${inline(m[2], where)}</h3>`); continue; }
    if (/^\s{2,}[-*] /.test(raw) && list && list.items.length) { list.items[list.items.length - 1].sub.push(line.replace(/^[-*] /, '')); continue; }
    if ((m = line.match(/^- (.*)$/))) { flushPara(); if (!list || list.tag !== 'ul') { flushList(); list = { tag: 'ul', items: [] }; } list.items.push({ text: m[1], sub: [] }); continue; }
    if ((m = line.match(/^\d+\. (.*)$/))) { flushPara(); if (!list || list.tag !== 'ol') { flushList(); list = { tag: 'ol', items: [] }; } list.items.push({ text: m[1], sub: [] }); continue; }
    if ((m = line.match(/^> (.*)$/))) { flushPara(); flushList(); out.push(`<aside class="tip">${inline(m[1], where)}</aside>`); continue; }
    if (/^!\[/.test(line)) { flushPara(); flushList(); out.push(inline(line, where)); continue; }
    flushList();
    para.push(line);
  }
  flushPara(); flushList();
  return out.join('\n');
}
const plain = (s) => s.replace(/\{\{[^}]*\}\}/g, '').replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[\[[\w-]+\|([^\]]+)\]\]/g, '$1').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/\*\*|`|^#+ |^> /gm, '').replace(/\s+/g, ' ').trim();
const describe = (body, max = 155) => { const p = plain(body); return p.length <= max ? p : p.slice(0, p.lastIndexOf(' ', max - 1)) + '…'; };

function readMd(dir) {
  const d = path.join(CONTENT, dir);
  if (!fs.existsSync(d)) return [];
  return fs.readdirSync(d).filter((f) => f.endsWith('.md')).map((f) => {
    const raw = fs.readFileSync(path.join(d, f), 'utf8');
    const m = raw.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
    if (!m) throw new Error(`${dir}/${f}: missing front matter`);
    const meta = Object.fromEntries(m[1].split('\n').filter(Boolean).map((l) => { const i = l.indexOf(':'); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }));
    for (const k of ['title', 'description']) if (!meta[k]) throw new Error(`${dir}/${f}: missing ${k}`);
    return Object.assign({ slug: f.replace(/\.md$/, ''), body: m[2] }, meta);
  }).sort((a, b) => (b.date || '').localeCompare(a.date || '') || (+a.order || 0) - (+b.order || 0));
}
const pages = Object.fromEntries(readMd('pages').map((p) => [p.slug, p]));


// ---------------------------------------------------------------- write helpers
const written = [];
function write(urlPath, html, { priority = 0.6, lastmod, sitemap = true } = {}) {
  const file = urlPath.endsWith('/') ? path.join(SRC, urlPath, 'index.html') : path.join(SRC, urlPath);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, html);
  if (!lastmod && sitemap) lastmod = changedOn(urlPath, (html.match(/<main id="main">([\s\S]*?)<\/main>/) || [, html])[1]);
  if (sitemap) written.push({ loc: ORIGIN + urlPath, lastmod, priority });
}
for (const d of [...GENERATED, ...REMOVED]) fs.rmSync(path.join(SRC, d), { recursive: true, force: true });

// ---------------------------------------------------------------- docs
const cats = HELP_CATEGORIES.filter((c) => docs.some((a) => a.cat === c));
const docsNav = (cur) => `<nav class="docs-nav" aria-label="Documentation">${cats.map((c) => `<h4>${esc(c)}</h4>` + docs.filter((a) => a.cat === c).map((a) => `<a href="/docs/${a.id}/"${a.id === cur ? ' aria-current="page"' : ''}>${esc(a.title)}</a>`).join('')).join('')}</nav>`;
const ordered = cats.flatMap((c) => docs.filter((a) => a.cat === c));
ordered.forEach((a, i) => {
  const prev = ordered[i - 1], next = ordered[i + 1];
  const p = `/docs/${a.id}/`;
  const bc = [['Docs', '/docs/'], [a.cat, '/docs/#' + slug(a.cat)], [a.title, p]];
  const body = `<div class="wrap docs">
${docsNav(a.id)}
<article class="prose">
${crumbHtml(bc)}
<h1>${esc(a.title)}</h1>
${markdown(a.body, 'docs/' + a.id)}
<p class="keys-note">Shortcuts show the Mac keys: on Windows and Linux use <code>Ctrl</code> for <code>⌘</code> and <code>Alt</code> for <code>⌥</code>.</p>
<nav class="pager">${prev ? `<a href="/docs/${prev.id}/">← ${esc(prev.title)}</a>` : '<span></span>'}${next ? `<a href="/docs/${next.id}/">${esc(next.title)} →</a>` : ''}</nav>
${cta}
</article>
</div>`;
  const modified = changedOn(p, a.title + '\n' + a.body);
  const ld = [crumbs(bc), { '@context': 'https://schema.org', '@type': 'TechArticle', headline: a.title, description: describe(a.body), url: ORIGIN + p, dateModified: modified, author: PERSON || PUBLISHER, publisher: PUBLISHER }];
  if (a.id === 'faq') { const f = faqLd(markdown(a.body, 'docs/' + a.id), true); if (f) ld.push(f); }
  write(p, layout({ title: a.title, description: describe(a.body), urlPath: p, body, section: '/docs/', jsonld: ld }), { priority: 0.5, lastmod: modified });
});
write('/docs/', layout({
  title: 'Reelsmith Documentation', description: 'Everything about editing in Reelsmith: importing, the timeline, titles, effects, color, audio, captions and exporting.',
  urlPath: '/docs/', section: '/docs/',
  body: `<div class="wrap narrow"><h1>Documentation</h1><p class="lead">How every part of Reelsmith works. New here? Start with <a href="/docs/first-edit/">Your first edit in 5 minutes</a>.</p>
${cats.map((c) => `<section class="doc-cat" id="${slug(c)}"><h2>${esc(c)}</h2><ul class="doc-list">${docs.filter((a) => a.cat === c).map((a) => `<li><a href="/docs/${a.id}/">${esc(a.title)}</a><span>${esc(describe(a.body, 110))}</span></li>`).join('')}</ul></section>`).join('\n')}
${cta}</div>`,
}), { priority: 0.7 });


// ---------------------------------------------------------------- article helpers (SEO)
// Image size from the file header (JPEG, PNG, WebP), so <img> gets width/height and the page does not jump.
const sizeCache = {};
function imgSize(src) {
  if (!src || !src.startsWith('/')) return null;
  if (src in sizeCache) return sizeCache[src];
  let r = null;
  try {
    const b = fs.readFileSync(path.join(SRC, src.split('?')[0]));
    if (b[0] === 0x89 && b[1] === 0x50) r = [b.readUInt32BE(16), b.readUInt32BE(20)];
    else if (b[0] === 0xff && b[1] === 0xd8) {
      for (let i = 2; i < b.length - 9;) {
        if (b[i] !== 0xff) { i++; continue; }
        const m = b[i + 1], len = b.readUInt16BE(i + 2);
        if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) { r = [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)]; break; }
        i += 2 + len;
      }
    } else if (b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') {
      const k = b.toString('ascii', 12, 16);
      if (k === 'VP8X') r = [1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3)];
      else if (k === 'VP8 ') r = [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
      else if (k === 'VP8L') { const n = b.readUInt32LE(21); r = [1 + (n & 0x3fff), 1 + ((n >> 14) & 0x3fff)]; }
    }
  } catch {}
  return (sizeCache[src] = r);
}

// ---------------------------------------------------------------- tools (content/tools/*.md): one page per task
// Each page opens the editor with a task guide: /?tool=<id> (see W.TOOLS in src/js/web.js).
const tools = readMd('tools').sort((a, b) => (+a.order || 99) - (+b.order || 99));
const toolIds = new Set((fs.readFileSync(path.join(SRC, 'js', 'web.js'), 'utf8').match(/W\.TOOLS = \{([\s\S]*?)\n  \};/) || ['', ''])[1].match(/^\s{4}([\w-]+): \{/gm)?.map((x) => x.trim().replace(/: \{$/, '')) || []);
for (const t of tools) {
  if (!toolIds.has(t.tool)) throw new Error(`content/tools/${t.slug}.md: tool "${t.tool}" is not in W.TOOLS (src/js/web.js)`);
  const p = `/tools/${t.slug}/`;
  const bc = [['Tools', '/tools/'], [t.title, p]];
  const open = `<p class="hero-cta"><a class="btn big" href="/?tool=${t.tool}">Open the tool — free</a></p>`;
  const others = tools.filter((x) => x !== t).slice(0, 6);
  const toolHtml = enhanceHtml(markdown(t.body, p));
  const body = `<div class="wrap narrow"><article class="prose">
${crumbHtml(bc)}
<h1>${esc(t.title)}</h1>
<p class="lead">${inline(t.description)}</p>
${open}
${t.image ? `<figure class="hero-img"><img src="${esc(t.image)}" alt="${esc(t.imageAlt || t.title)}"${sizeAttr(t.image)} fetchpriority="high"></figure>` : ''}
${toolHtml}
${cta}
<section class="related"><h2>More free tools</h2><ul>${others.map((x) => `<li><a href="/tools/${x.slug}/">${esc(x.title)}</a></li>`).join('')}</ul></section>
</article></div>`;
  const ld = { '@context': 'https://schema.org', '@type': 'WebApplication', name: `${t.title} — Reelsmith`, url: ORIGIN + p, description: t.description, applicationCategory: 'MultimediaApplication', operatingSystem: 'Web browser', isAccessibleForFree: true, offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' }, image: ORIGIN + (t.image || '/assets/og.jpg'), creator: MAKER };
  const extra = [howToLd(toolHtml, { name: t.title, description: t.description, url: ORIGIN + p, image: t.image && ORIGIN + t.image, olUnder: /^how to/i }), faqLd(toolHtml)].filter(Boolean);
  write(p, layout({ title: t.metaTitle || t.title, description: t.description, urlPath: p, body, section: '/tools/', image: t.image, jsonld: [crumbs(bc), ld, ...extra] }), { priority: 0.8 });
}
write('/tools/', layout({ title: 'Free Online Video Tools', description: 'Free online video tools that run in your browser: add subtitles, trim, merge, crop, resize, rotate, compress, speed up, reverse and more. Nothing is uploaded.', urlPath: '/tools/', section: '/tools/', jsonld: [itemList('Free Online Video Tools', tools, '/tools/')],
  body: `<div class="wrap"><h1>Free online video tools</h1><p class="lead">Quick jobs, done in your browser. Each tool opens the full editor with a short guide — your files are never uploaded.</p><div class="cards">${tools.map((t) => `<a class="card" href="/tools/${t.slug}/"><h2>${esc(t.title)}</h2><p>${esc(t.description)}</p></a>`).join('')}</div>${cta}</div>` }), { priority: 0.9 });

// ---------------------------------------------------------------- simple pages + features
for (const id of ['about', 'privacy', 'terms']) {
  const pg = pages[id];
  if (!pg) throw new Error('content/pages/' + id + '.md missing');
  const p = `/${id}/`;
  const jsonld = id !== 'about' ? [] : [{ '@context': 'https://schema.org', '@type': 'AboutPage', name: pg.title, description: pg.description, url: ORIGIN + p, mainEntity: ORG,
    about: { '@type': 'SoftwareApplication', name: 'Reelsmith', url: ORIGIN + '/', applicationCategory: 'MultimediaApplication', operatingSystem: 'Web browser', isAccessibleForFree: true, offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' }, creator: MAKER } }];
  write(p, layout({ title: pg.title, description: pg.description, urlPath: p, jsonld, body: `<div class="wrap narrow"><article class="prose"><h1>${esc(pg.title)}</h1>${pg.updated ? `<p class="meta">Last updated ${fmtDate(pg.updated)}</p>` : ''}${markdown(pg.body, p)}</article></div>` }), { priority: 0.3, lastmod: pg.updated || undefined });
}
// Contact page: a form posting to /api/contact (worker/index.js → Brevo), with src/contact.js.
{
  const p = '/contact/';
  const opt = [['general', 'General question'], ['business', 'Business or partnership'], ['press', 'Press'], ['privacy', 'Privacy request'], ['other', 'Other']];
  const body = `<div class="wrap narrow"><article class="prose">
<h1>Contact Reelsmith</h1>
<p class="lead">Questions, ideas or partnership requests — write to us and we reply by email, usually within two working days.</p>
<ul class="contact-alt"><li><strong>Found a bug?</strong> <a href="/?report=bug">Report it from the editor</a> — it adds the technical details we need.</li><li><strong>Want a feature?</strong> <a href="/?report=feature">Request a feature</a>.</li><li><strong>How do I…?</strong> Try the <a href="/docs/faq/">FAQ</a>, <a href="/tutorials/">tutorials</a> and <a href="/docs/">documentation</a>.</li></ul>
<form class="contact-form" id="contact-form" novalidate>
  <div class="cf-row"><label for="cf-name">Your name</label><input id="cf-name" name="name" autocomplete="name" maxlength="100" required></div>
  <div class="cf-row"><label for="cf-email">Your email</label><input id="cf-email" name="email" type="email" autocomplete="email" maxlength="200" required></div>
  <div class="cf-row"><label for="cf-topic">Topic</label><select id="cf-topic" name="topic">${opt.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></div>
  <div class="cf-row"><label for="cf-message">Message</label><textarea id="cf-message" name="message" rows="7" maxlength="5000" required></textarea></div>
  <div class="cf-hp" aria-hidden="true"><label for="cf-website">Website</label><input id="cf-website" name="website" tabindex="-1" autocomplete="off"></div>
  <p class="small">We use your email only to answer you. Messages are delivered by our email provider, Brevo — see the <a href="/privacy/">Privacy Policy</a>.</p>
  <p class="cf-status" role="status" aria-live="polite"></p>
  <button class="btn big" type="submit">Send message</button>
</form>
<p class="small">Prefer email? Write to <a href="mailto:reelsmith.vdo@gmail.com">reelsmith.vdo@gmail.com</a>.</p>
</article></div>
<script src="/contact.js" defer></script>`;
  const ld = { '@context': 'https://schema.org', '@type': 'ContactPage', name: 'Contact Reelsmith', url: ORIGIN + p, mainEntity: { '@type': 'Organization', name: 'Reelsmith', url: ORIGIN + '/', email: 'reelsmith.vdo@gmail.com', contactPoint: { '@type': 'ContactPoint', contactType: 'customer support', email: 'reelsmith.vdo@gmail.com', availableLanguage: ['English'] } } };
  write(p, layout({ title: 'Contact', section: '/contact/', description: 'Contact the Reelsmith team: questions, feedback, business and press. Write to us with the form or by email and we reply within two working days.', urlPath: p, body, jsonld: [ld] }), { priority: 0.4 });
}
const feat = pages.features;
if (!feat) throw new Error('content/pages/features.md missing');
write('/features/', layout({
  title: feat.title, description: feat.description, urlPath: '/features/', section: '/features/',
  jsonld: [{ '@context': 'https://schema.org', '@type': 'SoftwareApplication', name: 'Reelsmith', applicationCategory: 'MultimediaApplication', operatingSystem: 'Web browser (Chrome, Edge, Safari, Firefox)', url: ORIGIN + '/', description: feat.description, image: ORIGIN + '/assets/og.jpg', isAccessibleForFree: true, offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' }, creator: MAKER },
    { '@context': 'https://schema.org', '@type': 'WebSite', name: 'Reelsmith', url: ORIGIN + '/' },
    { '@context': 'https://schema.org', ...ORG }],
  body: `<section class="hero"><div class="wrap">
<h1>${esc(feat.headline || feat.title)}</h1>
<p class="lead">${inline(feat.subhead || feat.description)}</p>
<p class="hero-cta"><a class="btn big" href="/">Open the editor — it’s free</a><a class="btn ghost big" href="/tutorials/">See tutorials</a></p>
<p class="small">No download, no account, no watermark. Works in Chrome, Edge, Safari and Firefox.</p>
${feat.hero ? `<img class="hero-shot" src="${feat.hero}" alt="The Reelsmith editor with a timeline, program monitor and effect controls" width="1500" height="920">` : ''}
</div></section>
<div class="wrap features prose wide">${markdown(feat.body, '/features/')}</div>
<div class="wrap">${cta}</div>`,
}), { priority: 1.0 });

write('/404.html', layout({ title: 'Page not found', description: 'This page does not exist.', urlPath: '/404.html', body: `<div class="wrap narrow"><h1>Page not found</h1><p class="lead">That page doesn’t exist (any more). Try the <a href="/docs/">documentation</a>, the <a href="/tutorials/">tutorials</a>, or <a href="/">open the editor</a>.</p></div>` }).replace('<link rel="canonical" href="https://reelsmithapp.com/404.html">', '<meta name="robots" content="noindex">'), { sitemap: false });

// ---------------------------------------------------------------- sitemap + robots
const homeIntro = (fs.readFileSync(path.join(SRC, 'index.html'), 'utf8').match(/<div id="intro"[\s\S]*?\n  <\/div>\n/) || [''])[0].replace(/\?v=[0-9a-f]+/g, '');
const all = [{ loc: ORIGIN + '/', lastmod: changedOn('/', homeIntro), priority: 1.0 }, ...written];
fs.writeFileSync(path.join(SRC, 'robots.txt'), `User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /admin\n\nSitemap: ${ORIGIN}/sitemap.xml\n`);
fs.writeFileSync(path.join(SRC, INDEXNOW_KEY + '.txt'), INDEXNOW_KEY);
for (const k of Object.keys(lastmodOld)) if (!lastmodNew[k] && !k.startsWith('/')) lastmodNew[k] = lastmodOld[k];
const sortedLastmod = Object.fromEntries(Object.keys(lastmodNew).sort().map((k) => [k, lastmodNew[k]]));
if (JSON.stringify(sortedLastmod) !== JSON.stringify(lastmodOld)) fs.writeFileSync(LASTMOD_FILE, JSON.stringify(sortedLastmod, null, 1) + '\n');

// ---------------------------------------------------------------- llms.txt (https://llmstxt.org): a plain-text map for AI answer engines
const llms = {};
{
  const li = llmsLine;
  llms.head = `# Reelsmith

> Reelsmith (${ORIGIN}/) is a free online video editor that runs entirely in the web browser. Editing, auto captions and export happen on the user's own device — videos are never uploaded. No sign-up, no watermark, no time limit. It works in Chrome, Edge, Safari and Firefox on computers, tablets and phones.

Key facts:
- Price: free (paid for by ads on the website pages, never inside the editor).
- Privacy: media files stay on the user's computer; nothing is uploaded to a server.
- Features: multi-track timeline, titles and animated text, transitions, effects, color correction, keyframes, masks, audio tools (background noise reduction, auto ducking, noise gate, de-hum, sound effects), automatic captions (Whisper speech-to-text running locally), export to MP4, WebM, GIF, M4A and WAV.
- No AI features apart from local speech-to-text for captions and on-device noise-removal models (RNNoise, DeepFilterNet 3) for Clean Up Audio (Noise Reduction).
- Made by Algo Matryx (https://algomatryx.com/). Contact: reelsmith.vdo@gmail.com, ${ORIGIN}/contact/

## Main pages
${li('Open the editor', '/', 'the editor itself (homepage)')}
${li('Features', '/features/', feat.description)}
${li('About Reelsmith', '/about/', pages.about.description)}
${li('Troubleshooting and FAQ', '/docs/faq/', 'answers to common problems')}

## Free online video tools
${tools.map((t) => li(t.title, `/tools/${t.slug}/`, t.description)).join('\n')}

`;
  // (the Worker adds "## Tutorials" and "## Blog" here, from the database)
  llms.tail = `## Documentation
${ordered.map((a) => li(a.title, `/docs/${a.id}/`, describe(a.body, 140))).join('\n')}

## Optional
${li('Privacy Policy', '/privacy/')}
${li('Terms of Use', '/terms/')}
${li('Sitemap', '/sitemap.xml')}
`;
}

// ---------------------------------------------------------------- search index (src/search.js)
// Small JSON list of every page worth finding. "k" = extra words to match (headings, opening text) that aren't shown.
const search = {};
{
  const mdH2 = (md) => [...String(md).matchAll(/^##+ (.*)$/gm)].map((m) => plain(m[1])).join(' ');
  const e = searchEntry;
  search.before = [
    e('Page', 'Open the editor', 'Start editing in your browser — free, nothing uploaded', '/', 'home app start new project online video editor'),
    e('Page', 'Features', feat.description, '/features/', 'what can it do overview'),
    e('Page', 'Free online video tools', 'All quick tools: subtitles, trim, merge, crop, resize, compress…', '/tools/', 'tools list'),
    e('Page', 'Tutorials', 'Step-by-step guides', '/tutorials/', 'how to guides learn'),
    e('Page', 'Documentation', 'How every part of Reelsmith works', '/docs/', 'help manual docs'),
    e('Page', 'Blog', 'News and editing tips', '/blog/', 'articles posts news'),
    e('Page', 'Contact', 'Questions, partnerships, press — we reply by email', '/contact/', 'email support help get in touch message business press'),
    e('Page', 'Report a bug', 'Something broken? Send a report from the editor', '/?report=bug', 'problem error crash issue not working'),
    e('Page', 'Request a feature', 'Tell us what to build next', '/?report=feature', 'idea suggestion wish'),
    e('Page', 'About Reelsmith', pages.about.description, '/about/', 'who company team algo matryx'),
    e('Page', 'Privacy Policy', 'How Reelsmith handles your data', '/privacy/', 'gdpr cookies data analytics ads'),
    e('Page', 'Terms of Use', 'Terms for using Reelsmith', '/terms/', 'legal terms conditions'),
    ...tools.map((t) => e('Tool', t.title, t.description, `/tools/${t.slug}/`, mdH2(t.body) + ' ' + (t.metaTitle || ''))),
  ];
  // (the Worker puts the tutorials and blog posts here, from the database)
  search.after = [
    ...ordered.map((a) => e('Docs', a.title, describe(a.body.replace(/^\s*\d+\. /gm, ''), 140), `/docs/${a.id}/`, a.cat + ' ' + mdH2(a.body) + ' ' + cut(plain(a.body), 300))),
  ];
}

// ---------------------------------------------------------------- AdSense: ads.txt + editor homepage meta/CSP
{
  const adsTxt = path.join(SRC, 'ads.txt');
  if (ADSENSE) fs.writeFileSync(adsTxt, `google.com, ${ADSENSE.replace(/^ca-/, '')}, DIRECT, f08c47fec0942fa0\n`);
  else fs.rmSync(adsTxt, { force: true });
  const f = path.join(SRC, 'index.html');
  let html = fs.readFileSync(f, 'utf8').replace(/\n *<meta name="google-adsense-account" content="[^"]*">/, '');
  if (ADSENSE) html = html.replace(/(<meta http-equiv="Content-Security-Policy"[^>]*>)/, `$1\n  <meta name="google-adsense-account" content="${ADSENSE}">`);
  // The editor page's CSP lives in src/index.html: add (or remove) the ad hosts from the base policy kept there.
  html = html.replace(/<meta http-equiv="Content-Security-Policy" content="([^"]*)">/, (m, c) => {
    const base = c.replace(/ https:(?=;|$)/, '').replace(/; frame-src [^;]*/, '').replace(/ https:\/\/(pagead2|\*)\.googlesyndication\.com| https:\/\/\*\.google\.com| https:\/\/\*\.doubleclick\.net| https:\/\/\*\.gstatic\.com| https:\/\/\*\.adtrafficquality\.google| https:\/\/fundingchoicesmessages\.google\.com/g, '');
    if (!ADSENSE) return `<meta http-equiv="Content-Security-Policy" content="${base}">`;
    return `<meta http-equiv="Content-Security-Policy" content="${base.replace(/script-src ([^;]+)/, (x) => x + ADS_CSP.script).replace(/connect-src ([^;]+)/, (x) => x + ADS_CSP.connect).replace(/img-src ([^;]+)/, 'img-src $1 https:') + '; frame-src' + ADS_CSP.frame}">`;
  });
  fs.writeFileSync(f, html);
}

// ---------------------------------------------------------------- checks
const exists = (href) => {
  const clean = href.split('#')[0].split('?')[0];
  if (!clean || clean === '/') return true;
  if (/^\/(blog|tutorials)\/|^\/assets\/blog\/|^\/(sitemap\.xml|llms\.txt|search-index\.json)$/.test(clean)) return true; // served by the Worker from D1
  const f = path.join(SRC, clean);
  return fs.existsSync(clean.endsWith('/') ? path.join(f, 'index.html') : f);
};
const bad = [];
const walk = (d) => { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) walk(p); else if (f.endsWith('.html')) for (const m of fs.readFileSync(p, 'utf8').matchAll(/(?:href|src)="(\/[^"]*)"/g)) if (!exists(m[1])) bad.push(path.relative(SRC, p) + ' → ' + m[1]); } };
for (const d of GENERATED) walk(path.join(SRC, d));
walk(SRC === '' ? '.' : path.join(SRC)); // also 404.html at the root (index.html links are app-relative)
const uniq = [...new Set(bad.filter((b) => !b.startsWith('index.html')))];
if (brokenLinks.length || uniq.length) { console.error('Broken links:\n  ' + [...brokenLinks, ...uniq].join('\n  ')); process.exit(1); }
// Fingerprint the editor's scripts and styles so visitors always get the newest version.
{ const st = require('./stamp-assets'); fs.writeFileSync(path.join(SRC, 'index.html'), st.stamped()); }
// ---------------------------------------------------------------- data for the website Worker (worker/site.js)
{
  // Sizes of the site's own images, so <img> in posts gets width/height (D1 images carry their own).
  const sizes = {};
  const walkImg = (d) => { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) walkImg(p); else if (/\.(jpe?g|png|webp)$/i.test(f)) { const u = '/' + path.relative(SRC, p).split(path.sep).join('/'); const s = imgSize(u); if (s) sizes[u] = s; } } };
  walkImg(path.join(SRC, 'assets'));
  const data = { SITE, sitemap: all, llms, search, sizes };
  const code = ['site/render.js', 'worker/site.js'].map((f) => (fs.existsSync(path.join(ROOT, f)) ? fs.readFileSync(path.join(ROOT, f), 'utf8') : '')).join('');
  data.build = require('crypto').createHash('sha1').update(JSON.stringify(data) + code).digest('hex').slice(0, 10); // part of the Worker's cache key
  fs.writeFileSync(DATA_FILE, JSON.stringify(data));
}
console.log(`Website built: ${docs.length} docs, ${tools.length} tool pages, ${all.length} static URLs (blog and tutorials come from D1)`);
