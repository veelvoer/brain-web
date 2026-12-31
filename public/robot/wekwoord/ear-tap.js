'use strict';
// Runs in the sound thread: passes the microphone on in pieces of 128 ms, straight to the worker, so a busy page cannot make it stutter.
registerProcessor('ear-tap', class extends AudioWorkletProcessor {
  constructor() {
    super(); this.buf = new Float32Array(2048); this.n = 0; this.to = null; this.off = false;
    this.port.onmessage = ({ data }) => { if (data.port) this.to = data.port; if (data.stop) this.off = true; };
  }
  process(inputs) {
    if (this.off) return false;
    const x = inputs[0][0]; if (!x || !this.to) return true;
    for (let i = 0; i < x.length; i++) { this.buf[this.n++] = x[i]; if (this.n === 2048) { this.to.postMessage({ audio: this.buf, at: Date.now() }, [this.buf.buffer]); this.buf = new Float32Array(2048); this.n = 0; } }
    return true;
  }
});
