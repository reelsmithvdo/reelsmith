// Page templates shared by the static build (scripts/build-site.js → docs, tools, pages) and the website
// Worker (worker/site.js → blog and tutorials rendered from the D1 database on request). No Node APIs here:
// it runs in both. createSite({ SITE, sizeOf }) — SITE = content/site.json, sizeOf(src) → [w, h] | null.
'use strict';
module.exports = function createSite({ SITE, sizeOf = () => null, srcsetOf = () => '' }) {
const ORIGIN = 'https://reelsmithapp.com';
const ADSENSE = (SITE.adsenseClient || '').trim();
// Hosts Google's ads need (AdSense code, ad frames, ad images from many advertisers, quality checks).
const ADS_CSP = { script: ' https://pagead2.googlesyndication.com https://*.googlesyndication.com https://*.google.com https://*.doubleclick.net https://*.gstatic.com https://*.adtrafficquality.google https://fundingchoicesmessages.google.com',
  frame: " 'self' https://*.googlesyndication.com https://*.doubleclick.net https://*.google.com https://*.adtrafficquality.google",
  connect: ' https://*.googlesyndication.com https://*.doubleclick.net https://*.google.com https://*.adtrafficquality.google https://fundingchoicesmessages.google.com' };
const csp = (base) => !ADSENSE ? base : base
  .replace(/script-src ([^;]+)/, (m) => m + ADS_CSP.script)
  .replace(/connect-src ([^;]+)/, (m) => m + ADS_CSP.connect)
  .replace(/img-src ([^;]+)/, 'img-src $1 https:')
  .replace(/object-src/, `frame-src${ADS_CSP.frame}; object-src`);
const adsMeta = ADSENSE ? `<meta name="google-adsense-account" content="${ADSENSE}">\n` : '';
// ---------------------------------------------------------------- AEO: author, organization, structured data
// Author of articles, tutorials and docs (content/site.json "author"): a visible byline + schema.org Person.
const AUTHOR = SITE.author && SITE.author.name ? SITE.author : null;
const PERSON = AUTHOR ? { '@type': 'Person', name: AUTHOR.name, jobTitle: AUTHOR.jobTitle || undefined, worksFor: AUTHOR.worksFor ? { '@type': 'Organization', ...AUTHOR.worksFor } : undefined, url: AUTHOR.url || undefined, image: AUTHOR.image ? 'https://reelsmithapp.com' + AUTHOR.image : undefined, sameAs: AUTHOR.sameAs && AUTHOR.sameAs.length ? AUTHOR.sameAs : undefined } : null;
const MAKER = { '@type': 'Organization', name: 'Algo Matryx', url: 'https://algomatryx.com/' };
const ORG = { '@type': 'Organization', name: 'Reelsmith', url: 'https://reelsmithapp.com/', logo: 'https://reelsmithapp.com/assets/brand/logo-mark-1024.png', email: 'reelsmith.vdo@gmail.com',
  sameAs: ['https://www.youtube.com/@ReelSmithVdo', 'https://www.facebook.com/reelsmithvdo/', 'https://www.reddit.com/user/reelsmithvdo/'], parentOrganization: MAKER };
const PUBLISHER = { '@type': 'Organization', name: 'Reelsmith', url: 'https://reelsmithapp.com/', logo: { '@type': 'ImageObject', url: 'https://reelsmithapp.com/assets/icon-256.png' } };
const textOf = (html) => String(html).replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&#x27;|&rsquo;/g, '’').replace(/\s+/g, ' ').replace(/ ([.,;:!?])/g, '$1').trim();
const clip = (t, n) => (t.length <= n ? t : t.slice(0, t.lastIndexOf(' ', n - 1)) + '…');
// FAQPage from the visible FAQ section: <h2>Frequently asked questions|FAQ|Questions</h2> then <h3>question</h3> + answer.
// whole = true: every <h2> of the page is a question (the docs FAQ page).
function faqLd(html, whole = false) {
  let qs = [];
  if (whole) qs = [...html.matchAll(/<h2[^>]*>([\s\S]*?)<\/h2>([\s\S]*?)(?=<h2|$)/g)];
  else {
    const m = html.match(/<h2[^>]*>\s*(?:frequently asked questions|faqs?|questions|common questions)\b[^<]*<\/h2>([\s\S]*?)(?=<h2|$)/i);
    if (m) qs = [...m[1].matchAll(/<h3[^>]*>([\s\S]*?)<\/h3>([\s\S]*?)(?=<h3|$)/g)];
  }
  const items = qs.map((q) => [textOf(q[1]), textOf(q[2])]).filter(([q, a]) => q && a);
  if (items.length < 2) return null;
  return { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: items.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: clip(a, 1000) } })) };
}
// HowTo from the visible steps: numbered <h2>s ("Step 1: …" — or "1. …" when numbered = true), else the first <ol>
// with 3+ items (under an <h2> matching olUnder, when given).
function howToLd(html, { name, description, url, image, numbered = false, olUnder = null }) {
  const re = numbered ? /^(?:step\s*\d+\s*[:.\-–]|\d+\.)\s*/i : /^step\s*\d+\s*[:.\-–]\s*/i;
  const secs = [...html.matchAll(/<h2 id="([^"]+)">([\s\S]*?)<\/h2>([\s\S]*?)(?=<h2|$)/g)];
  let steps = secs.filter((s) => re.test(textOf(s[2]))).map((s) => {
    const t = textOf(s[3]);
    return { '@type': 'HowToStep', name: textOf(s[2]).replace(re, ''), text: clip(t || textOf(s[2]), 500), url: url + '#' + s[1] };
  });
  if (steps.length < 3) {
    steps = [];
    for (const s of secs) {
      if (olUnder && !olUnder.test(textOf(s[2]))) continue;
      const ol = s[3].match(/<ol[^>]*>([\s\S]*?)<\/ol>/);
      const lis = ol ? [...ol[1].matchAll(/<li[^>]*>([\s\S]*?)<\/li>/g)].map((x) => textOf(x[1])).filter(Boolean) : [];
      if (lis.length >= 3) { steps = lis.map((t, i) => ({ '@type': 'HowToStep', position: i + 1, text: clip(t, 500), url: url + '#' + s[1] })); if (olUnder) name = textOf(s[2]); break; }
    }
  }
  if (steps.length < 3) return null;
  return { '@context': 'https://schema.org', '@type': 'HowTo', name, description, url, image: image || undefined, step: steps };
}
const authorByline = () => (AUTHOR ? `By <a href="${esc(AUTHOR.url || '/about/')}" rel="author">${esc(AUTHOR.name)}</a>` : '');
const authorBox = () => (!AUTHOR ? '' : `<aside class="author-box" aria-label="About the author">${AUTHOR.image ? `<img src="${esc(AUTHOR.image)}" alt="${esc(AUTHOR.name)}" width="64" height="64" loading="lazy" decoding="async">` : ''}<div><strong>Written by ${AUTHOR.url ? `<a href="${esc(AUTHOR.url)}" rel="author">${esc(AUTHOR.name)}</a>` : esc(AUTHOR.name)}</strong>${AUTHOR.jobTitle ? `<span>${esc(AUTHOR.jobTitle)}${AUTHOR.worksFor ? ` at <a href="${esc(AUTHOR.worksFor.url)}" rel="noopener" target="_blank">${esc(AUTHOR.worksFor.name)}</a>, the team behind Reelsmith` : ''}</span>` : ''}${[AUTHOR.url, ...(AUTHOR.sameAs || [])].filter(Boolean).length ? `<span class="author-links">${[AUTHOR.url, ...(AUTHOR.sameAs || [])].filter(Boolean).map((u) => `<a href="${esc(u)}" rel="me noopener" target="_blank">${/linkedin\.com/.test(u) ? 'LinkedIn' : /github\.com/.test(u) ? 'GitHub' : esc(u.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, ''))}</a>`).join(' · ')}</span>` : ''}</div></aside>`);
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const slug = (s) => s.toLowerCase().replace(/<[^>]+>/g, '').replace(/[^a-z0-9 -]/g, '').trim().replace(/\s+/g, '-');
// ---------------------------------------------------------------- layout
// Site search (src/search.js): this button opens it; so do ⌘K / Ctrl+K and "/". Same markup in src/index.html's intro.
const SEARCH_BTN = '<button type="button" class="search-btn" data-search aria-label="Search the site" aria-keyshortcuts="Meta+K Control+K"><svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" stroke-width="2"/><path d="m20 20-3.5-3.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg><span>Search</span><kbd>⌘K</kbd></button>';
const NAV = [['Features', '/features/'], ['Tools', '/tools/'], ['Tutorials', '/tutorials/'], ['Docs', '/docs/'], ['Blog', '/blog/'], ['Contact', '/contact/']];
function layout({ title, description, urlPath, body, section, jsonld = [], ogType = 'website', image }) {
  const url = ORIGIN + urlPath;
  const fullTitle = urlPath === '/features/' ? title : `${title} | Reelsmith`;
  const ld = jsonld.map((o) => `<script type="application/ld+json">${JSON.stringify(o).replace(/</g, '\\u003c')}</script>`).join('\n');
  const img = ORIGIN + (image || '/assets/og.jpg');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${csp("default-src 'self'; img-src 'self' data: https://*.google-analytics.com https://*.googletagmanager.com; style-src 'self' 'unsafe-inline'; script-src 'self' https://www.googletagmanager.com; connect-src 'self' https://*.google-analytics.com https://*.analytics.google.com https://www.googletagmanager.com; object-src 'none'; base-uri 'self'")}">
${adsMeta}${ADSENSE ? '<meta name="rs-ads" content="auto">\n' : ''}
<title>${esc(fullTitle)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${url}">
<meta property="og:type" content="${ogType}">
<meta property="og:site_name" content="Reelsmith">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${img}">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/assets/brand/favicon.svg" type="image/svg+xml">
<link rel="icon" href="/assets/brand/favicon-32.png" sizes="32x32" type="image/png">
<link rel="apple-touch-icon" href="/assets/apple-touch-icon.png">
<link rel="manifest" href="/site.webmanifest">
<link rel="stylesheet" href="/site.css">
<script src="/consent.js" defer></script>
<script src="/search.js" defer></script>
${ld}
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header class="site-head">
  <div class="wrap">
    <a class="logo" href="/features/"><img src="/assets/icon-64.png" alt="" width="28" height="28">Reelsmith</a>
    <nav aria-label="Main">${NAV.map(([t, h]) => `<a href="${h}"${section === h ? ' aria-current="page"' : ''}>${t}</a>`).join('')}</nav>
    ${SEARCH_BTN}
    <a class="btn" href="/">Open Editor</a>
  </div>
</header>
<main id="main">
${body}
</main>
<footer class="site-foot">
  <div class="wrap cols">
    <div><a class="logo" href="/features/"><img src="/assets/icon-64.png" alt="" width="24" height="24">Reelsmith</a><p>Free video editor in your browser. Your files stay on your computer.</p></div>
    <div><h4>Product</h4><a href="/">Open Editor</a><a href="/features/">Features</a><a href="/docs/browser-edition/">Browser support</a></div>
    <div><h4>Learn</h4><a href="/tools/">Free tools</a><a href="/tutorials/">Tutorials</a><a href="/docs/">Documentation</a><a href="/docs/shortcuts/">Keyboard shortcuts</a><a href="/blog/">Blog</a></div>
    <div><h4>Follow</h4><a href="https://www.youtube.com/@ReelSmithVdo" target="_blank" rel="noopener">YouTube</a><a href="https://www.facebook.com/reelsmithvdo/" target="_blank" rel="noopener">Facebook</a><a href="https://www.reddit.com/user/reelsmithvdo/" target="_blank" rel="noopener">Reddit</a></div>
    <div><h4>Support</h4><a href="/contact/">Contact us</a><a href="/?report=bug">Report a bug</a><a href="/?report=feature">Request a feature</a><a href="/docs/faq/">FAQ</a></div>
    <div><h4>Reelsmith</h4><a href="/about/">About</a><a href="/privacy/">Privacy</a><a href="/terms/">Terms</a><a href="#" data-consent-settings>Cookie settings</a><a href="/contact/">Contact</a></div>
  </div>
  <div class="wrap fine"><span>© ${new Date().getFullYear()} Reelsmith</span><span class="credit">Made with <svg class="heart" viewBox="0 0 24 24" width="14" height="14" aria-label="love" role="img"><path fill="#e5484d" d="M12 21s-7.5-4.6-10-9.3C.4 8.6 2.3 4.5 6.2 4.5c2.2 0 3.6 1.2 4.4 2.4h2.8c.8-1.2 2.2-2.4 4.4-2.4 3.9 0 5.8 4.1 4.2 7.2C19.5 16.4 12 21 12 21z"/></svg> by <a href="https://algomatryx.com/" target="_blank" rel="noopener">Algo Matryx</a></span></div>
</footer>
</body>
</html>
`;
}
const crumbs = (items) => ({
  '@context': 'https://schema.org', '@type': 'BreadcrumbList',
  itemListElement: items.map(([name, p], i) => ({ '@type': 'ListItem', position: i + 1, name, item: ORIGIN + p })),
});
const crumbHtml = (items) => `<nav class="crumbs" aria-label="Breadcrumb">${items.map(([n, p], i) => (i < items.length - 1 ? `<a href="${p}">${esc(n)}</a><span>›</span>` : `<span aria-current="page">${esc(n)}</span>`)).join('')}</nav>`;
const cta = `<div class="cta"><div><strong>Try it now — free, no sign-up.</strong><span>Reelsmith runs in your browser. Your videos are never uploaded.</span></div><a class="btn" href="/">Open the editor</a></div>`;
const fmtDate = (d) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
const sizeAttr = (src) => { const d = sizeOf(src); return d ? ` width="${d[0]}" height="${d[1]}"` : ''; };
// Responsive WebP versions of images uploaded to the database (400–1280 px, made at upload), like algomatryx.com.
const ARTICLE_SIZES = '(min-width: 800px) 720px, 100vw';
const srcsetAttr = (src, sizes = ARTICLE_SIZES) => { const s = srcsetOf(src); return s ? ` srcset="${s}" sizes="${sizes}"` : ''; };
// Admin HTML: give every H2 an id (jump links), images their size, and lazy loading below the first one.
function enhanceHtml(html) {
  const used = new Set();
  let n = 0;
  return html
    .replace(/<h2>([\s\S]*?)<\/h2>/g, (m, t) => { let id = slug(t) || 'section'; while (used.has(id)) id += '-2'; used.add(id); return `<h2 id="${id}">${t}</h2>`; })
    .replace(/<h2 id="([^"]+)"/g, (m, id) => { used.add(id); return m; })
    .replace(/<img\b([^>]*)>/g, (m, at) => {
      n++;
      const src = (at.match(/\bsrc="([^"]+)"/) || [])[1];
      let out = at.replace(/\s*\/\s*$/, ''); // "<img … />" from the editor: attributes go before the slash
      if (!/\bwidth=/.test(out)) out += sizeAttr(src);
      if (!/\bsrcset=/.test(out)) out += srcsetAttr(src);
      if (!/\bloading=/.test(out)) out += ' loading="lazy"';
      if (!/\bdecoding=/.test(out)) out += ' decoding="async"';
      return `<img${out}>`;
    });
}
const tocHtml = (html) => {
  const hs = [...html.matchAll(/<h2 id="([^"]+)">([\s\S]*?)<\/h2>/g)];
  if (hs.length < 4) return '';
  return `<nav class="toc" aria-label="On this page"><strong>On this page</strong><ol>${hs.map((h) => `<li><a href="#${h[1]}">${h[2].replace(/<[^>]+>/g, '')}</a></li>`).join('')}</ol></nav>`;
};
// ---------------------------------------------------------------- tutorials and blog
// Up to three other guides: same category first, then the same section, then the rest.
function relatedHtml(kind, a, { tutorials, posts }) {
  const all = [...tutorials.map((x) => ['/tutorials/', x]), ...posts.map((x) => ['/blog/', x])].filter(([, x]) => x.slug !== a.slug);
  const score = ([b, x]) => (a.category && x.category === a.category ? 2 : 0) + ((b === '/tutorials/') === (kind === 'tutorial') ? 1 : 0);
  const pick = all.sort((p, q) => score(q) - score(p)).slice(0, 3);
  if (!pick.length) return '';
  return `<section class="related"><h2>Related guides</h2><ul>${pick.map(([b, x]) => `<li><a href="${b}${x.slug}/">${esc(x.title)}</a></li>`).join('')}</ul></section>`;
}
function articlePage(kind, a, lists) {
  const base = kind === 'tutorial' ? '/tutorials/' : '/blog/';
  const p = base + a.slug + '/';
  const bc = [[kind === 'tutorial' ? 'Tutorials' : 'Blog', base], [a.title, p]];
  const bodyHtml = enhanceHtml(a.html || ''); // posts are stored as clean HTML (admin, D1)
  const words = bodyHtml.replace(/<[^>]+>/g, ' ').split(/\s+/).filter(Boolean).length;
  const meta = [authorByline(), a.date ? `<time datetime="${a.date}">${fmtDate(a.date)}</time>` : '', a.categoryName ? esc(a.categoryName) : '', `${Math.max(1, Math.round(words / 220))} min read`].filter(Boolean).join(' · ');
  const body = `<div class="wrap narrow"><article class="prose">
${crumbHtml(bc)}
<h1>${esc(a.title)}</h1>
<p class="meta">${meta}</p>
<p class="lead">${esc(a.excerpt || a.description)}</p>
${a.image && !bodyHtml.includes(a.image) ? `<figure class="hero-img"><img src="${esc(a.image)}" alt="${esc(a.imageAlt || a.title)}"${sizeAttr(a.image)}${srcsetAttr(a.image)} fetchpriority="high"></figure>` : ''}
${tocHtml(bodyHtml)}
${bodyHtml}
${authorBox()}
${cta}
${relatedHtml(kind, a, lists)}
</article></div>`;
  const ld = { '@context': 'https://schema.org', '@type': kind === 'tutorial' ? 'TechArticle' : 'BlogPosting', headline: a.title, description: a.description, url: ORIGIN + p, image: ORIGIN + (a.image || '/assets/og.jpg'), datePublished: a.date, dateModified: a.updated || a.date, author: PERSON || PUBLISHER, publisher: PUBLISHER };
  if (a.keywords && a.keywords.length) ld.keywords = a.keywords.join(', ');
  // HowTo only for real how-to pages: tutorials, and blog posts titled "How to…" or with "Step N" headings.
  const isHowTo = kind === 'tutorial' || /^how to/i.test(a.title) || /<h2 id="[^"]+">\s*Step\s*\d/i.test(bodyHtml);
  const extra = [faqLd(bodyHtml), isHowTo && howToLd(bodyHtml, { name: a.title, description: a.description, url: ORIGIN + p, image: a.image && ORIGIN + a.image, numbered: kind === 'tutorial' })].filter(Boolean);
  return { path: p, lastmod: a.updated || a.date, html: layout({ title: a.metaTitle || a.title, description: a.description, urlPath: p, body, section: base, ogType: 'article', image: a.image, jsonld: [crumbs(bc), ld, ...extra] }) };
}
const itemList = (name, list, base) => ({ '@context': 'https://schema.org', '@type': 'CollectionPage', name, url: ORIGIN + base, mainEntity: { '@type': 'ItemList', itemListElement: list.map((a, i) => ({ '@type': 'ListItem', position: i + 1, url: ORIGIN + base + a.slug + '/', name: a.title })) } });
const cards = (list, base) => `<div class="cards">${list.map((a) => `<a class="card" href="${base}${a.slug}/">${a.image ? `<img src="${a.image}" alt=""${sizeAttr(a.image)}${srcsetAttr(a.image, '(min-width: 1000px) 330px, (min-width: 700px) 50vw, 100vw')} loading="lazy">` : ''}<h2>${esc(a.title)}</h2><p>${esc(a.description)}</p>${a.date && base === '/blog/' ? `<time datetime="${a.date}">${fmtDate(a.date)}</time>` : ''}</a>`).join('')}</div>`;

// The two list pages (/tutorials/, /blog/).
function listPage(kind, list) {
  if (kind === 'tutorial') return layout({ title: 'Video Editing Tutorials', description: 'Step-by-step tutorials for Reelsmith, the free online video editor: captions, background removal, vertical videos, text animation, audio and more.', urlPath: '/tutorials/', section: '/tutorials/', jsonld: [itemList('Video Editing Tutorials', list, '/tutorials/')], body: `<div class="wrap"><h1>Tutorials</h1><p class="lead">Step-by-step guides for the things people do most. Every tutorial works in the free browser editor.</p>${cards(list, '/tutorials/')}${cta}</div>` });
  return layout({ title: 'Reelsmith Blog', description: 'News, tips and behind-the-scenes from Reelsmith, the free video editor that runs in your browser.', urlPath: '/blog/', section: '/blog/', jsonld: [itemList('Reelsmith Blog', list, '/blog/')], body: `<div class="wrap"><h1>Blog</h1><p class="lead">News and editing tips.</p>${cards(list, '/blog/')}</div>` });
}
const sitemapXml = (urls) => `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `  <url><loc>${u.loc}</loc><lastmod>${u.lastmod}</lastmod><priority>${(+u.priority).toFixed(1)}</priority></url>`).join('\n')}\n</urlset>\n`;
const llmsLine = (title, href, desc) => `- [${title}](${ORIGIN}${href})${desc ? ': ' + String(desc).replace(/\s+/g, ' ').trim() : ''}`;
// Site search entries (src/search.js). k = extra words to match: category, keywords, headings.
const cut = (t, n) => (t.length <= n ? t : t.slice(0, t.lastIndexOf(' ', n)));
const searchEntry = (kind, title, desc, href, k = '') => ({ kind, title, desc: cut(desc || '', 140), href, k: cut(String(k).replace(/\s+/g, ' ').trim(), 600) });
const h2s = (html) => [...String(html).matchAll(/<h2[^>]*>([\s\S]*?)<\/h2>/g)].map((m) => m[1].replace(/<[^>]+>/g, '')).join(' ');
const postSearchEntry = (a) => searchEntry(a.section === 'tutorial' ? 'Tutorial' : 'Blog', a.title, a.excerpt || a.description, `/${a.section === 'tutorial' ? 'tutorials' : 'blog'}/${a.slug}/`, [a.categoryName, (a.keywords || []).join(' '), h2s(a.html)].filter(Boolean).join(' '));

return { ORIGIN, ADSENSE, ADS_CSP, csp, adsMeta, AUTHOR, PERSON, MAKER, ORG, PUBLISHER, textOf, clip, faqLd, howToLd, authorByline, authorBox, esc, slug,
  SEARCH_BTN, NAV, layout, crumbs, crumbHtml, cta, fmtDate, sizeAttr, enhanceHtml, tocHtml, relatedHtml, articlePage, itemList, cards, listPage,
  sitemapXml, llmsLine, cut, searchEntry, h2s, postSearchEntry };
};
