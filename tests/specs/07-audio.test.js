// Audio: volume, gain, normalize, effects, voice effects, sound effects, ducking — checked in the real mix.
const rms = (a) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * a[i]; return Math.sqrt(s / a.length); };
const setup = (t) => t.page(async () => {
  const [m] = await T.import(await T.wav({ name: 'voice.wav', secs: 3, freq: 300, gain: 0.1 }));
  T.place(m.id, 'A1', 0);
  return m.id;
});
const level = (t, a = 0.5, b = 2.5) => t.page(async (a, b) => { const s = await RS.fastExport.renderMix(a, b); let q = 0; for (let i = 0; i < s.length; i++) q += s[i] * s[i]; return Math.sqrt(q / s.length); }, a, b);

// A "voice" (300 Hz tone, on for 0.6 s, off for 0.4 s) over steady white noise; returns the media id.
const noisySetup = (t) => t.page(async () => {
  const sr = 48000, secs = 6, n = sr * secs, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
  const s = (o, x) => { for (let i = 0; i < x.length; i++) v.setUint8(o + i, x.charCodeAt(i)); };
  s(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); s(8, 'WAVE'); s(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); s(36, 'data'); v.setUint32(40, n * 2, true);
  let seed = 7; const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648) * 2 - 1;
  for (let i = 0; i < n; i++) {
    const tt = i / sr, on = tt % 1 < 0.6;
    v.setInt16(44 + i * 2, ((on ? Math.sin(tt * 300 * 2 * Math.PI) * 0.3 : 0) + rnd() * 0.05) * 32767, true);
  }
  const [m] = await T.import(new File([buf], 'noisy.wav', { type: 'audio/wav' }));
  T.place(m.id, 'A1', 0);
  return m.id;
});
// RMS of the mix in the pauses (0.7–0.9 s of each second) and in the "voice" (0.1–0.5 s).
const pauseVoice = (t) => t.page(async () => {
  const s = await RS.fastExport.renderMix(0, 6), sr = 16000;
  const r = (a, b) => { let q = 0, k = 0; for (let sec = 1; sec < 6; sec++) for (let i = Math.round((sec + a) * sr); i < (sec + b) * sr; i++) { q += s[i] * s[i]; k++; } return Math.sqrt(q / k); };
  return { pause: r(0.7, 0.9), voice: r(0.1, 0.5) };
});

