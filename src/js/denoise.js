'use strict';
// Noise Reduction (spectral subtraction, runs on the user's device — no AI, nothing uploaded).
// RS.denoise.learn(clip) measures the clip's background noise: it decodes the clip's source range, takes the
// short-time spectrum (same FFT as the 'rs-denoise' worklet in worklets/gate.js) and averages the quietest
// frames — the pauses, where only the noise is left. The profile is stored on the clip (afx.nr.profile, dB
// per frequency bin at 48 kHz), so playback and every export use the same one.
(function (RS) {
  const S = RS.state;
  const D = RS.denoise = {};
  const N = 1024, SR = 48000, B = N / 2 + 1, MAX_SECS = 120;
  D.LATENCY = N / SR; // the worklet's delay at 48 kHz (export renders at 48 kHz)
  D.DEFAULTS = { reduction: 15, sensitivity: 4 };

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
  D.apply = async (clips) => {
    clips = clips.filter((c) => c.type === 'audio');
    if (!clips.length) return RS.toast('Select an audio clip (or a video clip with sound)');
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
        c.afx.nr = Object.assign({}, D.DEFAULTS, c.afx.nr || {}, p);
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
      RS.commit('Learn Noise', () => { const x = RS.getClip(clipId); if (x && x.afx && x.afx.nr) Object.assign(x.afx.nr, p); });
      RS.toast('Noise profile updated');
    } catch (err) { RS.toast('Noise Reduction: ' + (err.message || err), 'error', 4000); }
  };

  // Worklet node for a clip (or null). Sits before the clip's gain so volume changes don't change the noise level.
  D.node = (ctx, afx, ok) => {
    if (!ok || !afx || !afx.nr || !afx.nr.profile) return null;
    return new AudioWorkletNode(ctx, 'rs-denoise', {
      outputChannelCount: [2],
      processorOptions: { profile: afx.nr.profile, profileRate: afx.nr.profileRate || SR, reduction: afx.nr.reduction, sensitivity: afx.nr.sensitivity },
    });
  };
  D.used = () => S.project.sequences.some((q) => q.clips.some((c) => c.afx && c.afx.nr && c.afx.nr.profile));
})(window.RS);
