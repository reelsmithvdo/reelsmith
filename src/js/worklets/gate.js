// Noise gate (AudioWorklet): mutes the signal while it stays below the threshold, with smooth attack/release.
class RsGate extends AudioWorkletProcessor {
  static get parameterDescriptors() { return [{ name: 'threshold', defaultValue: -50, minValue: -100, maxValue: 0 }]; }
  constructor() { super(); this.env = 0; this.g = 0; } // starts closed: quiet noise at the start is not let through
  process(inputs, outputs, params) {
    const input = inputs[0], output = outputs[0];
    if (!input || !input.length) return true;
    const thr = Math.pow(10, params.threshold[0] / 20);
    const att = Math.exp(-1 / (0.002 * sampleRate)), rel = Math.exp(-1 / (0.12 * sampleRate)), envRel = Math.exp(-1 / (0.05 * sampleRate));
    const n = input[0].length;
    for (let i = 0; i < n; i++) {
      let m = 0;
      for (let ch = 0; ch < input.length; ch++) m = Math.max(m, Math.abs(input[ch][i]));
      this.env = m > this.env ? m : this.env * envRel + m * (1 - envRel);
      const target = this.env >= thr ? 1 : 0;
      this.g = target > this.g ? target + (this.g - target) * att : target + (this.g - target) * rel;
      for (let ch = 0; ch < output.length; ch++) output[ch][i] = (input[ch] || input[0])[i] * this.g;
    }
    return true;
  }
}
registerProcessor('rs-gate', RsGate);

// Pitch shifter (voice effects): two crossfaded read taps sweep through a short delay line,
// changing pitch without changing speed. ratio > 1 = higher (chipmunk), < 1 = deeper.
class RsPitch extends AudioWorkletProcessor {
  static get parameterDescriptors() { return [{ name: 'ratio', defaultValue: 1, minValue: 0.25, maxValue: 4 }]; }
  constructor() {
    super();
    this.N = 16384; this.win = Math.round(sampleRate * 0.05);
    this.buf = [new Float32Array(this.N), new Float32Array(this.N)];
    this.w = 0; this.ph = 0;
  }
  process(inputs, outputs, params) {
    const input = inputs[0], output = outputs[0];
    if (!input || !input.length) return true;
    const r = params.ratio[0], N = this.N, win = this.win, step = (1 - r) / win;
    const n = output[0].length;
    for (let i = 0; i < n; i++) {
      for (let ch = 0; ch < 2; ch++) this.buf[ch][this.w] = (input[ch] || input[0])[i];
      this.ph += step;
      if (this.ph >= 1) this.ph -= 1; else if (this.ph < 0) this.ph += 1;
      for (let ch = 0; ch < output.length; ch++) {
        let v = 0;
        for (let k = 0; k < 2; k++) {
          const p = (this.ph + k * 0.5) % 1;
          const d = p * win + 2;
          let pos = this.w - d; if (pos < 0) pos += N;
          const i0 = Math.floor(pos), f = pos - i0, b = this.buf[ch & 1];
          const s = b[i0] * (1 - f) + b[(i0 + 1) % N] * f;
          v += s * (1 - Math.abs(2 * p - 1));
        }
        output[ch][i] = v;
      }
      this.w = (this.w + 1) % N;
    }
    return true;
  }
}
registerProcessor('rs-pitch', RsPitch);

