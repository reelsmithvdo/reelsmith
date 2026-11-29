// In-app Help Center and the website pages.
module.exports = {
  name: 'Help and website',
  tests: {
    'help center opens, searches and shows an article': async (t) => {
      await t.reset();
      await t.eval(`RS.cmd('help'); 0`); await t.sleep(300);
      t.ok(await t.eval('RS.help.isOpen()'));
      await t.page(() => { const s = document.querySelector('.kb-search'); s.value = 'captions'; s.dispatchEvent(new Event('input')); });
      await t.sleep(200);
      t.gt(await t.eval(`document.querySelectorAll('.kb-item.result').length`), 0, 'no search results');
      await t.eval(`document.querySelector('.kb-item.result').click(); 0`); await t.sleep(200);
      t.gt(await t.eval(`document.querySelector('.kb-body').textContent.length`), 200, 'article empty');
      await t.eval('RS.help.close(); 0');
    },
    'help shows the right edition': async (t) => {
      const ids = await t.eval(`RS.HELP_ARTICLES.map((a) => a.id)`);
      if (t.isWeb) { t.ok(ids.includes('browser-edition') && !ids.includes('install'), 'web help'); }
      else { t.ok(ids.includes('install') && !ids.includes('browser-edition'), 'desktop help'); }
      t.ok(!(await t.eval(`RS.HELP_ARTICLES.some((a) => /\\{\\{web:/.test(a.body))`)), 'unresolved {{web:|desktop:}} markers');
    },
    'scripts carry up-to-date version fingerprints (no stale browser cache)': async (t) => {
      if (t.mode !== 'web') t.skip('checked once, in web mode');
      const fs = require('fs'), path = require('path');
      const cur = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'index.html'), 'utf8');
      const want = require('../../scripts/stamp-assets').stamped();
      t.ok(cur === want, 'src/index.html fingerprints are out of date — run `npm run site` (or `npm run stamp`) before pushing');
      t.ok(/js\/app\.js\?v=[0-9a-f]{10}/.test(cur), 'scripts are not fingerprinted');
    },
    'website pages load': async (t) => {
      if (t.mode !== 'web') t.skip('checked once, in web mode');
      const pages = ['features/', 'docs/', 'docs/captions/', 'tutorials/', 'tutorials/remove-video-background/', 'blog/', 'about/', 'privacy/', 'terms/', 'sitemap.xml', 'robots.txt', 'llms.txt', 'dd8a04526feefacd0ecbed90af6f4b4e.txt'];
      const r = await t.page(async (pages) => Promise.all(pages.map(async (p) => { const res = await fetch('/' + p); const txt = await res.text(); return [p, res.status, (txt.match(/<title>([^<]*)/) || [])[1] || txt.length]; })), pages);
      t.eq(r.filter((x) => x[1] !== 200).map((x) => x[0]), [], 'pages not found');
    },
    'website pages carry answer-engine data (FAQ, HowTo, author)': async (t) => {
      if (t.mode !== 'web') t.skip('checked once, in web mode');
      const r = await t.page(async () => {
        const ld = async (p) => { const h = await (await fetch(p)).text(); return { h, ld: [...h.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].flatMap((m) => { const o = JSON.parse(m[1]); return o['@graph'] || [o]; }) }; };
        const tut = await ld('/tutorials/remove-video-background/'), tool = await ld('/tools/trim-video/'), faq = await ld('/docs/faq/'), about = await ld('/about/');
        const llms = await (await fetch('/llms.txt')).text();
        const art = tut.ld.find((o) => o['@type'] === 'TechArticle');
        return {
          tutFaq: (tut.ld.find((o) => o['@type'] === 'FAQPage') || { mainEntity: [] }).mainEntity.length,
          tutHowTo: (tut.ld.find((o) => o['@type'] === 'HowTo') || { step: [] }).step.length,
          author: art && art.author['@type'], byline: /rel="author"/.test(tut.h) && /class="author-box"/.test(tut.h),
          toolHowTo: tool.ld.some((o) => o['@type'] === 'HowTo'), docsFaq: faq.ld.some((o) => o['@type'] === 'FAQPage'),
          about: about.ld.some((o) => o['@type'] === 'AboutPage'), llms: llms.startsWith('# Reelsmith') && llms.includes('/tools/trim-video/'),
        };
      });
      t.gt(r.tutFaq, 1, 'tutorial FAQPage'); t.gt(r.tutHowTo, 2, 'tutorial HowTo');
      t.eq(r.author, 'Person', 'article author is a Person'); t.ok(r.byline, 'visible byline + author box');
      t.ok(r.toolHowTo, 'tool page HowTo'); t.ok(r.docsFaq, 'docs FAQ page FAQPage'); t.ok(r.about, 'AboutPage'); t.ok(r.llms, 'llms.txt');
    },
  },
};
