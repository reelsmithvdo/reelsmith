// Noise Reduction ▸ High quality: DeepFilterNet 3 (Hendrik Schröter et al., MIT/Apache-2.0), a speech-enhancement
// neural network, run by the official libDF engine compiled to WebAssembly (src/vendor/deepfilternet/, built from
// github.com/Rikorose/DeepFilterNet without the embedded model; the model is a separate file). The page downloads both
// only when someone picks High quality and passes them in processorOptions (wasm: a compiled WebAssembly.Module or
// its bytes; model: the model's bytes); the engine is instantiated once per audio context.
// The voice is cleaned as one mono signal (both channels get it): voice is centred, and it halves the work.
// libDF works on 480-sample frames with 1440 samples of delay, so the output is delayed by exactly
// RsDfn.LATENCY = 1920 samples (480 of buffering + 1440); the exporter starts sources that much earlier.
// 'reduction' is DeepFilterNet's attenuation limit in dB (40 or more = no limit, at least 1: below 0.01 dB libDF
// skips the model and returns the input without its delay, which would put the sound out of sync);
// port message { reduction } changes it.
import { initSync, df_create, df_process_frame, df_set_atten_lim } from '../../vendor/deepfilternet/df.js';

let ready = false;
const limit = (r) => ((r ?? 30) >= 40 ? 100 : Math.max(1, r ?? 30));

class RsDfn extends AudioWorkletProcessor {
  constructor(opts) {
    super();
    const o = (opts && opts.processorOptions) || {};
    const F = this.F = 480, R = this.R = 3840; // ring: a multiple of 128 and 480, ≥ LATENCY + F
    this.x = new Float32Array(R); this.y = new Float32Array(R);
    this.pos = 0; this.cnt = 0; this.st = 0; this.stereo = false;
    try {
      if (!ready) { initSync(o.wasm instanceof WebAssembly.Module ? o.wasm : new WebAssembly.Module(o.wasm)); ready = true; }
      this.st = df_create(new Uint8Array(o.model), limit(o.reduction));
    } catch (err) {
      this.st = 0; // pass the sound through (with the same delay) rather than going silent
      this.port.postMessage({ error: String((err && err.message) || err) });
    }
    this.port.onmessage = (e) => { if (this.st && e.data && e.data.reduction != null) df_set_atten_lim(this.st, limit(e.data.reduction)); };
  }
  frame(start) {
    const F = this.F, R = this.R;
    if (!this.st) { for (let j = 0; j < F; j++) this.y[start + j] = this.x[(start - 3 * F + j + R) % R]; return; } // same delay
    const out = df_process_frame(this.st, this.x.subarray(start, start + F));
    this.y.set(out, start);
  }
  process(inputs, outputs) {
    const input = inputs[0], output = outputs[0];
    const n = output[0].length, F = this.F, R = this.R;
    const nch = input ? input.length : 0;
    if (nch > 1) this.stereo = true;
    for (let i = 0; i < n; i++) {
      const p = this.pos;
      this.x[p] = nch > 1 ? (input[0][i] + input[1][i]) * 0.5 : nch ? input[0][i] : 0;
      this.pos = (p + 1) % R;
      if (++this.cnt === F) { this.cnt = 0; this.frame(this.pos === 0 ? R - F : this.pos - F); }
      // y[q] holds the cleaned x[q − 1440]; output now = cleaned x[p − 1920]
      // (mono in: −3 dB per side, as a stereo panner at centre does with a mono input)
      const v = this.y[(p - F + R) % R] * (this.stereo ? 1 : Math.SQRT1_2);
      for (let ch = 0; ch < output.length; ch++) output[ch][i] = v;
    }
    return true;
  }
}
RsDfn.LATENCY = 1920;
registerProcessor('rs-dfn', RsDfn);