// Noise reduction (spectral subtraction). Short-time FFT (1024 samples, 75 % overlap, sqrt-Hann windows);
// each frequency bin is turned down by how much of its power is the learned noise profile
// (processorOptions.profile: noise power per bin in dB, measured by RS.denoise.learn at 48 kHz with the same
// FFT). Gains are smoothed over time and frequency against "musical noise". The output is delayed by exactly
// N samples (RsDenoise.N); the exporter schedules sources that much earlier.
class RsDenoise extends AudioWorkletProcessor {
  constructor(opts) {
    super();
    const o = (opts && opts.processorOptions) || {};
    const N = this.N = 1024, H = this.H = 256, B = N / 2 + 1;
    this.floor = Math.pow(10, -(o.reduction ?? 15) / 20);
    this.alpha = Math.max(0.25, (o.sensitivity ?? 4) * 0.75); // over-subtraction: 4 → 3
    this.noise = new Float32Array(B);
    const prof = o.profile || [], pr = o.profileRate || 48000, pn = prof.length ? (prof.length - 1) * 2 : N;
    for (let k = 0; k < B; k++) {
      // map this context's bin to the profile's bin by frequency (the context may run at 44.1 kHz)
      const f = (k * sampleRate) / N, x = (f * pn) / pr, i = Math.floor(x), t = x - i;
      const a = prof[Math.min(prof.length - 1, i)], b = prof[Math.min(prof.length - 1, i + 1)];
      this.noise[k] = prof.length ? Math.pow(10, ((a ?? -200) * (1 - t) + (b ?? -200) * t) / 10) : 0;
    }
    this.win = new Float32Array(N);
    for (let i = 0; i < N; i++) this.win[i] = Math.sqrt(0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
    this.inR = [new Float32Array(N), new Float32Array(N)];
    this.outR = [new Float32Array(N), new Float32Array(N)];
    this.re = [new Float32Array(N), new Float32Array(N)];
    this.im = [new Float32Array(N), new Float32Array(N)];
    this.p = new Float32Array(B); this.ps = new Float32Array(B);
    this.g = new Float32Array(B).fill(1);
    this.gs = new Float32Array(B).fill(1);
    this.w = 0; this.cnt = 0;
    // FFT tables
    this.rev = new Uint32Array(N);
    const bits = Math.log2(N);
    for (let i = 0; i < N; i++) { let r = 0; for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b); this.rev[i] = r; }
    this.cos = new Float32Array(N / 2); this.sin = new Float32Array(N / 2);
    for (let i = 0; i < N / 2; i++) { this.cos[i] = Math.cos((2 * Math.PI * i) / N); this.sin[i] = Math.sin((2 * Math.PI * i) / N); }
  }
  fft(re, im, inv) {
    const N = this.N, rev = this.rev;
    for (let i = 0; i < N; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    for (let size = 2; size <= N; size <<= 1) {
      const half = size >> 1, step = N / size;
      for (let s = 0; s < N; s += size) {
        for (let j = 0, k = 0; j < half; j++, k += step) {
          const wr = this.cos[k], wi = inv ? this.sin[k] : -this.sin[k];
          const a = s + j, b = a + half;
          const tr = re[b] * wr - im[b] * wi, ti = re[b] * wi + im[b] * wr;
          re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
        }
      }
    }
  }
  frame(nch) {
    const N = this.N, B = N / 2 + 1, w = this.w, win = this.win;
    for (let ch = 0; ch < nch; ch++) {
      const re = this.re[ch], im = this.im[ch], src = this.inR[ch];
      for (let j = 0; j < N; j++) { re[j] = src[(w + j) % N] * win[j]; im[j] = 0; }
      this.fft(re, im, false);
    }
    // gain per bin from the mean power of the channels (same gain on both keeps the stereo image)
    const g = this.g, gs = this.gs, nz = this.noise, a = this.alpha, fl = this.floor;
    const P = this.p, ps = this.ps;
    for (let k = 0; k < B; k++) {
      let p = 0;
      for (let ch = 0; ch < nch; ch++) p += this.re[ch][k] * this.re[ch][k] + this.im[ch][k] * this.im[ch][k];
      P[k] = p / nch;
    }
    // smooth the power over 5 bins and a few frames: noise alone then rarely pokes above the profile
    for (let k = 0; k < B; k++) {
      let s = 0, m = 0;
      for (let d = -2; d <= 2; d++) { const j = k + d; if (j >= 0 && j < B) { s += P[j]; m++; } }
      s /= m;
      ps[k] = s > 4 * ps[k] ? s : ps[k] * 0.6 + s * 0.4; // smoothed; a big jump (speech onset) is taken at once
      const v = ps[k] > 0 ? 1 - (a * nz[k]) / ps[k] : 0;
      g[k] = v > 0 ? Math.sqrt(v) : 0;
    }
    for (let k = 0; k < B; k++) {
      const s = (g[Math.max(0, k - 1)] + 2 * g[k] + g[Math.min(B - 1, k + 1)]) / 4;
      gs[k] += (s - gs[k]) * (s > gs[k] ? 0.8 : 0.35);
    }
    const scale = 0.5 / N; // sqrt-Hann² at 75 % overlap sums to 2; the inverse FFT is unnormalised
    for (let ch = 0; ch < nch; ch++) {
      const re = this.re[ch], im = this.im[ch], out = this.outR[ch];
      for (let k = 0; k < B; k++) {
        const v = Math.max(fl, gs[k]);
        re[k] *= v; im[k] *= v;
        if (k > 0 && k < N / 2) { re[N - k] = re[k]; im[N - k] = -im[k]; }
      }
      this.fft(re, im, true);
      for (let j = 0; j < N; j++) out[(w + j) % N] += re[j] * win[j] * scale;
    }
  }
  process(inputs, outputs) {
    const input = inputs[0], output = outputs[0];
    const n = output[0].length, N = this.N;
    const nch = input && input.length > 1 ? 2 : 1;
    for (let i = 0; i < n; i++) {
      const w = this.w;
      for (let ch = 0; ch < 2; ch++) {
        const x = input && input.length ? (input[ch] || input[0])[i] : 0;
        this.inR[ch][w] = x;
      }
      // mono in: both outputs at −3 dB, as a stereo panner at centre does with a mono input
      if (nch === 1) { const y = this.outR[0][w] * Math.SQRT1_2; for (let ch = 0; ch < output.length; ch++) output[ch][i] = y; }
      else for (let ch = 0; ch < output.length; ch++) output[ch][i] = this.outR[ch & 1][w];
      this.outR[0][w] = 0; this.outR[1][w] = 0;
      this.w = (w + 1) % N;
      if (++this.cnt === this.H) { this.cnt = 0; this.frame(nch); }
    }
    return true;
  }
}
RsDenoise.N = 1024;
registerProcessor('rs-denoise', RsDenoise);

// Whine remover: thin steady tones under the voice — laptop/phone electronics or a fan heard by a built-in mic, often
// only while someone talks because the recording app mutes the pauses (so no method can learn them from a pause, and
// the AI models keep them as part of the voice). Short-time FFT (4096 samples ≈ 12 Hz bins, 75 % overlap, sqrt-Hann).
// For every bin it follows the 25th percentile of the power over the last ~2 s of sound (muted frames are skipped):
// voice harmonics keep moving, so what stays is the steady part. Bins (300 Hz–12 kHz) where that floor is a narrow peak (≥ 10 dB above
// the median of the 31 bins around it) are tones; twice their level is subtracted from those bins only, so the rest of
// the voice is untouched. Follows tones that change or drift. Output delayed by exactly N samples (RsDewhine.N).
class RsDewhine extends AudioWorkletProcessor {
  constructor() {
    super();
    const N = this.N = 4096, H = this.H = 1024, B = this.B = N / 2 + 1;
    this.L = Math.max(16, Math.round((2 * sampleRate) / H)); // history: ~2 s of frames with sound
    this.hist = new Float32Array(this.L * B); this.hn = 0; this.hw = 0; this.sinceUpd = 0;
    this.floorDb = new Float32Array(B); this.rem = new Float32Array(B); this.tone = new Uint8Array(B);
    this.tmp = new Float32Array(this.L); this.med = new Float32Array(31);
    // from 300 Hz: below that the voice's own pitch can be this steady
    this.kLo = Math.ceil((300 * N) / sampleRate); this.kHi = Math.min(B - 2, Math.floor((12000 * N) / sampleRate));
    this.win = new Float32Array(N);
    for (let i = 0; i < N; i++) this.win[i] = Math.sqrt(0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
    this.inR = [new Float32Array(N), new Float32Array(N)];
    this.outR = [new Float32Array(N), new Float32Array(N)];
    this.re = [new Float32Array(N), new Float32Array(N)];
    this.im = [new Float32Array(N), new Float32Array(N)];
    this.p = new Float32Array(B);
    this.w = 0; this.cnt = 0;
    this.rev = new Uint32Array(N);
    const bits = Math.log2(N);
    for (let i = 0; i < N; i++) { let r = 0; for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b); this.rev[i] = r; }
    this.cos = new Float32Array(N / 2); this.sin = new Float32Array(N / 2);
    for (let i = 0; i < N / 2; i++) { this.cos[i] = Math.cos((2 * Math.PI * i) / N); this.sin[i] = Math.sin((2 * Math.PI * i) / N); }
  }
  // k-th smallest of a[0..n) (quickselect; reorders a)
  select(a, n, k) {
    let lo = 0, hi = n - 1;
    while (lo < hi) {
      const piv = a[(lo + hi) >> 1];
      let i = lo, j = hi;
      while (i <= j) {
        while (a[i] < piv) i++;
        while (a[j] > piv) j--;
        if (i <= j) { const t = a[i]; a[i] = a[j]; a[j] = t; i++; j--; }
      }
      if (k <= j) hi = j; else if (k >= i) lo = i; else break;
    }
    return a[k];
  }
  // the steady floor of every bin over the history, and which bins are tones
  update() {
    const B = this.B, L = this.L, n = Math.min(this.hn, L), hist = this.hist, tmp = this.tmp, fl = this.floorDb;
    const q = Math.floor(n * 0.25);
    for (let k = 0; k < B; k++) {
      for (let j = 0; j < n; j++) tmp[j] = hist[j * B + k];
      fl[k] = 10 * Math.log10(this.select(tmp, n, q) + 1e-20);
    }
    const tone = this.tone, rem = this.rem, med = this.med;
    tone.fill(0);
    for (let k = this.kLo; k <= this.kHi; k++) {
      let m = 0;
      for (let d = -15; d <= 15; d++) med[m++] = fl[Math.min(B - 1, Math.max(0, k + d))];
      if (fl[k] - this.select(med, 31, 15) > 10) { tone[k - 1] = 1; tone[k] = 1; tone[k + 1] = 1; }
    }
    for (let k = 0; k < B; k++) rem[k] = tone[k] ? 2 * Math.pow(10, fl[k] / 20) : 0;
  }
  fft(re, im, inv) {
    const N = this.N, rev = this.rev;
    for (let i = 0; i < N; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    for (let size = 2; size <= N; size <<= 1) {
      const half = size >> 1, step = N / size;
      for (let s = 0; s < N; s += size) {
        for (let j = 0, k = 0; j < half; j++, k += step) {
          const wr = this.cos[k], wi = inv ? this.sin[k] : -this.sin[k];
          const a = s + j, b = a + half;
          const tr = re[b] * wr - im[b] * wi, ti = re[b] * wi + im[b] * wr;
          re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
        }
      }
    }
  }
  frame(nch) {
    const N = this.N, B = this.B, w = this.w, win = this.win, P = this.p;
    let e = 0;
    for (let ch = 0; ch < nch; ch++) {
      const re = this.re[ch], im = this.im[ch], src = this.inR[ch];
      for (let j = 0; j < N; j++) { const v = src[(w + j) % N] * win[j]; re[j] = v; im[j] = 0; e += v * v; }
      this.fft(re, im, false);
    }
    for (let k = 0; k < B; k++) {
      let p = 0;
      for (let ch = 0; ch < nch; ch++) p += this.re[ch][k] * this.re[ch][k] + this.im[ch][k] * this.im[ch][k];
      P[k] = p / nch;
    }
    const open = e / (N * nch) > 3.2e-8; // not muted (−75 dB)
    if (open) {
      this.hist.set(P, this.hw * B); this.hw = (this.hw + 1) % this.L; this.hn++;
      if (++this.sinceUpd >= 4 && this.hn >= this.L / 4) { this.sinceUpd = 0; this.update(); }
    }
    const scale = 0.5 / N, rem = this.rem, act = open && this.hn >= this.L / 4;
    for (let ch = 0; ch < nch; ch++) {
      const re = this.re[ch], im = this.im[ch], out = this.outR[ch];
      for (let k = 0; k < B; k++) {
        if (act && rem[k] > 0) {
          const g = Math.max(0.03, 1 - rem[k] / (Math.sqrt(P[k]) + 1e-12));
          re[k] *= g; im[k] *= g;
        }
        if (k > 0 && k < N / 2) { re[N - k] = re[k]; im[N - k] = -im[k]; }
      }
      this.fft(re, im, true);
      for (let j = 0; j < N; j++) out[(w + j) % N] += re[j] * win[j] * scale;
    }
  }
  process(inputs, outputs) {
    const input = inputs[0], output = outputs[0];
    const n = output[0].length, N = this.N;
    const nch = input && input.length > 1 ? 2 : 1;
    for (let i = 0; i < n; i++) {
      const w = this.w;
      for (let ch = 0; ch < 2; ch++) this.inR[ch][w] = input && input.length ? (input[ch] || input[0])[i] : 0;
      // mono in: both outputs at −3 dB, as a stereo panner at centre does with a mono input
      if (nch === 1) { const y = this.outR[0][w] * Math.SQRT1_2; for (let ch = 0; ch < output.length; ch++) output[ch][i] = y; }
      else for (let ch = 0; ch < output.length; ch++) output[ch][i] = this.outR[ch & 1][w];
      this.outR[0][w] = 0; this.outR[1][w] = 0;
      this.w = (w + 1) % N;
      if (++this.cnt === this.H) { this.cnt = 0; this.frame(nch); }
    }
    return true;
  }
}
RsDewhine.N = 4096;
registerProcessor('rs-dewhine', RsDewhine);

// AI noise reduction: RNNoise (Xiph; a small recurrent neural network trained on speech and many kinds of noise),
// compiled to WebAssembly (src/vendor/rnnoise/, BSD licence). The page downloads the .wasm only when someone uses
// Noise Reduction and passes its bytes in processorOptions.wasm; it is compiled once per audio context. Unlike the
// learned-profile filter above it also removes noise under the voice and noise that changes. RNNoise works on
// 480-sample frames and returns each frame one frame late, so the output is delayed by exactly
// RsRnnoise.LATENCY = 960 samples (480 of buffering + 480 inside RNNoise); the exporter starts sources that much
// earlier. The original is mixed back at −reduction dB (40 dB or more = only the cleaned sound).
let rsRnnModule = null;
class RsRnnoise extends AudioWorkletProcessor {
  constructor(opts) {
    super();
    const o = (opts && opts.processorOptions) || {};
    const r = o.reduction ?? 30;
    this.mix = r >= 40 ? 0 : Math.pow(10, -r / 20);
    const F = this.F = 480, R = this.R = 1920; // ring: a multiple of 128 and 480, ≥ LATENCY + F
    this.x = [new Float32Array(R), new Float32Array(R)];
    this.y = [new Float32Array(R), new Float32Array(R)];
    this.pos = 0; this.cnt = 0; this.ok = false;
    try {
      if (!rsRnnModule) rsRnnModule = new WebAssembly.Module(o.wasm);
      let mem = null;
      const inst = new WebAssembly.Instance(rsRnnModule, { env: {
        emscripten_memcpy_big: (d, s, n) => { new Uint8Array(mem.buffer).copyWithin(d, s, s + n); },
        emscripten_resize_heap: (size) => {
          const need = (size >>> 0) - mem.buffer.byteLength;
          try { if (need > 0) mem.grow(Math.ceil(need / 65536)); return 1; } catch { return 0; }
        },
        __assert_fail: () => { throw new Error('rnnoise: assertion failed'); },
      } });
      const e = this.e = inst.exports;
      mem = this.mem = e.memory;
      if (e.emscripten_stack_init) e.emscripten_stack_init();
      if (e.__wasm_call_ctors) e.__wasm_call_ctors();
      if (e.rnnoise_get_frame_size() !== F) throw new Error('unexpected RNNoise frame size');
      this.st = [e.rnnoise_create(0), e.rnnoise_create(0)];
      this.inP = e.malloc(F * 4); this.outP = e.malloc(F * 4);
      this.ok = !!(this.st[0] && this.st[1] && this.inP && this.outP);
    } catch (err) {
      this.ok = false; // pass the sound through (with the same delay) rather than going silent
      this.port.postMessage({ error: String((err && err.message) || err) });
    }
  }
  frame(start, nch) {
    const F = this.F;
    for (let ch = 0; ch < nch; ch++) {
      const x = this.x[ch], y = this.y[ch];
      if (!this.ok) { for (let j = 0; j < F; j++) y[start + j] = x[(start - F + j + this.R) % this.R]; continue; } // same delay as RNNoise
      const heap = new Float32Array(this.mem.buffer); // a fresh view: the memory may have grown
      const ip = this.inP >> 2, op = this.outP >> 2;
      for (let j = 0; j < F; j++) heap[ip + j] = x[start + j] * 32768; // RNNoise expects 16-bit sample values
      this.e.rnnoise_process_frame(this.st[ch], this.outP, this.inP);
      for (let j = 0; j < F; j++) y[start + j] = heap[op + j] / 32768;
    }
  }
  process(inputs, outputs) {
    const input = inputs[0], output = outputs[0];
    const n = output[0].length, F = this.F, R = this.R, m = this.mix, w = 1 - m;
    const nch = input && input.length > 1 ? 2 : 1;
    for (let i = 0; i < n; i++) {
      const p = this.pos;
      for (let ch = 0; ch < 2; ch++) this.x[ch][p] = input && input.length ? (input[ch] || input[0])[i] : 0;
      this.pos = (p + 1) % R;
      if (++this.cnt === F) { this.cnt = 0; this.frame(this.pos === 0 ? R - F : this.pos - F, nch); }
      // y[q] holds the cleaned x[q − 480]; output now = cleaned x[p − 960] (+ the original, delayed the same)
      const q = (p - F + R) % R, d = (p - 2 * F + R) % R;
      if (nch === 1) { const v = (this.y[0][q] * w + this.x[0][d] * m) * Math.SQRT1_2; for (let ch = 0; ch < output.length; ch++) output[ch][i] = v; }
      else for (let ch = 0; ch < output.length; ch++) output[ch][i] = this.y[ch & 1][q] * w + this.x[ch & 1][d] * m;
    }
    return true;
  }
}
RsRnnoise.LATENCY = 960;
registerProcessor('rs-rnnoise', RsRnnoise);
