// Timeline editing with real mouse / touch input where it matters.
const setup = async (t) => {
  await t.reset();
  return t.page(async () => {
    const a = await T.video({ name: 'A.mp4', secs: 3, hue: 0 }), b = await T.video({ name: 'B.mp4', secs: 3, hue: 180 });
    const [ma, mb] = await T.import(a, b);
    T.place(ma.id, 'V1', 0); T.place(mb.id, 'V1', 3);
    RS.timeline.zoomFit();
    return [ma.id, mb.id];
  });
};
const vclips = (t) => t.page(() => T.clips('video').sort((x, y) => x.start - y.start).map((c) => ({ id: c.id, s: Math.round(c.start * 100) / 100, d: Math.round(c.duration * 100) / 100, tr: c.trackId })));

module.exports = {
  name: 'Timeline editing',
  tests: {
    'clips appear on the timeline': async (t) => {
      await setup(t);
      t.eq(await t.eval(`document.querySelectorAll('.tl-clip.type-video').length`), 2);
      t.eq(await t.eval(`document.querySelectorAll('.tl-clip.type-audio').length`), 2);
    },
    'drag a clip to move it (mouse / finger)': async (t) => {
      await setup(t);
      await t.eval(`RS.timeline.zoomFit(); 0`); await t.sleep(200);
      const b = await t.box('.tl-clip.type-video', 1);
      const before = (await vclips(t))[1].s;
      await t.drag({ x: b.left + b.w * 0.5, y: b.y }, { x: b.left + b.w * 0.5 + 60, y: b.y }, 12);
      const after = (await vclips(t))[1].s;
      t.gt(after, before + 0.2, 'clip did not move');
      t.eq(await t.eval(`T.clips('audio').sort((a, b) => a.start - b.start)[1].start === T.clips('video').sort((a, b) => a.start - b.start)[1].start`), true, 'linked audio moved with it');
      await t.eval(`RS.cmd('undo'); 0`);
      t.eq((await vclips(t))[1].s, before, 'undo restores position');
    },
    'trim the end of a clip by dragging its edge': async (t) => {
      if (t.isPhone) t.skip('edge handles are too small to grab on a phone; trimming is covered by split + delete');
      await setup(t);
      const b = await t.box('.tl-clip.type-video', 1);
      const d0 = (await vclips(t))[1].d;
      await t.drag({ x: b.right - 2, y: b.y }, { x: b.right - 70, y: b.y }, 10);
      t.lt((await vclips(t))[1].d, d0 - 0.2, 'clip was not trimmed');
    },
    'split at playhead (⌘K and razor tool)': async (t) => {
      await setup(t);
      await t.page(() => { RS.engine.seek(1.5, false); RS.state.selection = new Set(); RS.cmd('split'); });
      const v = await vclips(t);
      t.eq(v.length, 3, 'expected the first clip to be split in two');
      t.near(v[1].s, 1.5, 0.04);
      await t.eval(`RS.cmd('undo'); 0`);
      if (t.isTouch) return;
      await t.key('c'); // razor tool
      t.eq(await t.eval(`RS.state.tool`), 'razor');
      const b = await t.box('.tl-clip.type-video', 1);
      await t.click({ x: b.left + b.w * 0.5, y: b.y });
      t.eq((await vclips(t)).length, 3, 'razor click did not cut');
      await t.key('v');
      t.eq(await t.eval(`RS.state.tool`), 'select');
    },
    'ripple delete closes the gap': async (t) => {
      await setup(t);
      await t.page(() => { const a = T.clips('video').find((c) => c.start === 0); T.select(...RS.withLinked([a]).map((c) => c.id)); RS.cmd('rippleDelete'); });
      const v = await vclips(t);
      t.eq(v.length, 1); t.eq(v[0].s, 0, 'B should move to the start');
    },
    'unlink, then delete only the audio': async (t) => {
      await setup(t);
      await t.page(() => { const v = T.clips('video')[0]; T.select(...RS.withLinked([v]).map((c) => c.id)); RS.cmd('toggleLink'); const a = T.clips('audio').find((c) => c.start === 0); T.select(a.id); RS.cmd('delete'); });
      t.eq(await t.eval(`[T.clips('video').length, T.clips('audio').length]`), [2, 1]);
    },
    'copy and paste': async (t) => {
      await setup(t);
      await t.page(() => { const v = T.clips('video')[0]; T.select(v.id); RS.cmd('copy'); RS.engine.seek(6, false); RS.cmd('paste'); });
      t.eq((await vclips(t)).length, 3, 'paste did not add a clip');
    },
    'undo / redo history': async (t) => {
      await setup(t);
      const n = await t.eval(`T.clips().length`);
      await t.page(() => { RS.engine.seek(1, false); RS.state.selection = new Set(); RS.cmd('split'); });
      t.gt(await t.eval(`T.clips().length`), n);
      // Touch: the Undo button. Web: ⌘Z / Ctrl+Z. Desktop app: ⌘Z belongs to the native menu, which
      // synthetic key presses cannot reach, so use the same command the menu runs.
      if (t.isTouch) await t.click('#topbar-actions .ibtn'); else if (t.isDesktop) await t.eval(`RS.cmd('undo'); 0`); else await t.key('z', ['mod']);
      t.eq(await t.eval(`T.clips().length`), n, 'undo');
      await t.eval(`RS.cmd('redo'); 0`);
      t.gt(await t.eval(`T.clips().length`), n, 'redo');
    },
    'zoom to fit shows every clip': async (t) => {
      await setup(t);
      await t.page(() => { RS.timeline.zoomBy(8); RS.timeline.zoomFit(); });
      await t.sleep(200);
      const r = await t.page(() => { const s = document.querySelector('.tl-scroller').getBoundingClientRect(); return [...document.querySelectorAll('.tl-clip')].every((c) => { const b = c.getBoundingClientRect(); return b.left >= s.left - 1 && b.right <= s.right + 1; }); });
      t.ok(r, 'some clips are outside the visible timeline after Fit');
    },
    'space plays and stops': async (t) => {
      if (t.isTouch) t.skip('no keyboard');
      await setup(t);
      await t.eval(`document.querySelector('.tl-scroller').focus(); 0`);
      await t.key('Space'); await t.sleep(500);
      const playing = await t.eval('RS.state.playing'), ph = await t.eval('RS.state.playhead');
      await t.key('Space');
      t.ok(playing && ph > 0.1, 'playback did not start');
      t.ok(!(await t.eval('RS.state.playing')), 'playback did not stop');
    },
    'markers and In/Out': async (t) => {
      await setup(t);
      await t.page(() => { RS.engine.seek(1, false); RS.cmd('addMarker'); RS.cmd('markIn'); RS.engine.seek(4, false); RS.cmd('markOut'); });
      const r = await t.page(() => ({ markers: (RS.state.project.markers || RS.state.project.seq.markers || []).length, io: RS.state.project.inOut }));
      t.eq(r.markers, 1); t.near(r.io.in, 1, 0.04); t.near(r.io.out, 4, 0.04);
    },
    'magnetic drop snaps to the clip edge': async (t) => {
      await setup(t);
      const r = await t.page(() => { const s = RS.timeline.magnetStart ? RS.timeline.magnetStart('V1', 6.3, 2) : null; return s; });
      if (r == null) t.skip('magnet helper not exposed');
      t.near(r, 6, 0.04);
    },
    'speed / duration and reverse': async (t) => {
      await setup(t);
      await t.page(() => { const v = T.clips('video')[0]; T.select(v.id); RS.cmd('reverseClip'); });
      t.ok(await t.eval(`!!T.clips('video').find((c) => c.start === 0).reverse`), 'reverse flag not set');
    },
    // Bug 2026-12-22: a reversed clip is shown by seeking every frame; while a seek ran the video element had no
    // picture (readyState 1) and the Program monitor drew black — most of the time on a real 2 s-GOP phone clip.
    // Small test clips seek too fast to catch that, so the test also holds the element in the middle of a seek.
    'a reversed clip shows its picture while it plays (no black frames)': async (t) => {
      await t.reset();
      await t.page(async () => {
        const [m] = await T.import(await T.video({ name: 'R.mp4', w: 720, h: 1280, secs: 6, hue: 40 }));
        T.place(m.id, 'V1', 0);
        T.select(...T.clips().map((x) => x.id)); RS.cmd('reverseClip');
        if (!T.clips('video')[0].reverse) throw new Error('clip not reversed');
        await T.frameAt(0);
      });
      await t.eval(`document.querySelector('.tl-scroller').focus(); 0`);
      if (t.isTouch) await t.eval(`RS.engine.toggle(); 0`); else await t.key('Space');
      const r = await t.page(async () => {
        let black = 0, n = 0;
        for (let i = 0; i < 45; i++) { await new Promise((res) => requestAnimationFrame(res)); n++; if (T.stats().lum < 12) black++; }
        const playing = RS.state.playing;
        // now a seek that has not finished yet
        const el = [...RS.engine.pool.values()].find((e) => e.el.tagName === 'VIDEO').el;
        Object.defineProperty(el, 'readyState', { configurable: true, get: () => 1 });
        for (let i = 0; i < 20; i++) { await new Promise((res) => requestAnimationFrame(res)); n++; if (T.stats().lum < 12) black++; }
        delete el.readyState;
        return { black, n, playing };
      });
      await t.eval(`RS.state.playing && RS.engine.toggle(); 0`);
      t.ok(r.playing, 'playback did not start');
      t.eq(r.black, 0, `${r.black} of ${r.n} monitor frames were black`);
    },
    'add and remove tracks': async (t) => {
      await t.reset();
      const n = await t.eval(`RS.tracksOf('video').length`);
      await t.eval(`RS.cmd('addVideoTrack'); 0`);
      t.eq(await t.eval(`RS.tracksOf('video').length`), n + 1);
      await t.eval(`RS.cmd('undo'); 0`);
    },
    // Bug 2026-11-30: media lengths aren't whole frames (7.9287 s) but clip starts are frame-rounded, so clips
    // added one after another were 0.003–0.005 s apart — and a Cross Dissolve there dipped to black.
    'a cross dissolve blends clips that are less than a frame apart': async (t) => {
      await setup(t);
      await t.page(() => {
        const [a, b] = T.clips('video').sort((x, y) => x.start - y.start);
        RS.commit('test', () => { RS.withLinked([a]).forEach((c) => { c.duration = 2.99; }); }); // B still starts at 3.0
        T.select(b.id);
      });
      await t.key('d', ['mod']); // Apply Cross Dissolve (default video transition)
      const w = await t.page(() => RS.transWindows('V1').map((x) => ({ a: !!x.A, b: !!x.B, t1: x.t1, t2: x.t2 })));
      t.ok(w.some((x) => x.a && x.b), 'the cut is not treated as a cut between two clips: ' + JSON.stringify(w));
      const mid = await t.page(async () => { const c = await T.frameAt(3.0); const n = await T.frameAt(1.5); return [c.r + c.g + c.b, n.r + n.g + n.b]; });
      t.gt(mid[0], mid[1] * 0.6, 'the middle of the dissolve is dark (dip to black)');
    },
    'Add to Timeline at Playhead adds every selected clip, end to end': async (t) => {
      if (t.isPhone) t.skip('the Project panel is a bottom sheet on phones; multi-select there is covered by the touch tests');
      await t.reset();
      await t.page(async () => {
        const a = await T.video({ name: 'A.mp4', secs: 2, hue: 0 }), b = await T.video({ name: 'B.mp4', secs: 2, hue: 120 }), c = await T.video({ name: 'C.mp4', secs: 2, hue: 240 });
        await T.import(a, b, c);
        RS.emit('show-tab', 'project');
      });
      await t.sleep(200);
      await t.click('.bin-item[data-id]', { mouse: true, index: 0 });
      await t.click('.bin-item[data-id]', { mouse: true, index: 2, modifiers: ['shift'] });
      t.eq(await t.eval(`RS.state.selectedMedia.size`), 3, 'shift-click did not select three items');
      await t.rightClick('.bin-item[data-id]');
      const label = await t.eval(`[...document.querySelectorAll('.ctx-item .ctx-label')].map((e) => e.textContent).find((x) => /Add \\d+ Clips/.test(x)) || ''`);
      t.eq(label, 'Add 3 Clips to Timeline at Playhead');
      const i = await t.eval(`[...document.querySelectorAll('.ctx-item')].findIndex((e) => /Add 3 Clips/.test(e.textContent))`);
      await t.click('.ctx-item', { mouse: true, index: i });
      const v = await t.page(() => T.clips('video').sort((x, y) => x.start - y.start).map((c) => ({ name: RS.getMedia(c.mediaId).name, tr: c.trackId, s: c.start, e: RS.clipEnd(c) })));
      t.eq(v.map((x) => x.name), ['A.mp4', 'B.mp4', 'C.mp4'], 'clips missing or out of order');
      t.ok(v.every((x) => x.tr === v[0].tr), 'clips landed on different tracks');
      t.ok(v.slice(1).every((x, k) => Math.abs(x.s - v[k].e) < 0.5 / 30), 'clips are not end to end');
      t.eq(await t.eval(`T.clips('audio').length`), 3, 'linked audio missing');
    },
    'Q / W ripple trims shorten a title above instead of splitting it': async (t) => {
      await setup(t);
      await t.page(() => {
        RS.engine.seek(0, false); RS.cmd('addTitle');
        const ti = T.clips('text')[0];
        RS.commit('test', () => { ti.duration = 6; });
        RS.engine.seek(2.5, false); T.select();
      });
      await t.key('w'); // ripple trim: playhead → next edit (removes 2.5–3.0 on targeted tracks)
      const r = await t.page(() => ({ titles: T.clips('text').map((c) => [c.start, Math.round(c.duration * 100) / 100]), b: T.clips('video').sort((x, y) => x.start - y.start)[1].start }));
      t.eq(r.titles.length, 1, 'the title was split');
      t.near(r.titles[0][1], 5.5, 0.04, 'title length');
      t.near(r.b, 2.5, 0.04, 'the next clip did not move up');
    },
  },
};
