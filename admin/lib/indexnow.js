// IndexNow (https://www.indexnow.org): tells Bing (which ChatGPT Search and Copilot use), Yandex, Seznam and
// Naver at once that pages changed, so new posts are picked up within minutes. The key is public by design;
// the website serves it at /<key>.txt (written by scripts/build-site.js INDEXNOW_KEY — keep the two in sync).
// Called by publish.js maybeSubmitSitemap(), i.e. once the rebuilt site is live.
export const INDEXNOW_KEY = 'dd8a04526feefacd0ecbed90af6f4b4e';
const SITE = () => process.env.SITE_URL || 'https://reelsmithapp.com';

// URLs from the live sitemap whose <lastmod> is on or after `since` (YYYY-MM-DD); all of them when since is empty.
export async function changedUrls(since = '') {
  const r = await fetch(SITE() + '/sitemap.xml', { headers: { 'cache-control': 'no-cache' } });
  if (!r.ok) throw new Error('sitemap.xml: HTTP ' + r.status);
  const xml = await r.text();
  return [...xml.matchAll(/<url><loc>([^<]+)<\/loc><lastmod>([^<]+)<\/lastmod>/g)].filter((m) => !since || m[2] >= since).map((m) => m[1]);
}

export async function submitIndexNow(urls) {
  if (!urls.length) return { ok: true, count: 0 };
  const host = new URL(SITE()).host;
  const r = await fetch('https://api.indexnow.org/indexnow', {
    method: 'POST',
    headers: { 'content-type': 'application/json; charset=utf-8' },
    body: JSON.stringify({ host, key: INDEXNOW_KEY, keyLocation: `${SITE()}/${INDEXNOW_KEY}.txt`, urlList: urls.slice(0, 10000) }),
  });
  // 200 = submitted, 202 = accepted (key check pending). Anything else is an error.
  if (r.status === 200 || r.status === 202) return { ok: true, count: urls.length };
  return { ok: false, count: 0, error: `IndexNow HTTP ${r.status} ${(await r.text().catch(() => '')).slice(0, 200)}` };
}