module.exports = {
  name: 'Audio',
  tests: {
    'Reduce Background Noise (right-click) lowers noise and keeps the voice': async (t) => {
      await t.reset(); await noisySetup(t);
      const before = await pauseVoice(t);
      if (t.isTouch) await t.longPress('.tl-clip.type-audio'); else await t.rightClick('.tl-clip.type-audio');
      const i = await t.eval(`[...document.querySelectorAll('.ctx-item')].findIndex((e) => /Reduce Background Noise/.test(e.textContent))`);
      t.ok(i >= 0, 'menu item missing');
      await t.click('.ctx-item', { mouse: !t.isTouch, index: i });
      await t.until(`T.clips('audio')[0].afx && T.clips('audio')[0].afx.nr && T.clips('audio')[0].afx.nr.profile`, 15000, 'noise profile not learned');
      const after = await pauseVoice(t);
      t.lt(after.pause, before.pause / 4, `noise in pauses not reduced enough: ${before.pause.toFixed(4)} → ${after.pause.toFixed(4)}`);
      t.near(after.voice / before.voice, 1, 0.2, 'voice level changed');
      // Effect Controls shows the controls; higher Reduction removes more
      t.ok(await t.eval(`[...document.querySelectorAll('.ec-sub-head')].some((e) => e.textContent === 'Noise Reduction')`), 'no Noise Reduction controls');
      await t.page(() => RS.commit('r', () => { RS.getClip(T.clips('audio')[0].id).afx.nr.reduction = 30; }));
      const more = await pauseVoice(t);
      t.lt(more.pause, after.pause * 0.8, 'Reduction 30 dB should remove more than 15 dB');
      // removing the effect restores the original
      await t.page(() => RS.cmd('undo')); await t.page(() => RS.cmd('undo'));
      t.ok(!(await t.eval(`!!(T.clips('audio')[0].afx && T.clips('audio')[0].afx.nr)`)), 'undo did not remove Noise Reduction');
    },
    'Noise Reduction does not shift audio in time (export latency compensated)': async (t) => {
      await t.reset(); await noisySetup(t);
      const onset = () => t.page(async () => {
        const s = await RS.fastExport.renderMix(0.9, 1.3), sr = 16000;
        // first sample (after the pause) where the voice starts: mix crosses 0.15
        for (let i = 0; i < s.length; i++) if (Math.abs(s[i]) > 0.15) return i / sr;
        return -1;
      });
      const a = await onset();
      await t.page(async () => { await RS.denoise.apply(T.clips('audio')); });
      const b = await onset();
      t.near(b, a, 0.004, 'voice onset moved');
    },
    'volume 200% makes it louder in the mix': async (t) => {
      await t.reset(); await setup(t);
      const a = await level(t);
      await t.page(() => { const c = T.clips('audio')[0]; RS.commit('v', () => { RS.getClip(c.id).props.volume = 200; }); });
      const b = await level(t);
      t.near(b / a, 2, 0.25, 'volume ratio');
    },
    'audio gain (G) dialog changes level': async (t) => {
      await t.reset(); await setup(t);
      const a = await level(t);
      await t.page(() => { T.select(T.clips('audio')[0].id); RS.cmd('clipGain'); });
      await t.sleep(300);
      t.ok(await t.eval(`!!document.querySelector('.modal')`), 'gain dialog did not open');
      await t.page(() => { const inp = document.querySelector('.modal input'); inp.value = '6'; inp.dispatchEvent(new Event('input')); inp.dispatchEvent(new Event('change')); document.querySelector('.modal .primary').click(); });
      await t.sleep(300);
      t.gt(await level(t), a * 1.5, '+6 dB should roughly double the level');
    },
    'normalize loudness brings a quiet clip up': async (t) => {
      await t.reset(); await setup(t);
      const a = await level(t);
      await t.page(async () => { await RS.loudness.normalize(T.clips('audio').map((c) => c.id), -14); });
      t.gt(await level(t), a * 1.5);
    },
    'every audio effect and voice effect renders': async (t) => {
      await t.reset(); await setup(t);
      const res = await t.page(async () => {
        const out = [];
        const items = T.allFx().filter((i) => i.kind === 'audio' && !i.atransition && !i.action && !i.create);
        const c = T.clips('audio')[0];
        for (const it of items) {
          T.select(c.id);
          let err = null; try { RS.effects.applyItem(it); } catch (e) { err = e.message; }
          const s = await RS.fastExport.renderMix(0.5, 1.5); let q = 0; for (let i = 0; i < s.length; i++) q += s[i] * s[i];
          out.push({ name: it.group + ' › ' + it.name, err, rms: Math.sqrt(q / s.length) });
          RS.cmd('undo');
        }
        return out;
      });
      t.gt(res.length, 8, 'audio effects found: ' + res.length);
      t.eq(res.filter((r) => r.err || !isFinite(r.rms)).map((r) => r.name + ' ' + r.err), [], 'effects that failed');
    },
    'sound effects are added on a free audio track': async (t) => {
      await t.reset();
      const r = await t.page(async () => { const it = T.allFx().find((i) => i.id === 'sfx-whoosh') || T.allFx().find((i) => i.group === 'Sound Effects'); await it.create(1); return T.clips('audio').map((c) => c.trackId); });
      t.eq(r.length, 1);
    },
    'auto duck lowers music under speech': async (t) => {
      await t.reset();
      const r = await t.page(async () => {
        const [v, m] = await T.import(await T.wav({ name: 'speech.wav', secs: 4, freq: 250, gain: 0.3 }), await T.wav({ name: 'music.wav', secs: 4, freq: 660, gain: 0.3 }));
        T.place(v.id, 'A1', 1); T.place(m.id, 'A2', 0);
        const music = T.clips('audio').find((c) => c.mediaId === m.id);
        T.select(music.id);
        RS.effects.applyItem(T.allFx().find((i) => /Duck/.test(i.name)));
        return Object.keys(RS.getClip(music.id).kf || {});
      });
      t.ok(r.includes('volume'), 'no volume keyframes after ducking: ' + JSON.stringify(r));
    },
    'mixer shows a strip per audio track': async (t) => {
      await t.reset();
      if (t.isPhone) await t.page(() => RS.touch.openSheet('mixer'));
      else await t.eval(`document.querySelector('.tab[data-tab=mixer]').click(); 0`);
      await t.sleep(300);
      t.gt(await t.eval(`document.querySelectorAll('#mixer .mx-strip, #mixer .strip').length`), 1);
    },
  },
};
