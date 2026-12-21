'use strict';
// Noise Reduction — runs on the user's device, nothing is uploaded. Two methods (afx.nr.mode):
// - 'ai' (default): RNNoise, a small speech noise-suppression neural network (~150 KB WebAssembly in
//   src/vendor/rnnoise/, downloaded only the first time someone uses it; worklet 'rs-rnnoise' in worklets/gate.js).
//   Removes steady and changing noise, also under the voice. Needs no learning.
// - 'hq' (High quality, voice): DeepFilterNet 3 (official libDF engine + model, ~10 MB download in
//   src/vendor/deepfilternet/, also fetched only when picked; worklet 'rs-dfn' in worklets/dfn.js). Cleaner than 'ai'
//   on hiss and loud noise; made for voice (music is treated as noise); the voice comes out mono.
// - 'profile' (projects made before AI mode have no mode and use this): spectral subtraction with a learned noise
//   profile. Only helps when the pauses contain the noise; recordings whose pauses are (near) silent — phones and
//   apps often gate them — have nothing to learn from, which is why AI is the default.
// RS.denoise.learn(clip) measures the clip's background noise: it decodes the clip's source range, takes the
// short-time spectrum (same FFT as the 'rs-denoise' worklet in worklets/gate.js) and averages the quietest
// frames — the pauses, where only the noise is left. The profile is stored on the clip (afx.nr.profile, dB
// per frequency bin at 48 kHz), so playback and every export use the same one.
(function (RS) {
  const S = RS.state;
  const D = RS.denoise = {};
  const N = 1024, SR = 48000, B = N / 2 + 1, MAX_SECS = 120;
  D.DEFAULTS = { mode: 'ai', reduction: 30 }; // AI: the original mixed back at −30 dB
  D.PROFILE_DEFAULTS = { reduction: 15, sensitivity: 4 };
  const isAi = (nr) => !!nr && (nr.mode === 'ai' || nr.mode === 'hq');
  const isHq = (nr) => !!nr && nr.mode === 'hq';
  // The worklet's delay in seconds at 48 kHz (the exporter renders at 48 kHz and starts sources this much earlier).
  D.latency = (afx) => (!afx || !afx.nr ? 0 : isHq(afx.nr) ? 1920 : isAi(afx.nr) ? 960 : N) / SR;

  // ---------- High quality: DeepFilterNet 3 (engine + model), fetched on first use ----------
  let hq = null, hqLoading = null;
  const hqCtx = new WeakMap(); // audio context → Promise (its worklet module loaded)
  const rebuild = () => {
    if (RS.engine && RS.engine.pool) for (const ent of RS.engine.pool.values()) ent.afxKey = null;
    if (RS.engine && RS.engine.invalidate) RS.engine.invalidate();
  };
  D.hqReady = () => !!hq;
  D.loadHq = () => hqLoading || (hqLoading = (async () => {
    const get = async (f) => {
      const r = await fetch(RS.assetUrl('vendor/deepfilternet/' + f));
      if (!r.ok) throw new Error('Could not download the high-quality model (' + r.status + ')');
      return r.arrayBuffer();
    };
    const [bytes, model] = await Promise.all([get('df_bg.wasm'), get('DeepFilterNet3_onnx.tar.gz.bin')]);
    hq = { wasm: await WebAssembly.compile(bytes), bytes, model };
    rebuild();
    return hq;
  })().catch((err) => { hqLoading = null; throw err; }));
  // The worklet module for High quality, once per audio context (playback or export).
  D.prepareContext = (ctx) => {
    let p = hqCtx.get(ctx);
    if (!p) {
      p = ctx.audioWorklet.addModule(RS.assetUrl('js/worklets/dfn.js'));
      p.ready = false;
      p.then(() => { p.ready = true; rebuild(); }, (err) => console.warn('high-quality noise reduction unavailable', err));
      hqCtx.set(ctx, p);
    }
    return p;
  };
  // Engine chain key: Reduction changes in AI modes are sent to the running node instead of rebuilding the chain.
  D.chainAfx = (afx) => (afx && isHq(afx.nr) ? Object.assign({}, afx, { nr: { mode: 'hq' } }) : afx);
  D.update = (node, afx) => {
    if (!node || !node.rsHq || !afx || !isHq(afx.nr)) return;
    if (node.rsReduction !== afx.nr.reduction) { node.rsReduction = afx.nr.reduction; node.port.postMessage({ reduction: afx.nr.reduction }); }
  };

  // ---------- the AI model (RNNoise WebAssembly), fetched on first use ----------
  let wasm = null, loading = null;
  const simd = () => { try { return WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11])); } catch { return false; } };
  D.modelReady = () => !!wasm;
  D.loadModel = () => loading || (loading = (async () => {
    const url = RS.assetUrl(simd() ? 'vendor/rnnoise/rnnoise_simd.wasm' : 'vendor/rnnoise/rnnoise.wasm');
    const r = await fetch(url);
    if (!r.ok) throw new Error('Could not download the noise model (' + r.status + ')');
    const bytes = await r.arrayBuffer();
    if (!WebAssembly.validate(bytes)) throw new Error('The noise model did not download correctly');
    wasm = bytes;
    // playback chains built without the model (it was still downloading) are rebuilt now
    if (RS.engine && RS.engine.pool) for (const ent of RS.engine.pool.values()) ent.afxKey = null;
    if (RS.engine && RS.engine.invalidate) RS.engine.invalidate();
    return wasm;
  })().catch((err) => { loading = null; throw err; }));
  // Projects that use AI Noise Reduction need the model before playback/export (export awaits this).
  const uses = (f) => S.project.sequences.some((q) => q.clips.some((c) => c.afx && c.afx.nr && f(c.afx.nr)));
  D.needsModel = () => uses((nr) => nr.mode === 'ai');
  // Before an export renders: models loaded; with High quality, its worklet module in the export's context too.
  D.prepare = async (ctx) => {
    if (!wasm && D.needsModel()) await D.loadModel();
    if (uses(isHq)) { if (!hq) await D.loadHq(); if (ctx) await D.prepareContext(ctx); }
  };

  // Mono samples of the clip's source range (at most MAX_SECS) at 48 kHz.
  async function clipSamples(c) {
    const m = RS.getMedia(c.mediaId);
    if (!m) throw new Error('Media is offline');
    const lo = c.reverse ? Math.max(0, c.in - c.duration * c.speed) : c.in;
    const len = Math.max(0.5, Math.min(MAX_SECS, c.duration * c.speed));
    const oc = new OfflineAudioContext(1, Math.round(len * SR), SR);
    let placed = false;
    try {
      const a = await RS.decode.audioSink(c.mediaId);
      for await (const wb of a.sink.buffers(lo, lo + len)) {
        const n = oc.createBufferSource(); n.buffer = wb.buffer; n.connect(oc.destination);
        let when = wb.timestamp - lo, off = 0;
        if (when < 0) { off = -when; when = 0; }
        if (off < wb.buffer.duration) { n.start(when, off); placed = true; }
      }
      a.input.dispose();
    } catch {
      const rt = RS.runtime[c.mediaId];
      const bytes = m.path && RS.native ? await RS.native.readFile(m.path) : new Uint8Array(await rt.file.arrayBuffer());
      const buf = await RS.engine.audioContext().decodeAudioData(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
      const n = oc.createBufferSource(); n.buffer = buf; n.connect(oc.destination); n.start(0, lo); placed = true;
    }
    if (!placed) throw new Error('No audio in this clip');
    return (await oc.startRendering()).getChannelData(0);
  }

  // In-place radix-2 FFT (forward).
  const rev = new Uint32Array(N), cs = new Float32Array(N / 2), sn = new Float32Array(N / 2);
  for (let i = 0; i < N; i++) { let r = 0; for (let b = 0; b < 10; b++) r |= ((i >> b) & 1) << (9 - b); rev[i] = r; }
  for (let i = 0; i < N / 2; i++) { cs[i] = Math.cos((2 * Math.PI * i) / N); sn[i] = Math.sin((2 * Math.PI * i) / N); }
  function fft(re, im) {
    for (let i = 0; i < N; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    for (let size = 2; size <= N; size <<= 1) {
      const half = size >> 1, step = N / size;
      for (let s = 0; s < N; s += size) for (let j = 0, k = 0; j < half; j++, k += step) {
        const wr = cs[k], wi = -sn[k], a = s + j, b = a + half;
        const tr = re[b] * wr - im[b] * wi, ti = re[b] * wi + im[b] * wr;
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
      }
    }
  }

  // Noise power per bin (dB) from samples: the mean spectrum of the quietest 10 % of frames.
  D.profileOf = (x) => {
    const win = new Float32Array(N);
    for (let i = 0; i < N; i++) win[i] = Math.sqrt(0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
    const hop = N / 2, frames = [], energy = [];
    const re = new Float32Array(N), im = new Float32Array(N);
    for (let s = 0; s + N <= x.length; s += hop) {
      let e = 0;
      for (let j = 0; j < N; j++) { re[j] = x[s + j] * win[j]; im[j] = 0; e += re[j] * re[j]; }
      if (e < 1e-9) continue; // digital silence (a gap, not noise)
      fft(re, im);
      const p = new Float32Array(B);
      for (let k = 0; k < B; k++) p[k] = re[k] * re[k] + im[k] * im[k];
      frames.push(p); energy.push(e);
    }
    if (frames.length < 4) return null;
    const order = energy.map((e, i) => i).sort((a, b) => energy[a] - energy[b]);
    const take = order.slice(0, Math.max(4, Math.round(frames.length * 0.1)));
    const sum = new Float64Array(B);
    for (const i of take) for (let k = 0; k < B; k++) sum[k] += frames[i][k];
    return Array.from(sum, (v) => Math.round(10 * Math.log10(v / take.length + 1e-20) * 10) / 10);
  };

  D.learn = async (c) => {
    const x = await clipSamples(c);
    const profile = D.profileOf(x);
    if (!profile) throw new Error('This clip has no sound to learn from');
    return { profile, profileRate: SR };
  };

  // Learn each clip's noise, then turn on Noise Reduction (one undo step).
  D.apply = async (clips, mode = 'ai') => {
    clips = clips.filter((c) => c.type === 'audio');
    if (!clips.length) return RS.toast('Select an audio clip (or a video clip with sound)');
    if (mode === 'ai' || mode === 'hq') {
      const hi = mode === 'hq';
      if (hi ? !hq : !wasm) RS.toast(hi ? 'Downloading the high-quality voice model (one-time, about 10 MB)…' : 'Getting the noise remover ready (one-time ~150 KB download)…', 'info', hi ? 6000 : 2500);
      try { await (hi ? D.loadHq() : D.loadModel()); } catch (err) { return RS.toast('Noise Reduction: ' + (err.message || err), 'error', 5000); }
      RS.commit('Apply Noise Reduction', () => {
        for (const x of clips) {
          const c = RS.getClip(x.id);
          if (!c) continue;
          c.fx = [...new Set([...(c.fx || []), 'nr'])];
          c.afx = c.afx || {};
          const old = c.afx.nr && isAi(c.afx.nr) ? c.afx.nr : {};
          c.afx.nr = Object.assign({}, D.DEFAULTS, old, { mode });
        }
      });
      RS.select(RS.withLinked([RS.getClip(clips[0].id)]).map((x) => x.id));
      RS.emit('show-tab', 'effectControls');
      RS.toast(hi ? 'High-quality Noise Reduction on' : 'Noise Reduction on — still noisy? Raise Reduction in Effect Controls ▸ Audio', 'info', 3200);
      return;
    }
    RS.toast('Learning the background noise…', 'info', 1800);
    const learned = new Map();
    for (const c of clips) {
      try { learned.set(c.id, await D.learn(c)); }
      catch (err) { RS.toast('Noise Reduction: ' + (err.message || err), 'error', 4000); }
    }
    if (!learned.size) return;
    RS.commit('Apply Noise Reduction', () => {
      for (const [id, p] of learned) {
        const c = RS.getClip(id);
        if (!c) continue;
        c.fx = [...new Set([...(c.fx || []), 'nr'])];
        c.afx = c.afx || {};
        const old = c.afx.nr && !isAi(c.afx.nr) ? c.afx.nr : {};
        c.afx.nr = Object.assign({}, D.PROFILE_DEFAULTS, old, p, { mode: 'profile' });
      }
    });
    RS.select(RS.withLinked([RS.getClip([...learned.keys()][0])]).map((x) => x.id));
    RS.emit('show-tab', 'effectControls');
    RS.toast('Noise Reduction on — adjust Reduction in Effect Controls ▸ Audio', 'info', 3200);
  };

  // Clip menu / right-click: the audio of the selected clips (a selected video brings its linked audio).
  D.cmd = () => D.apply([...new Set(RS.selectedClips().flatMap((c) => RS.linked(c)))].filter((c) => c.type === 'audio'));

  // Learn the profile again (after trimming, or if the first one caught speech).
  D.relearn = async (clipId) => {
    const c = RS.getClip(clipId);
    if (!c) return;
    RS.toast('Learning the background noise…', 'info', 1800);
    try {
      const p = await D.learn(c);
      RS.commit('Learn Noise', () => {
        const x = RS.getClip(clipId);
        if (!x || !x.afx || !x.afx.nr) return;
        x.afx.nr = Object.assign({}, D.PROFILE_DEFAULTS, isAi(x.afx.nr) ? {} : x.afx.nr, p, { mode: 'profile' });
      });
      RS.toast('Noise profile updated');
    } catch (err) { RS.toast('Noise Reduction: ' + (err.message || err), 'error', 4000); }
  };

  // Worklet node for a clip (or null). Sits before the clip's gain so volume changes don't change the noise level.
  D.node = (ctx, afx, ok) => {
    if (!ok || !afx || !afx.nr) return null;
    if (isHq(afx.nr)) {
      if (!hq) { D.loadHq().catch((err) => console.warn('high-quality noise model unavailable', err)); return null; }
      const p = D.prepareContext(ctx);
      if (!p.ready) return null;
      const make = (w) => new AudioWorkletNode(ctx, 'rs-dfn', { outputChannelCount: [2], processorOptions: { wasm: w, model: hq.model, reduction: afx.nr.reduction } });
      let node;
      try { node = make(hq.wasm); } catch { node = make(hq.bytes); } // a browser that can't pass a compiled module gets the bytes
      node.rsHq = true; node.rsReduction = afx.nr.reduction;
      node.port.onmessage = (e) => { if (e.data && e.data.error) console.warn('high-quality noise reduction:', e.data.error); };
      return node;
    }
    if (isAi(afx.nr)) {
      if (!wasm) { D.loadModel().catch((err) => console.warn('noise model unavailable', err)); return null; }
      return new AudioWorkletNode(ctx, 'rs-rnnoise', { outputChannelCount: [2], processorOptions: { wasm, reduction: afx.nr.reduction } });
    }
    if (!afx.nr.profile) return null;
    return new AudioWorkletNode(ctx, 'rs-denoise', {
      outputChannelCount: [2],
      processorOptions: { profile: afx.nr.profile, profileRate: afx.nr.profileRate || SR, reduction: afx.nr.reduction, sensitivity: afx.nr.sensitivity },
    });
  };
  D.used = () => S.project.sequences.some((q) => q.clips.some((c) => c.afx && c.afx.nr && (isAi(c.afx.nr) || c.afx.nr.profile)));
})(window.RS);
