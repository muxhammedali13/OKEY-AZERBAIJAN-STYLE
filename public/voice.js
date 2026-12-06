// Bas-danış (push-to-talk) səsli danışıq: WebRTC, server yalnız siqnalları ötürür.
// Otağa girəndə hər kəslə dinləmə bağlantısı qurulur (mikrofon icazəsi lazım deyil).
// Mikrofon yalnız düymə basılı olanda göndərir; buraxanda trek söndürülür.
const Voice = {
  send: null, mySeat: -1, pcs: {}, mic: null, track: null, talking: false, started: false,
  denied: false, masterVol: +(localStorage.getItem('okeyVol') || 1), muted: {}, levels: {}, audioCtx: null, analysers: {},
  onLevel: null, onState: null,
  ice: [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }],

  // Otaqdakı bütün insanlarla bağlantı qur
  start(seats) {
    this.started = true;
    seats.forEach((s, i) => { if (s && !s.bot && i !== this.mySeat && !this.pcs[i]) this.signal(i, { kind: 'hello' }); });
  },
  // Yeni oyunçular gələndə
  sync(seats) {
    if (!this.started) return this.start(seats);
    for (const k in this.pcs) if (!seats[k] || seats[k].bot) this.close(+k);
  },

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
    this.track.enabled = false; // basılmayanda tam səssiz
    for (const pc of Object.values(this.pcs)) this.attachTrack(pc);
    this.watchLevel('me', this.mic);
    return true;
  },

  // Mikrofonu tam bağla (telefonda səs yenidən ucadan dinamikə keçsin). Danışanda ensureMic yenidən açır.
  releaseMic() {
    if (this.talking || !this.mic) return;
    this.mic.getTracks().forEach(t => t.stop());
    for (const pc of Object.values(this.pcs)) for (const t of pc.getTransceivers()) if (t.sender.track === this.track) t.sender.replaceTrack(null).catch(() => {});
    this.mic = null; this.track = null; delete this.analysers.me;
  },

  // Mikrofonu danışıqda razılaşdırılmış (mid-i olan) audio kanalına qoş.
  // Cavab verən tərəfdə yalnız təklifdən gələn kanal işləkdir — əvvəllər səhv kanala qoşulurdu (birtərəfli səs).
  attachTrack(pc) {
    if (!this.track) return;
    const trs = pc.getTransceivers().filter(t => t.receiver.track && t.receiver.track.kind === 'audio' && !t.stopped);
    const tr = trs.find(t => t.mid != null) || trs[0];
    if (tr) tr.sender.replaceTrack(this.track).catch(() => {});
  },

  async pttDown() {
    if (this.talking) return;
    await this.ensureMic();
    this.talking = true;
    this.track.enabled = true;
    this.send({ t: 'talk', on: true });
    this.onState && this.onState();
  },
  pttUp() {
    if (!this.talking) return;
    this.talking = false;
    if (this.track) this.track.enabled = false;
    this.send({ t: 'talk', on: false });
    this.onState && this.onState();
  },

  setMasterVol(v) {
    this.masterVol = v; localStorage.setItem('okeyVol', v);
    document.querySelectorAll('#audios audio').forEach(a => this.applyVol(a));
  },
  toggleMute(seat) {
    this.muted[seat] = !this.muted[seat];
    const a = document.getElementById('audio-' + seat); if (a) this.applyVol(a);
    return this.muted[seat];
  },
  applyVol(a) { const seat = +a.id.split('-')[1]; a.volume = this.muted[seat] ? 0 : this.masterVol; },

  signal(to, data) { this.send({ t: 'rtc', to, data }); },

  makePc(peer, offerer) {
    const pc = new RTCPeerConnection({ iceServers: this.ice });
    this.pcs[peer] = pc;
    // Təklif edən: göndərmə+qəbul kanalını əvvəlcədən yaradır (mikrofon sonra əlavə olunur, yenidən danışıq lazım deyil).
    // Cavab verən kanal yaratmır — təklifdəki kanalı götürür (bax handle 'offer').
    if (offerer) { pc.addTransceiver('audio', { direction: 'sendrecv' }); this.attachTrack(pc); }
    pc.onicecandidate = e => { if (e.candidate) this.signal(peer, { kind: 'ice', c: e.candidate }); };
    pc.ontrack = e => {
      let a = document.getElementById('audio-' + peer);
      if (!a) { a = document.createElement('audio'); a.id = 'audio-' + peer; a.autoplay = true; a.playsInline = true; document.getElementById('audios').appendChild(a); }
      const stream = e.streams[0] || new MediaStream([e.track]);
      a.srcObject = stream; this.applyVol(a);
      a.play().catch(() => {});
      this.watchLevel(peer, stream);
    };
    pc.onconnectionstatechange = () => {
      if (['failed', 'closed'].includes(pc.connectionState)) this.close(peer);
      this.onState && this.onState();
    };
    return pc;
  },

  close(peer) {
    const pc = this.pcs[peer];
    if (pc) { try { pc.close(); } catch {} delete this.pcs[peer]; }
    const a = document.getElementById('audio-' + peer); if (a) a.remove();
    delete this.analysers[peer];
  },

  // Danışanın səs səviyyəsi (göstərici üçün)
  watchLevel(key, stream) {
    try {
      if (!this.audioCtx) this.audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      const src = this.audioCtx.createMediaStreamSource(stream);
      const an = this.audioCtx.createAnalyser(); an.fftSize = 256;
      src.connect(an);
      this.analysers[key] = { an, buf: new Uint8Array(an.fftSize) };
    } catch {}
  },
  level(key) {
    const a = this.analysers[key]; if (!a) return 0;
    if (key === 'me' && !this.talking) return 0;
    a.an.getByteTimeDomainData(a.buf);
    let s = 0; for (const v of a.buf) { const x = (v - 128) / 128; s += x * x; }
    return Math.min(1, Math.sqrt(s / a.buf.length) * 6);
  },
  resumeAudio() {
    if (this.audioCtx && this.audioCtx.state === 'suspended') this.audioCtx.resume();
    document.querySelectorAll('#audios audio').forEach(a => a.play().catch(() => {}));
  },

  // Siqnalları ardıcıl işlə
  onSignal(from, d) { this.queue = (this.queue || Promise.resolve()).then(() => this.handle(from, d)); },

  // Qayda: kiçik nömrəli yer təklifi başladır (toqquşma olmasın)
  async offer(peer) {
    this.close(peer);
    const pc = this.makePc(peer, true);
    await pc.setLocalDescription(await pc.createOffer());
    this.signal(peer, { kind: 'offer', sdp: pc.localDescription });
  },

  async handle(from, d) {
    try {
      if (d.kind === 'hello') {            // "mən yeni gəldim"
        if (this.mySeat < from) await this.offer(from);
        else { this.close(from); this.signal(from, { kind: 'ready' }); }
      } else if (d.kind === 'ready') {
        if (this.mySeat < from && !this.pcs[from]) await this.offer(from);
      } else if (d.kind === 'offer') {
        this.close(from);
        const pc = this.makePc(from, false);
        await pc.setRemoteDescription(d.sdp);
        // Təklifdən gələn audio kanalı: həm qəbul, həm göndərmə + mikrofonu buna qoş
        for (const t of pc.getTransceivers()) if (t.receiver.track && t.receiver.track.kind === 'audio') t.direction = 'sendrecv';
        this.attachTrack(pc);
        await this.flushIce(pc);
        await pc.setLocalDescription(await pc.createAnswer());
        this.signal(from, { kind: 'answer', sdp: pc.localDescription });
      } else if (d.kind === 'answer') {
        const pc = this.pcs[from];
        if (pc && pc.signalingState === 'have-local-offer') { await pc.setRemoteDescription(d.sdp); await this.flushIce(pc); }
      } else if (d.kind === 'ice') {
        const pc = this.pcs[from];
        if (!pc) return;
        if (pc.remoteDescription) await pc.addIceCandidate(d.c);
        else (pc._pend = pc._pend || []).push(d.c);
      } else if (d.kind === 'bye') this.close(from);
    } catch (e) { console.warn('Səs xətası', e); }
  },

  async flushIce(pc) {
    const p = pc._pend || []; pc._pend = [];
    for (const c of p) { try { await pc.addIceCandidate(c); } catch {} }
  },

  connectedCount() { return Object.values(this.pcs).filter(pc => pc.connectionState === 'connected').length; }
};
window.Voice = Voice;
