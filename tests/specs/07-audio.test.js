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

// Real speech (tests/fixtures/speech.m4a, first 6 s) + pink noise (like room, fan or traffic noise) at ~10 dB SNR, the speech alone and the noise
// alone, as WAV files in window.__sp; mixOf() places one on A1 (optionally with AI Noise Reduction) and keeps its
// 16 kHz mix in window.__mix[key].
const speechSetup = (t) => t.page(async () => {
  if (window.__sp && window.__sp.v === 3) return;
  const f = await T.fixture('speech.m4a');
  const buf = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(await f.arrayBuffer());
  const sr = 48000, n = Math.min(buf.length, sr * 6), clean = new Float32Array(n);
  for (let ch = 0; ch < buf.numberOfChannels; ch++) { const d = buf.getChannelData(ch); for (let i = 0; i < n; i++) clean[i] += d[i] / buf.numberOfChannels; }
  let e = 0; for (let i = 0; i < n; i++) e += clean[i] * clean[i];
  let seed = 11, b0 = 0, b1 = 0, b2 = 0; const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648) * 2 - 1;
  const noise = Float32Array.from({ length: n }, () => { const w = rnd(); b0 = 0.99765 * b0 + w * 0.099046; b1 = 0.963 * b1 + w * 0.2965164; b2 = 0.57 * b2 + w * 1.0526913; return b0 + b1 + b2 + w * 0.1848; });
  let q = 0; for (let i = 0; i < n; i++) q += noise[i] * noise[i];
  const g = Math.sqrt(e / n) / 3 / Math.sqrt(q / n); // noise RMS = speech RMS / 3
  for (let i = 0; i < n; i++) noise[i] *= g;
  const noisy = clean.map((v, i) => v + noise[i]);
  // a laptop whine: two thin steady tones (814 and 1725 Hz) at −26 dB below the speech
  const tr = Math.sqrt(e / n) / 20 / Math.SQRT1_2 / 2;
  const whiny = clean.map((v, i) => v + tr * (Math.sin((2 * Math.PI * 814 * i) / sr) + Math.sin((2 * Math.PI * 1725 * i) / sr + 1)));
  const wav = (x, name) => {
    const b = new ArrayBuffer(44 + x.length * 2), v = new DataView(b);
    const s = (o, str) => { for (let i = 0; i < str.length; i++) v.setUint8(o + i, str.charCodeAt(i)); };
    s(0, 'RIFF'); v.setUint32(4, 36 + x.length * 2, true); s(8, 'WAVE'); s(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); s(36, 'data'); v.setUint32(40, x.length * 2, true);
    for (let i = 0; i < x.length; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, x[i])) * 32767, true);
    return new File([b], name, { type: 'audio/wav' });
  };
  window.__sp = { clean: wav(clean, 'clean.wav'), noisy: wav(noisy, 'noisy.wav'), noise: wav(noise, 'noise.wav'), whiny: wav(whiny, 'whiny.wav'), secs: n / sr, v: 3 };
  window.__mix = {};
});
const mixOf = async (t, which, ai) => {
  await t.reset();
  await t.page(async (which, ai) => {
    const [m] = await T.import(window.__sp[which]);
    T.place(m.id, 'A1', 0);
    if (ai) await RS.denoise.apply(T.clips('audio'), ai === true ? 'ai' : ai);
    window.__mix[which + (ai ? '+' + (ai === true ? 'ai' : ai) : '')] = await RS.fastExport.renderMix(0.3, window.__sp.secs - 0.3);
  }, which, ai);
};
// Compare two mixes from window.__mix: RMS of each, of their difference, and their correlation at lag 0.
const cmp = (t, a, b) => t.page((a, b) => {
  const x = window.__mix[a], y = window.__mix[b], n = Math.min(x.length, y.length);
  let xx = 0, yy = 0, xy = 0, dd = 0;
  for (let i = 0; i < n; i++) { xx += x[i] * x[i]; yy += y[i] * y[i]; xy += x[i] * y[i]; dd += (x[i] - y[i]) ** 2; }
  return { a: Math.sqrt(xx / n), b: Math.sqrt(yy / n), diff: Math.sqrt(dd / n), corr: xy / Math.sqrt(xx * yy || 1) };
}, a, b);

