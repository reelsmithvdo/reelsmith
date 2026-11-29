// Send pages to IndexNow (Bing, Yandex…) by hand — e.g. after pushing docs or tool-page changes, which don't go
// through the admin's publish. The admin sends changed pages automatically after each publish (lib/publish.js).
//   node scripts/indexnow.mjs                 pages changed today (sitemap lastmod)
//   node scripts/indexnow.mjs --since 2026-11-20
//   node scripts/indexnow.mjs --all           every URL in the live sitemap
import { changedUrls, submitIndexNow } from '../lib/indexnow.js';
const a = process.argv.slice(2);
const since = a.includes('--all') ? '' : a.includes('--since') ? a[a.indexOf('--since') + 1] : new Date().toISOString().slice(0, 10);
const urls = await changedUrls(since);
console.log(`${urls.length} URLs${since ? ' changed since ' + since : ''}`);
console.log(await submitIndexNow(urls));
