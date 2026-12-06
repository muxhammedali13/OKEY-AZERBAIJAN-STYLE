// Səsli danışıq (bas-danış): səs oyun serveri vasitəsilə ötürülür (WebSocket).
// Oyun işləyirsə səs də işləyir — telefon şəbəkəsi, Wi-Fi, NAT fərq etmir.
// Hər danışanın səsi ayrıca axınla oynadılır: 4 nəfər eyni anda danışıb bir-birini eşidə bilər.
// Format: 16 kHz, μ-law (8 bit), 40 ms-lik paketlər (~16 KB/s danışan başına).
(function () {
  const RATE = 16000, FRAME = 640;            // 40 ms
  const TAIL_FRAMES = 3;                      // buraxandan sonra 120 ms də göndər (son heca kəsilməsin)
  const JIT_MIN = 0.09, JIT_MAX = 0.35, LAT_MAX = 0.7;

  // μ-law kodlaşdırma / açma
  function mulaw(x) {
    let s = (x < -1 ? -1 : x > 1 ? 1 : x) * 32767;
    const sign = s < 0 ? 0x80 : 0; if (sign) s = -s;
    s = Math.min(s + 132, 32635) | 0;
    let exp = 7; for (let m = 0x4000; (s & m) === 0 && exp > 0; m >>= 1) exp--;
    return ~(sign | (exp << 4) | ((s >> (exp + 3)) & 0x0f)) & 0xff;
  }
  const MU = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    const u = ~i & 0xff, exp = (u >> 4) & 7, s = ((((u & 0x0f) << 3) + 132) << exp) - 132;
    MU[i] = (u & 0x80 ? -s : s) / 32768;
  }

  const Voice = {
    send: null, ws: null, mySeat: -1, mic: null, track: null, talking: false, locked: false, denied: false,
    masterVol: +(localStorage.getItem('okeyVol') || 1), muted: {}, analysers: {}, peers: {}, ctx: null,
    onState: null, pcs: {}, started: true,
    _pend: null, _frac: 0, _out: new Uint8Array(FRAME), _n: 0, _seq: 0, _tail: 0,

    ac() {
      if (!this.ctx) this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      return this.ctx;
    },
    resumeAudio() { if (this.ctx && this.ctx.state !== 'running') this.ctx.resume().catch(() => {}); },

    // Uyğunluq üçün (köhnə WebRTC çağırışları) — artıq lazım deyil
    start() {}, sync() {}, onSignal() {}, close() {},
    connectedCount() { return 0; },

    // ---------- Mikrofon ----------
    async ensureMic() {
      if (this.track) return true;
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('Bu brauzer mikrofonu dəstəkləmir və ya sayt https deyil');
      try {
        this.mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
      } catch (e) {
        this.denied = true;
        throw new Error(e && e.name === 'NotAllowedError' ? 'Mikrofon icazəsi verilmədi. Brauzerin ünvan sətrindəki kilid işarəsindən icazə verin.' : 'Mikrofon açılmadı: ' + (e.message || e));
      }
      this.denied = false;
      this.track = this.mic.getAudioTracks()[0];
      const ctx = this.ac();
      this._src = ctx.createMediaStreamSource(this.mic);
      this._proc = ctx.createScriptProcessor(1024, 1, 1);
      this._zero = ctx.createGain(); this._zero.gain.value = 0;
      this._src.connect(this._proc); this._proc.connect(this._zero); this._zero.connect(ctx.destination);
      this._proc.onaudioprocess = e => this.capture(e.inputBuffer.getChannelData(0), ctx.sampleRate);
      const an = ctx.createAnalyser(); an.fftSize = 256; this._src.connect(an);
      this.analysers.me = { an, buf: new Uint8Array(an.fftSize) };
      return true;
    },
    // Mikrofonu tam bağla (telefonda səs yenidən ucadan dinamikə keçsin). Danışanda ensureMic yenidən açır.
    releaseMic() {
      if (this.talking || !this.mic) return;
      try { this._src.disconnect(); this._proc.disconnect(); this._zero.disconnect(); } catch {}
      if (this._proc) this._proc.onaudioprocess = null;
      this.mic.getTracks().forEach(t => t.stop());
      this.mic = this.track = this._src = this._proc = this._zero = null;
      delete this.analysers.me;
    },

    async pttDown() {
      if (this.talking) return;
      await this.ensureMic();
      this.ac();
      this.talking = true; this._tail = 0; this._n = 0; this._pend = null; this._frac = 0;
      this.send({ t: 'talk', on: true });
      this.onState && this.onState();
    },
    pttUp() {
      if (!this.talking) return;
      this.talking = false; this.locked = false;
      this._tail = TAIL_FRAMES;
      this.send({ t: 'talk', on: false });
      this.onState && this.onState();
    },

    // Mikrofon səsi -> 16 kHz -> μ-law -> 40 ms paketlər
    capture(input, sr) {
      if (!this.talking && this._tail <= 0) return;
      const ratio = sr / RATE;
      let buf = input;
      if (this._pend && this._pend.length) { buf = new Float32Array(this._pend.length + input.length); buf.set(this._pend); buf.set(input, this._pend.length); }
      let p = this._frac;
      while (p + ratio <= buf.length) {
        const a = Math.floor(p), b = Math.max(a + 1, Math.floor(p + ratio));
        let s = 0; for (let i = a; i < b; i++) s += buf[i];
        this._out[this._n++] = mulaw(s / (b - a));
        if (this._n === FRAME) this.flush();
        p += ratio;
      }
      const keep = Math.floor(p);
      this._pend = buf.slice(keep); this._frac = p - keep;
    },
    flush() {
      this._n = 0;
      if (!this.talking) { if (this._tail <= 0) return; this._tail--; }
      const ws = this.ws && this.ws();
      if (!ws || ws.readyState !== 1 || ws.bufferedAmount > 48000) return; // şəbəkə tıxanıbsa gecikmə yığılmasın
      const pkt = new Uint8Array(2 + FRAME);
      pkt[0] = 1; pkt[1] = this._seq = (this._seq + 1) & 255;
      pkt.set(this._out, 2);
      ws.send(pkt.buffer);
    },

    // ---------- Gələn səs: hər danışan ayrıca axın ----------
    peer(seat) {
      let p = this.peers[seat];
      if (!p) {
        const ctx = this.ac();
        const gain = ctx.createGain(), an = ctx.createAnalyser(); an.fftSize = 256;
        gain.connect(an); an.connect(ctx.destination);
        p = this.peers[seat] = { gain, next: 0, jit: JIT_MIN, last: 0 };
        this.analysers[seat] = { an, buf: new Uint8Array(an.fftSize) };
        this.applyVol(seat);
      }
      return p;
    },
    onAudio(seat, bytes) {
      if (seat === this.mySeat || !bytes.length) return;
      const ctx = this.ac(), p = this.peer(seat), now = ctx.currentTime;
      const ab = ctx.createBuffer(1, bytes.length, RATE), ch = ab.getChannelData(0);
      for (let i = 0; i < bytes.length; i++) ch[i] = MU[bytes[i]];
      if (p.next < now + 0.005) {               // axın yeni başlayır və ya paket gecikib
        if (now - p.last < 1.0) p.jit = Math.min(JIT_MAX, p.jit + 0.04); // danışıq ortasında boşluq: buferi böyüt
        p.next = now + p.jit;
        for (let i = 0; i < 64 && i < ch.length; i++) ch[i] *= i / 64; // klik olmasın
      } else if (p.next - now > LAT_MAX) return; // çox gecikmə yığılıb: paketi at, canlı qalsın
      else p.jit = Math.max(JIT_MIN, p.jit - 0.002);
      const src = ctx.createBufferSource(); src.buffer = ab; src.connect(p.gain); src.start(p.next);
      p.next += ab.duration; p.last = now;
    },

    // ---------- Səs səviyyəsi ----------
    setMasterVol(v) { this.masterVol = v; localStorage.setItem('okeyVol', v); for (const s in this.peers) this.applyVol(+s); },
    toggleMute(seat) { this.muted[seat] = !this.muted[seat]; this.applyVol(seat); return this.muted[seat]; },
    applyVol(seat) { const p = this.peers[seat]; if (p) p.gain.gain.value = this.muted[seat] ? 0 : this.masterVol * 1.4; },
    level(key) {
      const a = this.analysers[key]; if (!a) return 0;
      if (key === 'me' && !this.talking) return 0;
      a.an.getByteTimeDomainData(a.buf);
      let s = 0; for (const v of a.buf) { const x = (v - 128) / 128; s += x * x; }
      return Math.min(1, Math.sqrt(s / a.buf.length) * 6);
    }
  };
  window.Voice = Voice;
})();