module.exports = {
  name: 'Audio',
  tests: {
    'Clean Up Audio (right-click) turns on AI Noise Reduction: cleaner voice, in sync': async (t) => {
      await speechSetup(t);
      await mixOf(t, 'clean'); await mixOf(t, 'noisy');
      await t.reset();
      await t.page(async () => { const [m] = await T.import(window.__sp.noisy); T.place(m.id, 'A1', 0); });
      if (t.isTouch) await t.longPress('.tl-clip.type-audio'); else await t.rightClick('.tl-clip.type-audio');
      const i = await t.eval(`[...document.querySelectorAll('.ctx-item')].findIndex((e) => /Clean Up Audio/.test(e.textContent))`);
      t.ok(i >= 0, 'menu item missing');
      await t.click('.ctx-item', { mouse: !t.isTouch, index: i });
      await t.until(`T.clips('audio')[0].afx && T.clips('audio')[0].afx.nr && T.clips('audio')[0].afx.nr.mode === 'ai'`, 15000, 'AI Noise Reduction not applied');
      await t.page(async () => { window.__mix['noisy+ai'] = await RS.fastExport.renderMix(0.3, window.__sp.secs - 0.3); });
      const before = await cmp(t, 'noisy', 'clean'), after = await cmp(t, 'noisy+ai', 'clean');
      // the error against the clean speech must drop a lot (it can't if the output were shifted in time)
      t.lt(after.diff, before.diff * 0.75, `noise not reduced enough: error ${before.diff.toFixed(4)} → ${after.diff.toFixed(4)}`);
      t.gt(after.corr, 0.9, `cleaned sound doesn't match the speech (corr ${after.corr.toFixed(3)})`);
      // Effect Controls: Method = AI, Reduction slider; undo removes it
      t.ok(await t.eval(`[...document.querySelectorAll('.ec-sub-head')].some((e) => e.textContent === 'Noise Reduction')`), 'no Noise Reduction controls');
      t.ok(await t.eval(`[...document.querySelectorAll('select')].some((s) => s.value === 'ai' && /AI voice cleanup/.test(s.textContent))`), 'no Method select set to AI');
      await t.page(() => RS.cmd('undo'));
      t.ok(!(await t.eval(`!!(T.clips('audio')[0].afx && T.clips('audio')[0].afx.nr)`)), 'undo did not remove Noise Reduction');
    },
    'AI Noise Reduction removes noise alone and keeps clean speech (in sync)': async (t) => {
      await speechSetup(t);
      await mixOf(t, 'clean'); await mixOf(t, 'clean', true); await mixOf(t, 'noise'); await mixOf(t, 'noise', true);
      const sp = await cmp(t, 'clean+ai', 'clean'), nz = await cmp(t, 'noise+ai', 'noise');
      t.gt(sp.corr, 0.95, `speech changed too much (corr ${sp.corr.toFixed(3)})`);
      t.near(sp.a / sp.b, 1, 0.25, 'speech level changed');
      t.lt(nz.a, nz.b / 4, `noise alone not removed (≥ 12 dB): ${nz.b.toFixed(4)} → ${nz.a.toFixed(4)}`);
      // Reduction 0 dB = the original sound again
      await t.page(async () => {
        RS.commit('r', () => { RS.getClip(T.clips('audio')[0].id).afx.nr.reduction = 0; });
        window.__mix['noise+ai0'] = await RS.fastExport.renderMix(0.3, window.__sp.secs - 0.3);
      });
      const z = await cmp(t, 'noise+ai0', 'noise');
      t.gt(z.corr, 0.99, `Reduction 0 dB should give back the original (corr ${z.corr.toFixed(3)})`);
    },
    'Noise Reduction ▸ High quality (DeepFilterNet 3) removes noise, keeps speech, stays in sync': async (t) => {
      await speechSetup(t);
      await mixOf(t, 'clean'); await mixOf(t, 'clean', 'hq'); await mixOf(t, 'noise'); await mixOf(t, 'noise', 'hq');
      await mixOf(t, 'noisy'); await mixOf(t, 'noisy', 'hq');
      const sp = await cmp(t, 'clean+hq', 'clean'), nz = await cmp(t, 'noise+hq', 'noise');
      const before = await cmp(t, 'noisy', 'clean'), after = await cmp(t, 'noisy+hq', 'clean');
      t.gt(sp.corr, 0.95, `speech changed too much (corr ${sp.corr.toFixed(3)})`);
      t.near(sp.a / sp.b, 1, 0.25, 'speech level changed');
      t.lt(nz.a, nz.b / 10, `noise alone not removed (≥ 20 dB): ${nz.b.toFixed(4)} → ${nz.a.toFixed(4)}`);
      t.lt(after.diff, before.diff / 2, `noisy speech not cleaned: error ${before.diff.toFixed(4)} → ${after.diff.toFixed(4)}`);
      t.gt(after.corr, 0.95, `cleaned speech doesn't match (corr ${after.corr.toFixed(3)})`);
      // Reduction 0 dB ≈ the original, still in sync (libDF's own bypass below 0.01 dB has no delay — must not be used)
      await t.page(async () => {
        RS.commit('r', () => { RS.getClip(T.clips('audio')[0].id).afx.nr.reduction = 0; });
        window.__mix['noisy+hq0'] = await RS.fastExport.renderMix(0.3, window.__sp.secs - 0.3);
      });
      const z = await cmp(t, 'noisy+hq0', 'noisy');
      t.gt(z.corr, 0.95, `Reduction 0 dB should give back about the original, in sync (corr ${z.corr.toFixed(3)})`);
      // Method select in Effect Controls switches between the three
      await t.page(() => { T.select(T.clips('audio')[0].id); RS.emit('show-tab', 'effectControls'); });
      await t.sleep(200);
      const pick = (v) => t.eval(`(() => { const s = [...document.querySelectorAll('select')].find((x) => [...x.options].some((o) => o.value === 'hq')); s.value = '${v}'; s.dispatchEvent(new Event('change')); return 1; })()`);
      await pick('ai');
      await t.until(`T.clips('audio')[0].afx.nr.mode === 'ai'`, 5000, 'Method did not switch to Standard');
      await t.sleep(200); await pick('hq');
      await t.until(`T.clips('audio')[0].afx.nr.mode === 'hq'`, 5000, 'Method did not switch to High quality');
    },
    'Noise Reduction removes a whine (steady tones under the voice): found by Clean Up Audio, voice untouched, in sync': async (t) => {
      await speechSetup(t);
      // Clean Up Audio hears the whine and turns the remover on; on clean speech it stays off
      for (const [which, want] of [['whiny', true], ['clean', false]]) {
        await t.reset();
        await t.page(async (which) => { const [m] = await T.import(window.__sp[which]); T.place(m.id, 'A1', 0); await RS.denoise.apply(T.clips('audio'), 'ai'); }, which);
        t.ok(await t.eval(`T.clips('audio')[0].afx.nr.whine === ${want}`), `${which}: whine remover should be ${want ? 'on' : 'off'}`);
      }
      await mixOf(t, 'clean'); await mixOf(t, 'clean', 'tone'); await mixOf(t, 'whiny'); await mixOf(t, 'whiny', 'tone');
      t.ok(await t.eval(`T.clips('audio')[0].afx.nr.mode === 'tone'`), 'Whine remover only not applied');
      // compare from 1.5 s on (the remover needs about half a second of sound to find the tones)
      const tail = (a, b) => t.page((a, b) => {
        const o = Math.round(1.2 * 16000), x = window.__mix[a].subarray(o), y = window.__mix[b].subarray(o), n = Math.min(x.length, y.length);
        let xx = 0, yy = 0, xy = 0, dd = 0;
        for (let i = 0; i < n; i++) { xx += x[i] * x[i]; yy += y[i] * y[i]; xy += x[i] * y[i]; dd += (x[i] - y[i]) ** 2; }
        return { a: Math.sqrt(xx / n), b: Math.sqrt(yy / n), diff: Math.sqrt(dd / n), corr: xy / Math.sqrt(xx * yy || 1) };
      }, a, b);
      const sp = await tail('clean+tone', 'clean');
      t.gt(sp.corr, 0.98, `clean speech changed or moved in time (corr ${sp.corr.toFixed(4)})`);
      t.near(sp.a / sp.b, 1, 0.05, 'speech level changed');
      // amplitude of each tone in the mix (lock-in over the tail): ≥ 15 dB lower
      const tone = (key, f) => t.page((key, f) => {
        const o = Math.round(1.2 * 16000), x = window.__mix[key];
        let re = 0, im = 0;
        for (let i = o; i < x.length; i++) { re += x[i] * Math.cos((2 * Math.PI * f * i) / 16000); im += x[i] * Math.sin((2 * Math.PI * f * i) / 16000); }
        return (2 * Math.hypot(re, im)) / (x.length - o);
      }, key, f);
      for (const f of [814, 1725]) {
        const before = await tone('whiny', f), after = await tone('whiny+tone', f);
        t.lt(after, before / 5.6, `${f} Hz whine not removed (≥ 15 dB): ${before.toFixed(5)} → ${after.toFixed(5)}`);
      }
      // the Effect Controls checkbox turns it on for another method
      await t.page(async () => { await RS.denoise.apply(T.clips('audio'), 'ai'); T.select(T.clips('audio')[0].id); RS.emit('show-tab', 'effectControls'); });
      t.ok(await t.eval(`T.clips('audio')[0].afx.nr.mode === 'ai' && T.clips('audio')[0].afx.nr.whine === true`), 'switching method lost the whine remover');
      await t.sleep(200);
      await t.eval(`(() => { const l = [...document.querySelectorAll('.ec-row label')].find((x) => x.textContent === 'Remove whine'); const cb = l.parentElement.querySelector('input[type=checkbox]'); cb.click(); return 1; })()`);
      await t.until(`T.clips('audio')[0].afx.nr.whine === false`, 3000, 'Remove whine checkbox did not turn it off');
    },
    'Noise Reduction ▸ Learned noise profile lowers steady noise in pauses and keeps the voice': async (t) => {
      await t.reset(); await noisySetup(t);
      const before = await pauseVoice(t);
      await t.page(async () => { await RS.denoise.apply(T.clips('audio'), 'profile'); });
      t.ok(await t.eval(`T.clips('audio')[0].afx.nr.mode === 'profile' && !!T.clips('audio')[0].afx.nr.profile`), 'noise profile not learned');
      const after = await pauseVoice(t);
      t.lt(after.pause, before.pause / 4, `noise in pauses not reduced enough: ${before.pause.toFixed(4)} → ${after.pause.toFixed(4)}`);
      t.near(after.voice / before.voice, 1, 0.2, 'voice level changed');
      await t.page(() => RS.commit('r', () => { RS.getClip(T.clips('audio')[0].id).afx.nr.reduction = 30; }));
      const more = await pauseVoice(t);
      t.lt(more.pause, after.pause * 0.8, 'Reduction 30 dB should remove more than 15 dB');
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
      await t.page(async () => { await RS.denoise.apply(T.clips('audio'), 'profile'); });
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
