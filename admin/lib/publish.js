// Publishing: the website renders the blog and tutorials straight from this database (worker/site.js in the
// website Worker), so a saved post is live at once and nothing is written to GitHub. What is left to do after a
// change to the live posts — a post published, updated, unpublished or deleted, a scheduled post's time reached
// (the hourly scheduler) — is telling others: Google (sitemap), IndexNow (Bing & co.) and the Facebook Page.
import crypto from 'crypto';
import { getSettings, setSettings } from './db.js';
import { effectiveStatus, allPosts } from './posts.js';
import { submitSitemap } from './google.js';
import { changedUrls, submitIndexNow } from './indexnow.js';
import { shareNewPosts } from './facebook.js';

// A fingerprint of what the website shows: the live posts and when each last changed.
async function liveSignature() {
  const posts = (await allPosts()).filter((p) => effectiveStatus(p) === 'published');
  const sig = crypto.createHash('sha1').update(posts.map((p) => `${p.section}/${p.slug}@${+new Date(p.updatedAt)}`).sort().join('\n')).digest('hex').slice(0, 16);
  return { sig, count: posts.length };
}

// After a change to the live posts, Google is told the sitemap changed — a few minutes later, so several quick
// edits make one ping. The hourly scheduler (and any later publish) does it; settings.site.sitemapPending holds
// the time of the change until then.
const SITEMAP_DELAY = 3 * 60 * 1000;
export async function maybeSubmitSitemap() {
  const site = await getSettings();
  const since = site && site.sitemapPending;
  if (!since || Date.now() - new Date(since).getTime() < SITEMAP_DELAY) return null;
  let r;
  try { r = await submitSitemap(); } catch (e) { r = { ok: false, error: e.message }; }
  const $set = { lastSitemapSubmit: { at: new Date(), ok: r.ok, error: r.error || '' } };
  // IndexNow (Bing & co.): the pages changed since the last successful IndexNow submission.
  let n;
  try {
    const last = site.lastIndexNow && site.lastIndexNow.ok ? new Date(site.lastIndexNow.at).toISOString().slice(0, 10) : '';
    n = await submitIndexNow(await changedUrls(last));
  } catch (e) { n = { ok: false, count: 0, error: e.message }; }
  $set.lastIndexNow = n.ok ? { at: new Date(), ok: true, count: n.count } : { ...(site.lastIndexNow || {}), ok: !!(site.lastIndexNow && site.lastIndexNow.ok), error: n.error, failedAt: new Date() };
  await setSettings(r.ok ? { ...$set, sitemapPending: undefined } : $set);
  r.indexNow = n;
  return r;
}

export async function publishSite() {
  const site = (await getSettings()) || {};
  const { sig, count } = await liveSignature();
  const changed = sig !== site.liveSignature;
  const result = { mode: 'd1', posts: count, ok: true, changed, log: changed ? 'The website shows the change now (pages are served from the database).' : 'Nothing changed — the website is up to date.' };
  const $set = { lastPublish: { at: new Date(), posts: count, ok: true, mode: 'd1', log: result.log }, liveSignature: sig };
  if (changed) $set.sitemapPending = site.sitemapPending || new Date();
  await setSettings($set);
  const s = await maybeSubmitSitemap();
  if (s) { result.sitemap = s.ok ? 'submitted to Google' : 'Google: ' + s.error; if (s.indexNow) result.indexNow = s.indexNow.ok ? `${s.indexNow.count} URLs sent to IndexNow` : s.indexNow.error; }
  // Facebook: share posts that went live (admin/lib/facebook.js decides when, at most 2 a day).
  try { const f = await shareNewPosts(); if (f) result.facebook = f; } catch (e) { result.facebook = { error: e.message }; }
  return result;
}
