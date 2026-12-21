// Cinder Coast Courier — WebAudio synthesis: engine hum, wind, ring chimes, warnings.
// No audio files; every sound is oscillators and filtered noise created on first user gesture.

export class FlightAudio {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.engine = null;
    this.windGain = null;
  }

  ensure() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.8;
    this.master.connect(this.ctx.destination);

    // Engine: two detuned saws through a low-pass, pitch follows throttle.
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass'; filter.frequency.value = 420;
    const gain = this.ctx.createGain(); gain.gain.value = 0.0;
    const oscA = this.ctx.createOscillator(); oscA.type = 'sawtooth'; oscA.frequency.value = 62;
    const oscB = this.ctx.createOscillator(); oscB.type = 'square'; oscB.frequency.value = 31;
    oscA.connect(filter); oscB.connect(filter); filter.connect(gain); gain.connect(this.master);
    oscA.start(); oscB.start();
    this.engine = { oscA, oscB, gain, filter };

    // Wind: looping noise buffer through a band-pass, loudness follows airspeed.
    const len = this.ctx.sampleRate * 2;
    const buffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    const noise = this.ctx.createBufferSource();
    noise.buffer = buffer; noise.loop = true;
    const band = this.ctx.createBiquadFilter();
    band.type = 'bandpass'; band.frequency.value = 900; band.Q.value = 0.6;
    this.windGain = this.ctx.createGain(); this.windGain.gain.value = 0;
    noise.connect(band); band.connect(this.windGain); this.windGain.connect(this.master);
    noise.start();
  }

  update(plane, flying) {
    if (!this.ctx || !this.engine) return;
    const t = this.ctx.currentTime;
    const rpm = flying ? 48 + plane.throttle * 74 + plane.speed * 0.22 : 0;
    this.engine.oscA.frequency.setTargetAtTime(rpm, t, 0.08);
    this.engine.oscB.frequency.setTargetAtTime(rpm / 2, t, 0.08);
    this.engine.filter.frequency.setTargetAtTime(300 + plane.throttle * 650, t, 0.1);
    this.engine.gain.gain.setTargetAtTime(flying ? 0.045 + plane.throttle * 0.05 : 0, t, 0.12);
    this.windGain.gain.setTargetAtTime(flying ? Math.min(0.09, plane.speed / 1400) : 0, t, 0.15);
  }

  tone(freq, dur, type = 'sine', vol = 0.16, when = 0, slideTo = null) {
    if (!this.ctx) return;
    const t0 = this.ctx.currentTime + when;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type; osc.frequency.setValueAtTime(freq, t0);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    gain.gain.setValueAtTime(0, t0);
    gain.gain.linearRampToValueAtTime(vol, t0 + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(gain); gain.connect(this.master);
    osc.start(t0); osc.stop(t0 + dur + 0.05);
  }

  ring(combo) {
    const base = 660 + Math.min(combo, 8) * 45;
    this.tone(base, 0.34, 'sine', 0.18);
    this.tone(base * 1.5, 0.42, 'sine', 0.14, 0.07);
    this.tone(base * 2, 0.5, 'triangle', 0.1, 0.14);
  }
  miss() { this.tone(220, 0.3, 'triangle', 0.12, 0, 160); }
  stall() { this.tone(880, 0.16, 'square', 0.05); this.tone(880, 0.16, 'square', 0.05, 0.22); }
  crash() {
    this.tone(90, 0.8, 'sawtooth', 0.22, 0, 34);
    this.tone(55, 1.0, 'triangle', 0.24, 0.05, 28);
  }
  finish() { [523, 659, 784, 1047].forEach((f, i) => this.tone(f, 0.5, 'triangle', 0.16, i * 0.13)); }
  click() { this.tone(740, 0.08, 'triangle', 0.1); }

  toggleMute() {
    this.muted = !this.muted;
    if (this.master) this.master.gain.value = this.muted ? 0 : 0.8;
    return this.muted;
  }
}
