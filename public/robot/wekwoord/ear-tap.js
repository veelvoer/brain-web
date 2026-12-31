'use strict';
// Runs in the sound thread: passes the microphone on in small pieces, straight to the worker, so a busy page cannot make it stutter.
registerProcessor('ear-tap', class extends AudioWorkletProcessor {
  constructor(o) {
    super(); this.size = (o.processorOptions || {}).size || 2048; this.buf = new Float32Array(this.size); this.n = 0; this.to = null; this.off = false;
    this.port.onmessage = ({ data }) => { if (data.port) this.to = data.port; if (data.stop) this.off = true; };
  }
  process(inputs) {
    if (this.off) return false;
    const x = inputs[0][0]; if (!x || !this.to) return true;
    for (let i = 0; i < x.length; i++) { this.buf[this.n++] = x[i]; if (this.n === this.size) { this.to.postMessage({ audio: this.buf, at: Date.now() }, [this.buf.buffer]); this.buf = new Float32Array(this.size); this.n = 0; } }
    return true;
  }
});
