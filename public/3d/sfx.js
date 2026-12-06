// Səs effektləri və fon musiqisi (WebAudio ilə sintez, fayl yükləmir).
export const Sfx = {
  ctx: null, master: null, fxGain: null, musicGain: null, music: null,
  fxOn: localStorage.getItem('okeyFx') !== '0', musicOn: localStorage.getItem('okeyMusic') === '1',

  init() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const C = window.AudioContext || window.webkitAudioContext; if (!C) return;
    this.ctx = new C();
    this.master = this.ctx.createGain(); this.master.gain.value = 0.9; this.master.connect(this.ctx.destination);
    this.fxGain = this.ctx.createGain(); this.fxGain.gain.value = this.fxOn ? 1 : 0; this.fxGain.connect(this.master);
    this.musicGain = this.ctx.createGain(); this.musicGain.gain.value = 0; this.musicGain.connect(this.master);
    // yumşaq otaq əks-sədası
    this.verb = this.ctx.createConvolver(); this.verb.buffer = this.impulse(1.2); const vg = this.ctx.createGain(); vg.gain.value = 0.18;
    this.verb.connect(vg); vg.connect(this.fxGain);
    if (this.musicOn) this.startMusic();
  },
  impulse(sec) {
    const c = this.ctx, len = c.sampleRate * sec, b = c.createBuffer(2, len, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) { const d = b.getChannelData(ch); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3); }
    return b;
  },
  setFx(on) { this.fxOn = on; localStorage.setItem('okeyFx', on ? '1' : '0'); if (this.fxGain) this.fxGain.gain.value = on ? 1 : 0; },
  setMusic(on) {
    this.musicOn = on; localStorage.setItem('okeyMusic', on ? '1' : '0');
    if (!this.ctx) return;
    if (on) this.startMusic();
    this.musicGain.gain.setTargetAtTime(on ? 0.07 : 0, this.ctx.currentTime, 0.8);
  },

  // Daş toqquşması: qısa küy + rezonans (fildişi/plastik "tık")
  clack(vol = 1, pitch = 1, delay = 0) {
    if (!this.ctx || !this.fxOn) return;
    const c = this.ctx, t = c.currentTime + delay;
    const len = 0.06, buf = c.createBuffer(1, c.sampleRate * len, c.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 6);
    const src = c.createBufferSource(); src.buffer = buf;
    const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 2400 * pitch * (0.9 + Math.random() * 0.2); bp.Q.value = 2.5;
    const g = c.createGain(); g.gain.setValueAtTime(0.9 * vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
    src.connect(bp); bp.connect(g); g.connect(this.fxGain); g.connect(this.verb);
    // gövdə zərbəsi
    const o = c.createOscillator(); o.type = 'sine'; o.frequency.setValueAtTime(420 * pitch, t); o.frequency.exponentialRampToValueAtTime(160 * pitch, t + 0.05);
    const og = c.createGain(); og.gain.setValueAtTime(0.35 * vol, t); og.gain.exponentialRampToValueAtTime(0.001, t + 0.07);
    o.connect(og); og.connect(this.fxGain);
    src.start(t); o.start(t); o.stop(t + 0.1);
  },
  place() { this.clack(0.55, 1.15); },
  discard() { this.clack(1, 0.85); this.clack(0.4, 1.1, 0.06); },
  pick() { this.clack(0.35, 1.4); },
  lay(n = 3) { for (let i = 0; i < Math.min(n, 8); i++) this.clack(0.5, 1 + Math.random() * 0.2, i * 0.07); },
  shuffle() { for (let i = 0; i < 26; i++) this.clack(0.25 + Math.random() * 0.3, 0.8 + Math.random() * 0.6, i * 0.045 + Math.random() * 0.03); },
  error() {
    if (!this.ctx || !this.fxOn) return;
    const c = this.ctx, t = c.currentTime, o = c.createOscillator(), g = c.createGain();
    o.type = 'triangle'; o.frequency.setValueAtTime(220, t); o.frequency.linearRampToValueAtTime(170, t + 0.18);
    g.gain.setValueAtTime(0.18, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
    o.connect(g); g.connect(this.fxGain); o.start(t); o.stop(t + 0.3);
  },
  tone(freq, t, dur, vol, type = 'sine', dest) {
    const c = this.ctx, o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.value = freq;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.02); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g); g.connect(dest || this.fxGain); if (!dest) g.connect(this.verb);
    o.start(t); o.stop(t + dur + 0.05);
  },
  win() {
    if (!this.ctx || !this.fxOn) return;
    const t = this.ctx.currentTime;
    [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, i) => { this.tone(f, t + i * 0.11, 0.9, 0.16, 'triangle'); this.tone(f * 2, t + i * 0.11, 0.5, 0.04); });
  },
  lose() {
    if (!this.ctx || !this.fxOn) return;
    const t = this.ctx.currentTime;
    [392, 349.2, 311.1].forEach((f, i) => this.tone(f, t + i * 0.16, 0.6, 0.12, 'triangle'));
  },
  talkOn() { if (this.ctx && this.fxOn) this.tone(880, this.ctx.currentTime, 0.08, 0.06); },
  talkOff() { if (this.ctx && this.fxOn) this.tone(620, this.ctx.currentTime, 0.08, 0.05); },

  // Fon musiqisi: yumşaq akkordlar (lo-fi kafe), aşağı səviyyədə
  startMusic() {
    if (!this.ctx || this.music) { if (this.musicGain && this.musicOn) this.musicGain.gain.setTargetAtTime(0.07, this.ctx.currentTime, 0.8); return; }
    const c = this.ctx;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1400; lp.connect(this.musicGain);
    const chords = [[220, 261.6, 329.6, 392], [174.6, 220, 261.6, 329.6], [196, 246.9, 293.7, 349.2], [164.8, 207.7, 246.9, 329.6]];
    const mel = [659.3, 587.3, 523.3, 493.9, 523.3, 440, 493.9, 392];
    let step = 0;
    const play = () => {
      const t = c.currentTime + 0.05, ch = chords[step % 4];
      ch.forEach(f => { this.tone(f, t, 3.6, 0.22, 'sine', lp); this.tone(f * 2, t + 0.01, 2.4, 0.04, 'triangle', lp); });
      for (let k = 0; k < 2; k++) if (Math.random() < 0.7) this.tone(mel[(step * 2 + k) % mel.length], t + 0.9 + k * 1.1, 1.2, 0.06, 'triangle', lp);
      step++;
    };
    play();
    this.music = setInterval(play, 3600);
    this.musicGain.gain.setTargetAtTime(0.07, c.currentTime, 1.5);
  }
};
