// Okey 3D müştəri: şəbəkə və oyun vəziyyəti dəyişməyib, yalnız görüntü/səs/UI.
import * as THREE from 'three';
import { createWorld, rackSlot, flat, flatDown, discardPos, toWorld, seatQuat, autoQuality, QUALITY, RACK, DISCARD_LOCAL } from './3d/scene.js';
import { cellFor, CELL_BLANK } from './3d/textures.js';
import { TILE } from './3d/tiles.js';
import { Sfx } from './3d/sfx.js';

const R = window.OkeyRules;
const Voice = window.Voice;
const $ = id => document.getElementById(id);
const ICO = n => `<svg class="i" aria-hidden="true"><use href="#i-${n}"/></svg>`;
const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const S = {
  ws: null, pending: null, saved: JSON.parse(sessionStorage.getItem('okey') || 'null'),
  room: null, view: null, prev: null, you: -1,
  slots: new Map(), sel: new Set(), staged: [], fresh: new Set(),
  hover: null, drag: null, talk: {}, handNo: null, deal: false,
  flip: new Set(), // arxası üstə çevrilmiş (ağ görünən) okeylər — yalnız mənim ekranımda
  sbShow: {}       // kim hansı səsi basdı: seat -> {name, until}
};
let W = null; // 3D dünya

// ---------- Bağlantı ----------
function connect() {
  // Oyun serveri: config.js-də OKEY_SERVER yazılıbsa ora (məs. Netlify səhifəsi + Render serveri), yoxsa elə bu sayt
  const base = (window.OKEY_SERVER || location.origin).replace(/\/+$/, '');
  const ws = new WebSocket(base.replace(/^http/, 'ws'));
  S.ws = ws; ws.binaryType = 'arraybuffer';
  ws.onopen = () => {
    if (S.pending) { ws.send(JSON.stringify(S.pending)); S.pending = null; }
    else if (S.saved && S.room) ws.send(JSON.stringify({ t: 'join', code: S.saved.code, token: S.saved.token, name: S.saved.name }));
  };
  ws.onmessage = e => {
    if (typeof e.data !== 'string') { const u = new Uint8Array(e.data); if (u[1] === 1) Voice.onAudio(u[0], u.subarray(3)); return; } // [yer][növ][sıra][səs]
    onMsg(JSON.parse(e.data));
  };
  ws.onclose = () => { for (const k in Voice.pcs) Voice.close(+k); Voice.started = false; setTimeout(connect, 1500); };
}
function send(m) {
  if (S.ws && S.ws.readyState === 1) S.ws.send(JSON.stringify(m));
  else S.pending = m;
}
Voice.send = send; Voice.ws = () => S.ws;

function onMsg(m) {
  switch (m.t) {
    case 'token':
      S.saved = { code: m.code, token: m.token, name: $('name').value.trim() || (S.saved && S.saved.name) || 'Oyunçu' };
      sessionStorage.setItem('okey', JSON.stringify(S.saved));
      localStorage.setItem('okeyName', S.saved.name);
      history.replaceState(null, '', '?r=' + m.code);
      break;
    case 'room':
      S.room = m; S.you = m.you; Voice.mySeat = m.you;
      Voice.sync(m.seats);
      if (!m.started) { show('lobby'); renderLobby(); }
      else renderTop();
      renderVoicePanel();
      break;
    case 'state':
      S.prev = S.view; S.view = m.view;
      S.deadline = m.view.timeLeft != null ? performance.now() + m.view.timeLeft : null;
      if ($('game').classList.contains('hidden')) enterGame();
      onState();
      break;
    case 'err':
      toast(m.msg, true); Sfx.error();
      if (m.msg === 'Otaq tapılmadı') { sessionStorage.removeItem('okey'); S.saved = null; show('home'); }
      break;
    case 'toast': toast(m.msg); Sfx.error(); break;
    case 'left': goHome(); break;
    case 'talk': S.talk[m.seat] = m.on; break;
    case 'sb': Board.onSb(m); break;
    case 'rtc': Voice.onSignal(m.from, m.data); break;
    case 'chat':
      addChat(`<b>${esc(m.from)}:</b> ${esc(m.text)}`);
      if ($('chat').classList.contains('hidden')) $('chatToggle').classList.add('unread');
      break;
  }
}

// ---------- Çıxış: otaqdan / oyundan menyuya ----------
function goHome() {
  sessionStorage.removeItem('okey'); S.saved = null;
  location.href = location.pathname; // səhifə təmiz açılır (3D, mikrofon, bağlantılar bağlanır)
}
function leaveRoom() {
  const inGame = S.view && S.view.status !== 'gameOver' && !$('game').classList.contains('hidden');
  const others = S.room && S.room.seats.some((s, i) => s && !s.bot && i !== S.you);
  if (inGame && !confirm(others ? 'Oyundan çıxırsınız? Yerinizə bot oynayacaq.' : 'Oyundan çıxırsınız? Oyun bitəcək.')) return;
  if (S.ws && S.ws.readyState === 1) { S.ws.send(JSON.stringify({ t: 'leave' })); setTimeout(goHome, 1200); } // cavab gəlməsə də çıx
  else goHome();
}
$('leaveLobby').onclick = leaveRoom;
$('leaveGame').onclick = leaveRoom;

function show(id) { for (const s of ['home', 'lobby', 'game']) $(s).classList.toggle('hidden', s !== id); }
let toastT;
function toast(msg, err) {
  const t = $('toast'); t.textContent = msg; t.className = 'toast' + (err ? ' err' : '');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.add('hidden'), 2800);
}

// İlk toxunuşda səsi aç (brauzer qaydası)
window.addEventListener('pointerdown', () => { Sfx.init(); Voice.resumeAudio(); }, { capture: true });

// ---------- Giriş ----------
const params = new URLSearchParams(location.search);
$('name').value = (S.saved && S.saved.name) || localStorage.getItem('okeyName') || '';
if (params.get('r')) $('codeIn').value = params.get('r');
$('createBtn').onclick = () => {
  const name = $('name').value.trim(); if (!name) return toast('Adınızı yazın', true);
  send({ t: 'create', name, mode: document.querySelector('input[name=mode]:checked').value, target: +document.querySelector('input[name=target]:checked').value });
};
$('joinBtn').onclick = () => {
  const name = $('name').value.trim(); if (!name) return toast('Adınızı yazın', true);
  const code = $('codeIn').value.trim();
  send({ t: 'join', code, name, token: S.saved && S.saved.code === code ? S.saved.token : null });
};

// ---------- Lobbi ----------
const nameOf = i => (S.room && S.room.seats[i] ? S.room.seats[i].name : `Oyunçu ${i + 1}`);
function teamOf(i) { return S.room.mode === 'team' ? (i % 2 === 0 ? 'A komandası' : 'B komandası') : `Yer ${i + 1}`; }
function renderLobby() {
  const r = S.room;
  $('lobbyCode').textContent = r.code;
  $('lobbyMode').textContent = { team: '2-2: 1 və 3-cü yer A, 2 və 4-cü yer B komandası', duo: '1v1 (iki nəfər)', solo: '1-1-1-1 (təkbətək)' }[r.mode] + ` · ${r.target || 1001} xala qədər`;
  $('inviteLink').value = location.origin + '/?r=' + r.code;
  const box = $('seats'); box.innerHTML = '';
  r.seats.forEach((s, i) => {
    const d = el('div', 'seat' + (s ? ' filled' : ''));
    d.appendChild(el('div', 'team', teamOf(i)));
    d.appendChild(el('div', 'nm', s ? esc(s.name) + (i === S.you ? ' (siz)' : '') + (S.talk[i] ? ' · danışır' : '') + (!s.online ? ' · offline' : '') : 'Boş'));
    const b = el('div', 'btns');
    if (!s) { const mv = el('button', null, 'Bura keç'); mv.onclick = () => send({ t: 'seat', seat: i }); b.appendChild(mv); }
    if (S.you === r.host && (!s || s.bot)) { const bt = el('button', null, s ? 'Botu çıxar' : 'Bot qoy'); bt.onclick = () => send({ t: 'bot', seat: i }); b.appendChild(bt); }
    d.appendChild(b); box.appendChild(d);
  });
  const full = r.seats.every(Boolean);
  $('startBtn').classList.toggle('hidden', S.you !== r.host);
  $('startBtn').disabled = !full;
  $('lobbyHint').textContent = S.you === r.host
    ? (full ? 'Hamı hazırdır — başlada bilərsiniz.' : 'Linki dostlarınıza göndərin. Boş yerlərə bot qoya bilərsiniz.')
    : 'Otaq sahibinin oyunu başlatmasını gözləyin.';
}
$('copyBtn').onclick = () => navigator.clipboard.writeText($('inviteLink').value).then(() => toast('Link kopyalandı'));
$('startBtn').onclick = () => send({ t: 'start' });

// ---------- Bas-danış ----------
let pressT = 0, wasLocked = false;
async function pttDown(fromBtn) {
  clearTimeout(relT);
  if (fromBtn) { pressT = performance.now(); wasLocked = Voice.locked; }
  try { Sfx.init(); await Voice.pttDown(); Sfx.talkOn(); }
  catch (e) { toast(e.message || String(e), true); $('ptt').classList.add('denied'); }
  renderPtt();
}
const MOBILE = matchMedia('(pointer: coarse)').matches;
let relT;
function pttUp(fromBtn) {
  // Düyməyə qısa toxunuş: mikrofon açıq qalır (əlsiz danışıq); yenə toxunanda bağlanır
  if (fromBtn === true && Voice.talking && !wasLocked && performance.now() - pressT < 260) {
    if (!Voice.locked) { Voice.locked = true; renderPtt(); toast('Mikrofon açıq qaldı — bağlamaq üçün yenə toxunun'); }
    return;
  }
  if (Voice.locked && fromBtn !== true) return; // klaviatura/pəncərə hadisələri açıq mikrofonu bağlamasın
  if (Voice.talking) Sfx.talkOff(); Voice.pttUp(); renderPtt();
  // Telefonda mikrofon açıq qalanda səs qulaqlıq dinamikinə keçir — danışmayanda mikrofonu buraxırıq ki, səs ucadan (kalonkadan) gəlsin
  clearTimeout(relT); if (MOBILE) relT = setTimeout(() => { if (!Voice.talking) Voice.releaseMic(); }, 1500);
}
function renderPtt() {
  $('ptt').classList.toggle('on', Voice.talking);
  $('ptt').classList.toggle('locked', Voice.locked);
  $('ptt').querySelector('.ptt-label').textContent = Voice.locked ? 'Açıq' : 'Bas-danış';
  $('pttLobby').classList.toggle('on', Voice.talking);
  if (!Voice.denied) $('ptt').classList.remove('denied');
}
for (const b of [$('ptt'), $('pttLobby')]) {
  b.addEventListener('pointerdown', e => { e.preventDefault(); b.setPointerCapture(e.pointerId); pttDown(true); });
  b.addEventListener('pointerup', () => pttUp(true));
  b.addEventListener('pointercancel', () => pttUp(true));
  b.addEventListener('lostpointercapture', () => pttUp(true));
  b.addEventListener('contextmenu', e => e.preventDefault());
}
const typing = () => ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement && document.activeElement.tagName);
window.addEventListener('keydown', e => {
  if (typing() || e.repeat) return;
  if (e.code === 'KeyV' || e.code === 'Space') { e.preventDefault(); pttDown(); }
});
window.addEventListener('keyup', e => { if (e.code === 'KeyV' || e.code === 'Space') pttUp(); });
window.addEventListener('blur', pttUp);
Voice.onState = () => { renderPtt(); renderVoicePanel(); };

function renderVoicePanel() {
  if (!S.room) return;
  const box = $('voiceList'); box.innerHTML = '';
  S.room.seats.forEach((s, i) => {
    if (!s || s.bot || i === S.you) return;
    const ok = !!s.online;
    const row = el('div', 'vrow', `<span><span class="vdot ${ok ? 'ok' : ''}"></span>${esc(s.name)}</span>`);
    const b = el('button', 'sm', Voice.muted[i] ? ICO('mute') + 'Səssizdə' : ICO('volume') + 'Eşidilir');
    b.onclick = () => { Voice.toggleMute(i); renderVoicePanel(); };
    row.appendChild(b); box.appendChild(row);
  });
  if (!box.children.length) box.appendChild(el('div', 'dim small', 'Otaqda başqa insan yoxdur.'));
}
$('volRange').value = Voice.masterVol;
$('volRange').oninput = e => Voice.setMasterVol(+e.target.value);
$('voicePanelBtn').onclick = () => { $('voicePanel').classList.toggle('hidden'); $('settings').classList.add('hidden'); renderVoicePanel(); };
$('closeVoice').onclick = () => $('voicePanel').classList.add('hidden');

// ---------- Parametrlər ----------
$('settingsBtn').onclick = () => { $('settings').classList.toggle('hidden'); $('voicePanel').classList.add('hidden'); renderSettings(); };
$('closeSettings').onclick = () => $('settings').classList.add('hidden');
$('fxChk').checked = Sfx.fxOn; $('musicChk').checked = Sfx.musicOn;
$('fxChk').onchange = e => { Sfx.init(); Sfx.setFx(e.target.checked); };
$('musicChk').onchange = e => { Sfx.init(); Sfx.setMusic(e.target.checked); };
$('qualitySel').value = localStorage.getItem('okeyQuality') || 'auto';
$('qualitySel').onchange = e => { localStorage.setItem('okeyQuality', e.target.value); applyQuality(); };
function applyQuality() {
  if (!W) return;
  const v = $('qualitySel').value;
  W.fps.auto = v === 'auto';
  W.setQuality(v === 'auto' ? autoQuality() : v);
  renderSettings();
}
function renderSettings() { if (W) $('qualityNow').textContent = 'Hazırda: ' + QUALITY[W.getQuality()].label + ($('qualitySel').value === 'auto' ? ' (avtomatik)' : ''); }

// ---------- Söhbət ----------
function addChat(html) { const d = el('div', null, html); $('chatLog').appendChild(d); $('chatLog').scrollTop = 1e9; }
$('chatToggle').onclick = () => { $('chat').classList.toggle('hidden'); $('chatToggle').classList.remove('unread'); };
$('chatForm').onsubmit = e => { e.preventDefault(); const v = $('chatIn').value.trim(); if (v) send({ t: 'chat', text: v }); $('chatIn').value = ''; $('chatIn').blur(); };
$('viewBtn').onclick = () => W && W.fitCamera(true);

// ---------- Mikrofon icazəsi: sayta girəndə avtomatik soruşulur ----------
// Mikrofon açılır, amma track söndürülmüş qalır — səs yalnız mikrofon düyməsi basılanda gedir.
async function micState() {
  try { return (await navigator.permissions.query({ name: 'microphone' })).state; } catch { return 'prompt'; }
}
function unlockSound() { // səs icazəsi: brauzer yalnız toxunuşdan sonra dinamikdən səs buraxır
  try { Sfx.init(); } catch {}
  Voice.resumeAudio(); Board.ensure();
  try { const b = Board.ctx.createBuffer(1, 1, 22050), s = Board.ctx.createBufferSource(); s.buffer = b; s.connect(Board.ctx.destination); s.start(); } catch {}
}
async function askMic(auto) {
  const st = $('micState');
  st.className = 'mic-state'; st.textContent = 'Brauzer icazə soruşur…';
  try {
    await Voice.ensureMic();
    st.className = 'mic-state ok'; st.textContent = 'Hazırdır. Mikrofon düyməsini basıb saxla və danış.';
    renderPtt();
    if (MOBILE) Voice.releaseMic(); // icazə yadda qalır; mikrofon yalnız danışanda açılır
    setTimeout(() => $('micAsk').classList.add('hidden'), auto ? 1400 : 900);
  } catch (e) {
    st.className = 'mic-state bad';
    st.textContent = (await micState()) === 'denied'
      ? 'İcazə bağlıdır. Ünvan sətrindəki kilid işarəsinə toxunub Mikrofon bölməsində "İcazə ver" seçin, sonra səhifəni yeniləyin.'
      : (e.message || 'Mikrofon açılmadı');
  }
}
async function micOnEntry() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return; // https deyil və ya dəstək yoxdur
  if (sessionStorage.getItem('okeyMicLater')) return;
  const s = await micState();
  if (s === 'granted') { // mikrofon icazəsi var — yalnız səs (dinamik) üçün bir toxunuş istə
    if (!MOBILE) Voice.ensureMic().then(renderPtt).catch(() => {});
    $('micAsk').classList.remove('hidden');
    $('micState').className = 'mic-state ok'; $('micState').textContent = 'Mikrofon hazırdır. Səsi açmaq üçün "İcazə ver"ə toxun.';
    return;
  }
  $('micAsk').classList.remove('hidden');
  if (s === 'prompt') askMic(true); // brauzerin icazə pəncərəsi izahla birlikdə dərhal açılır
  else askMic(false);
}
$('micAllow').onclick = () => { unlockSound(); askMic(false); };
$('micLater').onclick = () => { unlockSound(); sessionStorage.setItem('okeyMicLater', '1'); $('micAsk').classList.add('hidden'); };

// ---------- Səs düymələri (soundboard): hamı eşidir; bir səs gedəndə başqaları gözləyir; hər oyunçu dəqiqədə bir ----------
const SB_COOLDOWN = 60000; // server də eyni qaydanı yoxlayır
const Board = {
  list: [], bufs: {}, ctx: null, gain: null, playing: {}, cdUntil: 0, busyUntil: 0, busyName: '',
  onSb(m) {
    const now = performance.now(), it = this.list[m.id];
    this.busyUntil = now + (m.dur || (it && it.dur) || 8) * 1000 + 300;
    this.busyName = it ? it.name : '';
    if (m.seat === S.you) this.cdUntil = now + (m.cd || SB_COOLDOWN);
    this.play(m.seat, m.id, m.dur);
    renderBoardState();
  },
  on: localStorage.getItem('okeySb') !== '0',
  vol: +(localStorage.getItem('okeySbVol') || 0.9),
  ensure() {
    if (!this.ctx) {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      this.gain = this.ctx.createGain(); this.gain.gain.value = this.vol; this.gain.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
  },
  buf(id) {
    this.ensure();
    if (!this.bufs[id]) {
      this.bufs[id] = fetch(this.list[id].file).then(r => r.arrayBuffer())
        .then(ab => new Promise((res, rej) => this.ctx.decodeAudioData(ab, res, rej)))
        .catch(e => { delete this.bufs[id]; throw e; });
    }
    return this.bufs[id];
  },
  async load() {
    try { this.list = await (await fetch('/sounds/list.json')).json(); } catch { this.list = []; }
    renderBoard();
  },
  prefetch() { this.list.forEach((_, i) => this.buf(i).catch(() => {})); },
  async play(seat, id, dur) {
    const it = this.list[id]; if (!it) return;
    S.sbShow[seat] = { name: it.name, until: performance.now() + Math.max(2600, (dur || it.dur || 0) * 1000) };
    const btn = $('board').querySelector(`[data-id="${id}"]`);
    if (btn) { btn.classList.remove('hit'); void btn.offsetWidth; btn.classList.add('hit'); }
    if (!this.on) return;
    try {
      const b = await this.buf(id);
      if (this.playing[seat]) try { this.playing[seat].stop(); } catch {}
      const src = this.ctx.createBufferSource(); src.buffer = b; src.connect(this.gain); src.start();
      this.playing[seat] = src;
      src.onended = () => { if (this.playing[seat] === src) delete this.playing[seat]; };
    } catch (e) { console.warn('Səs açılmadı', e); }
  },
  stopAll() { for (const k in this.playing) try { this.playing[k].stop(); } catch {} this.playing = {}; },
  press(id) {
    const now = performance.now();
    this.ensure();
    if (now < this.busyUntil) return toast(`Səs gedir — ${Math.ceil((this.busyUntil - now) / 1000)} saniyə gözləyin`, true);
    if (now < this.cdUntil) return toast(`Növbəti səs üçün ${Math.ceil((this.cdUntil - now) / 1000)} saniyə gözləyin`, true);
    send({ t: 'sb', id }); // vaxtlar serverin cavabı ('sb') gələndə qoyulur
  },
  setVol(v) { this.vol = v; localStorage.setItem('okeySbVol', v); if (this.gain) this.gain.gain.value = v; },
  setOn(on) { this.on = on; localStorage.setItem('okeySb', on ? '1' : '0'); if (!on) this.stopAll(); }
};
function renderBoard() {
  const box = $('boardList'); box.innerHTML = '';
  if (!Board.list.length) { box.appendChild(el('div', 'dim small', 'Səs yoxdur')); return; }
  Board.list.forEach(it => {
    const b = el('button', 'sbb', esc(it.name)); b.dataset.id = it.id; b.title = it.name;
    b.onclick = () => Board.press(it.id);
    box.appendChild(b);
  });
}
// Düymələrin vəziyyəti: səs gedir / mənim gözləmə vaxtım
function renderBoardState() {
  const now = performance.now(), b = $('board'), busy = now < Board.busyUntil, cd = now < Board.cdUntil;
  b.classList.toggle('cool', busy || cd);
  const lab = $('boardInfo');
  lab.textContent = busy ? `${Board.busyName || 'Səs'} · ${Math.ceil((Board.busyUntil - now) / 1000)} s`
    : cd ? `Növbəti səs: ${Math.ceil((Board.cdUntil - now) / 1000)} s` : '';
  lab.classList.toggle('hidden', !busy && !cd);
  const bar = b.querySelector('.board-cd');
  bar.style.transform = `scaleX(${cd ? (Board.cdUntil - now) / SB_COOLDOWN : 0})`;
}
setInterval(renderBoardState, 250);
$('boardToggle').onclick = () => $('board').classList.toggle('closed');
$('boardStop').onclick = () => Board.stopAll();
if (matchMedia('(max-width: 900px), (max-height: 500px)').matches) $('board').classList.add('closed');
$('sbChk').checked = Board.on; $('sbChk').onchange = e => Board.setOn(e.target.checked);
$('sbVol').value = Board.vol; $('sbVol').oninput = e => Board.setVol(+e.target.value);
window.addEventListener('pointerdown', () => { if (Board.ctx && Board.ctx.state === 'suspended') Board.ctx.resume(); }, { capture: true });
Board.load();

// ================= OYUN =================
const MODE_SHORT = { solo: '1-1-1-1', team: '2-2', duo: '1v1' };
// Oyunçu sayı: 4 və ya 2 (1v1). 1v1-də rəqib qarşıda oturur (rel 2) və o həm də "sol"dur.
const NP = () => (S.view ? S.view.players.length : S.room ? S.room.seats.length : 4);
const RELS = () => (NP() === 2 ? [0, 2] : [0, 1, 2, 3]);
const LEFT_REL = () => (NP() === 2 ? 2 : 3);
const relOf = seat => (NP() === 2 ? (seat === S.you ? 0 : 2) : (seat - S.you + 4) % 4);
const seatOf = rel => (NP() === 2 ? (rel === 0 ? S.you : 1 - S.you) : (S.you + rel) % 4);
const leftOfSeat = seat => (seat + NP() - 1) % NP();
const myTurn = () => S.view && S.view.status === 'playing' && S.view.turn === S.you;
const handMap = () => Object.fromEntries(S.view.hand.map(t => [t.id, t]));
const isJoker = t => R.isJoker(t, S.view.okey);

function enterGame() {
  show('game');
  Board.prefetch();
  if (W) { W.resize(); W.fitCamera(true); }
  if (matchMedia('(pointer: coarse)').matches && innerHeight > innerWidth) $('rotateHint').classList.remove('hidden');
}

// --- Istaka yuvaları ---
const SLOTS = RACK.slots * 2;
function occupied() { return new Set(S.slots.values()); }
function freeSlotFromRight() {
  const occ = occupied();
  for (let s = SLOTS - 1; s >= 0; s--) if (!occ.has(s)) {
    // ən sağdakı boşluq: solundakı dolu olsun və ya cərgənin əvvəli olsun
    return s;
  }
  return 0;
}
function firstFree() { const occ = occupied(); for (let s = 0; s < SLOTS; s++) if (!occ.has(s)) return s; return 0; }

function sortRack(mode) {
  const h = handMap();
  const ids = [...S.slots.keys()].filter(id => h[id]);
  const jok = ids.filter(id => isJoker(h[id]));
  const rest = ids.filter(id => !isJoker(h[id]));
  const e = id => R.eff(h[id], S.view.okey);
  let groups = [];
  if (mode === 'set') {
    rest.sort((a, b) => e(a).n - e(b).n || e(a).c - e(b).c);
    for (const id of rest) { const g = groups[groups.length - 1]; if (g && e(g[0]).n === e(id).n) g.push(id); else groups.push([id]); }
  } else if (mode === 'pair') {
    rest.sort((a, b) => e(a).c - e(b).c || e(a).n - e(b).n);
    const by = {}; rest.forEach(id => (by[e(id).c * 100 + e(id).n] = by[e(id).c * 100 + e(id).n] || []).push(id));
    const singles = [];
    Object.values(by).forEach(g => { while (g.length >= 2) groups.push(g.splice(0, 2)); singles.push(...g); });
    if (singles.length) groups.push(singles);
  } else {
    rest.sort((a, b) => e(a).c - e(b).c || e(a).n - e(b).n);
    for (const id of rest) {
      const g = groups[groups.length - 1], last = g && e(g[g.length - 1]);
      if (g && last.c === e(id).c && (e(id).n - last.n <= 1)) g.push(id); else groups.push([id]);
    }
  }
  if (jok.length) groups.push(jok);
  // Yuvalara düz: qruplar arasında bir boşluq
  S.slots.clear();
  let row = 0, col = 0;
  for (const g of groups) {
    if (col > 0 && col + g.length > RACK.slots) { row++; col = 0; }
    if (row > 1) { row = 1; col = Math.max(0, RACK.slots - g.length); }
    for (const id of g) { S.slots.set(id, Math.min(SLOTS - 1, row * RACK.slots + col)); col++; if (col >= RACK.slots) { row++; col = 0; } }
    col++;
  }
  // toqquşmaları həll et
  const used = new Set();
  for (const [id, s] of S.slots) { let x = s; while (used.has(x)) x = (x + 1) % SLOTS; used.add(x); S.slots.set(id, x); }
  Sfx.lay(4);
  layout();
}

function moveToSlot(id, target) {
  const occ = new Map([...S.slots].map(([k, v]) => [v, k]));
  const cur = S.slots.get(id);
  const other = occ.get(target);
  if (other != null && other !== id) {
    // eyni cərgədə sağa doğru boşluğa it, yoxdursa yerlərini dəyiş
    const row = Math.floor(target / RACK.slots), end = (row + 1) * RACK.slots;
    let free = -1; for (let s = target + 1; s < end; s++) if (!occ.has(s) || occ.get(s) === id) { free = s; break; }
    if (free >= 0) { for (let s = free; s > target; s--) { const k = occ.get(s - 1); if (k != null && k !== id) S.slots.set(k, s); } }
    else S.slots.set(other, cur);
  }
  S.slots.set(id, target);
}

// --- Vəziyyət dəyişəndə ---
function syncHand() {
  const v = S.view;
  const ids = v.hand.map(t => t.id), set = new Set(ids);
  const newHand = S.handNo !== v.handNo;
  if (newHand) { S.handNo = v.handNo; S.slots.clear(); S.staged = []; S.sel.clear(); S.fresh.clear(); S.flip.clear(); S.deal = true; }
  for (const id of [...S.slots.keys()]) if (!set.has(id)) S.slots.delete(id);
  for (const id of [...S.flip]) if (!set.has(id)) S.flip.delete(id);
  S.staged = S.staged.map(g => g.filter(id => set.has(id))).filter(g => g.length);
  const inStage = new Set(S.staged.flat());
  for (const id of ids) if (!S.slots.has(id) && !inStage.has(id)) {
    S.slots.set(id, freeSlotFromRight());
    if (!newHand) S.fresh.add(id);
  }
  for (const id of [...S.sel]) if (!set.has(id) || inStage.has(id)) S.sel.delete(id);
  for (const id of [...S.fresh]) if (!set.has(id)) S.fresh.delete(id);
  if (newHand) sortRack('run');
}

function onState() {
  const v = S.view, p = S.prev;
  syncHand();
  // Səslər
  if (S.deal) Sfx.shuffle();
  else if (p && p.handNo === v.handNo) {
    const dsum = x => x.discards.reduce((s, d) => s + d.count, 0);
    const tsum = x => x.table.reduce((s, m) => s + m.tiles.length, 0);
    if (tsum(v) > tsum(p)) Sfx.lay(tsum(v) - tsum(p));
    if (dsum(v) > dsum(p)) Sfx.discard();
    else if (v.hand.length > p.hand.length) Sfx.pick();
    if (p.status === 'playing' && v.status !== 'playing') {
      const r = v.result, mine = r.winner != null && (r.winner === S.you || (v.mode === 'team' && r.winner % 2 === S.you % 2));
      setTimeout(() => (mine ? Sfx.win() : Sfx.lose()), 400);
    }
  }
  if (v.turn === S.you && v.phase === 'draw' && !(p && p.turn === S.you)) S.fresh.clear();
  layout();
  renderHud();
  S.deal = false;
}

// --- 3D yerləşmə ---
const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
const PILE_C = V3(-1.6, 0, 0);
const IND_POS = V3(2.6, TILE.D / 2, 0);
function pilePos(k) {
  const stack = Math.floor(k / 4), h = k % 4;
  const c = stack % 4, r = Math.floor(stack / 4);
  return V3(PILE_C.x + (c - 1.5) * 1.15, TILE.D / 2 + h * TILE.D, PILE_C.z + (r - 1) * 1.6);
}
const TINT = {
  sel: new THREE.Color(1.0, 0.9, 0.62), hover: new THREE.Color(1.08, 1.06, 1.0), fresh: new THREE.Color(0.85, 0.95, 1.1),
  pin: new THREE.Color(1.1, 0.75, 0.85), can: new THREE.Color(1.12, 1.0, 0.7), dim: new THREE.Color(0.82, 0.82, 0.82)
};
const MELD_S = 0.78, MELD_STEP = 0.82, STAGE_S = 0.86;
let meldBoxes = [], stagedBoxes = [];

// Açılan əl: hər oyunçunun qrupları öz ıstakasının qabağında, piramida kimi —
// ən uzun sıra oyunçuya yaxın, mərkəzə doğru sıralar daralır, hamısı ortalanıb.
// Koordinatlar oyunçunun öz baxışındadır (o, +z tərəfdə oturur); masa 4 üçbucağa bölünür.
function pyramidLayout(melds, duo) {
  const sorted = melds.slice().sort((a, b) => b.tiles.length - a.tiles.length || a.id - b.id);
  const scales = [MELD_S, 0.66, 0.56, 0.48];
  for (let si = 0; si < scales.length; si++) {
    const sc = scales[si], k = sc / MELD_S, step = MELD_STEP * k, gap = 0.45 * k, dz = 1.25 * k;
    const rows = [];
    for (let z = 6.3; z > 3.7; z -= dz) rows.push({ z, hw: duo ? 8.2 : z - 0.6, items: [], w: 0 });
    const last = si === scales.length - 1;
    let ok = true;
    for (const m of sorted) {
      const w = m.tiles.length * step;
      let row = rows.find(r => r.w + (r.items.length ? gap : 0) + w <= 2 * r.hw);
      if (!row) { if (!last) { ok = false; break; } row = rows.reduce((a, b) => (b.w < a.w ? b : a)); }
      row.w += (row.items.length ? gap : 0) + w; row.items.push(m);
    }
    if (!ok) continue;
    const out = [];
    for (const r of rows) {
      let x = -r.w / 2;
      for (const m of r.items) {
        out.push({ m, tiles: m.tiles.map((t, i) => ({ t, x: x + step / 2 + i * step, z: r.z })) });
        x += m.tiles.length * step + gap;
      }
    }
    return { sc, out };
  }
}

function layout() {
  const v = S.view; if (!v || !W) return;
  const T = W.tiles, okey = v.okey;
  const prev = S.prev && S.prev.handNo === v.handNo ? S.prev : null;
  const deal = S.deal;
  const pileTop = pilePos(Math.max(0, v.pileCount));
  const leftSeat = seatOf(LEFT_REL());
  const tookFromLeft = prev && v.discards[leftSeat].count < prev.discards[leftSeat].count && v.hand.length > prev.hand.length;
  const tookSeat = prev ? v.players.map((_, i) => i).find(s => v.discards[leftOfSeat(s)].count < prev.discards[leftOfSeat(s)].count) : undefined;
  W.setSeats(RELS());
  const fromPile = { pos: pileTop, quat: flatDown(pileTop).quat };
  let dealI = 0;
  const spawn = (fromPos) => deal ? { from: { pos: PILE_C.clone().setY(1), quat: flatDown(PILE_C).quat }, delay: 0.04 * dealI++, dur: 0.6 } : fromPos ? { from: fromPos } : {};

  T.begin();

  // Yığın
  for (let k = 0; k < v.pileCount; k++) {
    const p = pilePos(k);
    T.set('p' + k, { ...flatDown(p), cell: CELL_BLANK, tint: myTurn() && v.phase === 'draw' && k === v.pileCount - 1 ? TINT.can : null });
  }
  // Göstərici
  const canFinish = myTurn() && v.phase === 'play' && v.hand.length === 1;
  T.set('t' + v.indicator.id, { ...flat(IND_POS.clone(), 0), cell: cellFor(v.indicator, okey), tint: canFinish ? TINT.can : null });
  // Bitirən daş göstəricinin üstündə (üzü aşağı)
  if (v.finishTile) { const fp = IND_POS.clone().setY(TILE.D * 1.5); T.set('t' + v.finishTile.id, { ...flatDown(fp), cell: CELL_BLANK }); }

  // Atılan daşlar
  for (let seat = 0; seat < v.discards.length; seat++) {
    const rel = relOf(seat), d = v.discards[seat];
    const under = Math.min(Math.max(0, d.count - 1), 5);
    for (let k = 0; k < under; k++) {
      const pp = discardPos(rel, k);
      T.set(`d${seat}_${k}`, { pos: pp, quat: flat(pp, 0).quat, cell: CELL_BLANK });
    }
    if (d.top) {
      const pp = discardPos(rel, under);
      const yaw = (((d.top.id * 37) % 11) - 5) * 0.025;
      const q = seatQuat(0).multiply(new THREE.Quaternion().setFromAxisAngle(V3(0, 1, 0), yaw));
      const canTake = seat === leftSeat && myTurn() && v.phase === 'draw';
      const fromRack = rackSlot(rel, 24);
      T.set('t' + d.top.id, { pos: pp, quat: q, cell: cellFor(d.top, okey), tint: canTake ? TINT.can : null, ...(T.get('t' + d.top.id) ? {} : { from: fromRack }) });
    }
  }

  // Rəqiblərin ıstakaları (arxası görünür)
  for (const rel of RELS().filter(r => r)) {
    const seat = seatOf(rel), cnt = v.players[seat].count;
    const before = prev ? prev.players[seat].count : cnt;
    const off = Math.floor((RACK.slots - Math.min(cnt, RACK.slots)) / 2);
    for (let k = 0; k < cnt; k++) {
      const slot = k < RACK.slots ? RACK.slots + off + k : k - RACK.slots;
      const s = rackSlot(rel, slot);
      const isNew = !T.get(`o${seat}_${k}`);
      const from = isNew && !deal && k >= before ? (tookSeat === seat ? { pos: discardPos(relOf(leftOfSeat(seat)), 0), quat: flat(V3(), 0).quat } : fromPile) : null;
      T.set(`o${seat}_${k}`, { ...s, cell: CELL_BLANK, ...spawn(from) });
    }
  }

  // Yerdəki qruplar
  meldBoxes = [];
  const fits = fitMelds();
  for (let owner = 0; owner < v.players.length; owner++) {
    const mine = v.table.filter(m => m.owner === owner); if (!mine.length) continue;
    const rel = relOf(owner), ownerRack = rackSlot(rel, 24);
    // Daşlar mənə oxunaqlı görünsün: qarşıdakının daşları düz, yandakılarınkı yuxarıdan aşağı oxunur
    const yaw = rel === 2 ? 0 : rel === 1 ? 3 : rel, mirror = rel === 1 || rel === 2 ? -1 : 1;
    const { sc, out } = pyramidLayout(mine, NP() === 2);
    const half = 0.62 * sc / MELD_S + 0.3;
    for (const { m, tiles } of out) {
      const canAdd = fits.includes(m);
      let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
      for (const { t, x, z } of tiles) {
        const pos = toWorld(rel, mirror * x, TILE.D / 2 * sc, z);
        const key = 't' + t.id;
        T.set(key, { ...flat(pos, yaw), scale: sc, cell: cellFor(t, okey), tint: canAdd ? TINT.can : null, ...(T.get(key) ? {} : { from: ownerRack }) });
        x0 = Math.min(x0, pos.x); x1 = Math.max(x1, pos.x); z0 = Math.min(z0, pos.z); z1 = Math.max(z1, pos.z);
      }
      meldBoxes.push({ id: m.id, kind: m.kind, x0: x0 - half, x1: x1 + half, z0: z0 - half, z1: z1 + half });
    }
  }

  // Hazırlanan (staged) qruplar — mənim qarşımda
  stagedBoxes = [];
  const h = handMap();
  let sx = -9.2, sz = 7.45;
  S.staged.forEach((g, gi) => {
    const w = g.length * 0.92 * STAGE_S;
    if (sx + w > 7.2) { sx = -9.2; sz -= 1.35; }
    g.forEach((id, i) => {
      const pos = V3(sx + (i + 0.5) * 0.92 * STAGE_S, TILE.D / 2 * STAGE_S + 0.05, sz);
      T.set('t' + id, { ...flat(pos, 0), scale: STAGE_S, cell: S.flip.has(id) ? CELL_BLANK : cellFor(h[id], okey) });
    });
    stagedBoxes.push({ gi, x0: sx, x1: sx + w, z: sz, ids: g });
    sx += w + 0.7;
  });

  // Mənim ıstakam
  for (const [id, slot] of S.slots) {
    const t = h[id]; if (!t) continue;
    const key = 't' + id;
    if (S.drag && S.drag.id === id && S.drag.moving) {
      T.set(key, { pos: S.drag.pos.clone(), quat: rackSlot(0, slot).quat, cell: S.flip.has(id) ? CELL_BLANK : cellFor(t, okey), follow: true, scale: 1.08, tint: TINT.sel });
      continue;
    }
    const lift = S.sel.has(id) ? 0.5 : S.hover === id ? 0.18 : 0;
    const s = rackSlot(0, slot, lift);
    const tint = S.sel.has(id) ? TINT.sel : v.pinned === id ? TINT.pin : S.fresh.has(id) ? TINT.fresh : S.hover === id ? TINT.hover : null;
    const from = T.get(key) ? null : (tookFromLeft ? { pos: discardPos(LEFT_REL(), 0), quat: flat(V3(), 0).quat } : fromPile);
    T.set(key, { ...s, cell: S.flip.has(id) ? CELL_BLANK : cellFor(t, okey), tint, dur: S.hover === id || lift ? 0.18 : 0.45, ...spawn(from) });
  }
  T.commit();
  W.setTurn(v.status === 'playing' ? relOf(v.turn) : -1);
  renderRackPoints();
}

// --- HUD ---
function renderTop() {
  const v = S.view; if (!v) return;
  $('gCode').textContent = S.room ? S.room.code : '';
  $('gHand').textContent = `· ${v.handNo}-ci əl · ${MODE_SHORT[v.mode] || v.mode} · ${v.target || 1001}`;
  const sc = $('scores'); sc.innerHTML = '';
  const min = Math.min(...v.standings.map(s => s.total));
  for (const s of v.standings) sc.appendChild(el('span', 'sc' + (s.total === min ? ' lead' : ''), `${esc(s.seats.map(nameOf).join(' + '))}: <b>${s.total}</b>`));
}

function statusText() {
  const v = S.view, me = v.players[S.you];
  if (v.status !== 'playing') return '';
  if (!myTurn()) return `Sıra: ${nameOf(v.turn)}`;
  if (v.phase === 'draw') return 'Sizin sıranız: yığından çəkin və ya soldan daşı götürün';
  if (v.pinned != null) return 'Soldan götürdüyünüz daşı yerə qoyun (və ya geri qaytarın)';
  if (!me.opened) return `Qrupları ıstakada yan-yana düzün (aralarında boşluq) və "Aç" basın (≥ ${v.threshold} xal və ya ${v.cfg.pairsMin} cüt), sonra daş atın`;
  if (v.hand.length === 1) return 'Sonuncu daşı göstəricinin üstünə aparın — əli bitirin';
  return 'Daş işlədin (daşı seçin, "İşlə" və ya iki dəfə toxunun) və ya qrup qoyun, sonra bir daş atın';
}

function renderHud() {
  const v = S.view, mt = myTurn(), me = v.players[S.you];
  renderTop();
  $('status').textContent = statusText();
  $('info').innerHTML =
    `Okey: <b style="color:${['#ff6b6b', '#ffc24a', '#6fa8ff', '#ddd'][v.okey.c]}">${R.COLOR_NAMES[v.okey.c]} ${v.okey.n}</b> · Yığında: <b>${v.pileCount}</b><br>` +
    `Açmaq üçün: <b>${v.threshold}</b> xal / <b>${v.cfg.pairsMin}</b> cüt` +
    (v.bigOpen ? '<br><b style="color:#ffab91">101+ açılıb — açmayana 102</b>' : '') +
    `<br><span class="dim">${esc(v.log[v.log.length - 1] || '')}</span>`;
  const left = v.discards[seatOf(LEFT_REL())].top;
  $('takeBtn').textContent = NP() === 2 ? 'Rəqibdən götür' : 'Soldan götür';
  const h = handMap(), selJ = [...S.sel].filter(id => h[id] && isJoker(h[id]));
  $('flipBtn').classList.toggle('hidden', !selJ.length && !S.flip.size);
  const canWork = mt && v.phase === 'play' && v.players[S.you].opened && v.table.some(m => m.kind !== 'pair');
  $('addBtn').classList.toggle('hidden', !canWork);
  $('addBtn').disabled = !fitMelds().length;
  $('discardBtn').textContent = v.hand.length === 1 && mt && v.phase === 'play' ? 'Bitir' : 'At';
  $('flipBtn').querySelector('span').textContent = selJ.length && selJ.every(id => S.flip.has(id)) ? 'Okeyi aç' : selJ.length ? 'Okeyi çevir' : 'Okeyləri aç';
  renderRackPoints();
  $('drawBtn').disabled = !(mt && v.phase === 'draw');
  $('takeBtn').disabled = !(mt && v.phase === 'draw' && left);
  $('returnBtn').classList.toggle('hidden', !(mt && v.pinned != null && !v.laid));
  $('groupBtn').disabled = S.sel.size < 2;
  $('layBtn').disabled = !(mt && v.phase === 'play');
  $('layBtn').textContent = me.opened ? 'Yerə qoy' : 'Aç';
  $('discardBtn').disabled = !(mt && v.phase === 'play' && S.sel.size === 1);
  renderOverlay();
}

// Ad etiketləri və hazırlanan qrup etiketləri (hər kadrda yerləşir)
const tagEls = {};
function tagFor(rel) {
  if (!tagEls[rel]) {
    const t = el('div', 'tag', '<span class="nm"></span><span class="bds"></span><span class="wave"><i></i><i></i><i></i><i></i><i></i></span>');
    $('labels').appendChild(t); tagEls[rel] = t;
  }
  return tagEls[rel];
}
const stagEls = [];
const projV = new THREE.Vector3();
function project(p) {
  projV.copy(p).project(W.camera);
  const c = W.renderer.domElement;
  return { x: (projV.x * 0.5 + 0.5) * c.clientWidth, y: (-projV.y * 0.5 + 0.5) * c.clientHeight, vis: projV.z < 1 };
}
// Növbənin qalan saniyəsi (server vaxtı bitəndə özü oynayır)
const secsLeft = () => (S.deadline == null ? null : Math.max(0, Math.ceil((S.deadline - performance.now()) / 1000)));
let lastTick = null;
function updateClock() {
  const v = S.view, s = secsLeft(), mine = myTurn();
  const st = $('status'), txt = statusText();
  const show = mine && s != null ? `${s} san · ${txt}` : txt;
  if (st.textContent !== show) st.textContent = show;
  st.classList.toggle('low', mine && s != null && s <= 10);
  if (mine && s != null && s <= 5 && s > 0 && s !== lastTick) { lastTick = s; Sfx.clack(); }
}
function updateLabels(t) {
  const v = S.view; if (!v || !W) return;
  updateClock();
  const rels = RELS();
  for (const r in tagEls) tagEls[r].style.display = rels.includes(+r) ? '' : 'none';
  for (const rel of rels) {
    const seat = seatOf(rel), p = v.players[seat], tag = tagFor(rel), info = S.room && S.room.seats[seat];
    const anchor = rel === 0 ? toWorld(0, -RACK.L / 2 - 1.2, 2.2, 11.6) : toWorld(rel, 0, 4.4, 10.6);
    const pr = project(anchor);
    // Ekrandan çıxmasın (telefonda qarşı oyunçunun adı yuxarıda qalır)
    const cw = W.renderer.domElement.clientWidth, ch = W.renderer.domElement.clientHeight;
    const hw = tag.offsetWidth / 2 + 6;
    tag.style.left = Math.min(cw - hw, Math.max(hw, pr.x)) + 'px';
    tag.style.top = Math.min(ch - 90, Math.max(rel === 2 ? 52 : 40, pr.y)) + 'px';
    tag.classList.toggle('turn', v.status === 'playing' && v.turn === seat);
    const talking = rel === 0 ? Voice.talking : !!S.talk[seat];
    tag.classList.toggle('talking', talking);
    tag.querySelector('.nm').textContent = nameOf(seat);
    const secs = secsLeft();
    const bds = (v.status === 'playing' && v.turn === seat && secs != null ? `<span class="bd clock${secs <= 10 ? ' low' : ''}">${secs}s</span>` : '') +
      (rel ? `<span class="bd">${p.count}</span>` : '') +
      (p.opened ? `<span class="bd open">${p.openType === 'pairs' ? p.openValue + ' cüt' : p.openValue}</span>` : '') +
      (rel && v.mode === 'team' && seat % 2 === S.you % 2 ? '<span class="bd mate">yoldaş</span>' : '') +
      (info && !info.bot && !info.online ? '<span class="bd off">offline</span>' : '') +
      (S.sbShow[seat] && S.sbShow[seat].until > performance.now() ? `<span class="bd sb">${esc(S.sbShow[seat].name)}</span>` : '');
    const box = tag.querySelector('.bds'); if (box.innerHTML !== bds) box.innerHTML = bds;
    if (talking) {
      const lv = Voice.level(rel === 0 ? 'me' : seat);
      tag.querySelectorAll('.wave i').forEach((b, i) => (b.style.height = (3 + Math.max(lv, 0.15) * 11 * (0.6 + 0.4 * Math.abs(Math.sin(t * 9 + i * 1.7)))) + 'px'));
    }
  }
  // hazırlanan qruplar
  stagedBoxes.forEach((b, i) => {
    let e = stagEls[i];
    if (!e) { e = el('div', 'stag'); $('labels').appendChild(e); stagEls[i] = e; }
    const info = stagedInfo(b.ids);
    e.textContent = info.label; e.className = 'stag' + (info.ok ? '' : ' bad'); e.style.display = '';
    const pr = project(V3((b.x0 + b.x1) / 2, 0.1, b.z + 0.75));
    e.style.left = pr.x + 'px'; e.style.top = pr.y + 'px';
  });
  for (let i = stagedBoxes.length; i < stagEls.length; i++) stagEls[i].style.display = 'none';
}

// Istakada düzülmüş qrupların cəmi: hər cərgədə yan-yana duran daşlar bir qrupdur (boşluq ayırır).
// 3+ daşlı keçərli seriya/per xalı toplanır, 2 daşlı düzgün cütlər ayrıca sayılır. Hazırlanan qruplar da daxildir.
function rackGroups() {
  const bySlot = new Map([...S.slots].map(([id, s]) => [s, id]));
  const groups = [];
  for (let row = 0; row < 2; row++) {
    let cur = [];
    for (let c = 0; c <= RACK.slots; c++) {
      const id = c < RACK.slots ? bySlot.get(row * RACK.slots + c) : undefined;
      if (id != null) cur.push(id); else { if (cur.length) groups.push(cur); cur = []; }
    }
  }
  return groups;
}
// Yan-yana duran daşları ən çox xal verən keçərli qruplara böl (məs. 5·10·10·10 → 10-10-10, 5 tək qalır)
function bestSplit(ids) {
  const v = S.view, h = handMap(), n = ids.length;
  const best = new Array(n + 1).fill(null); best[0] = { val: 0, groups: [] };
  for (let i = 1; i <= n; i++) {
    let b = { val: best[i - 1].val, groups: best[i - 1].groups }; // i-1-ci daş tək qalır
    for (let j = Math.max(0, i - 13); j <= i - 3; j++) {
      const seg = ids.slice(j, i), r = R.classify(seg.map(id => h[id]), v.okey);
      if (r && best[j].val + r.value > b.val) b = { val: best[j].val + r.value, groups: [...best[j].groups, seg] };
    }
    best[i] = b;
  }
  return best[n];
}
// Istakadakı (və hazırlanan) keçərli qruplar və cütlər
function rackMelds() {
  const v = S.view, h = handMap();
  const melds = [], pairs = [];
  let sum = 0;
  for (const g0 of rackGroups().concat(S.staged)) {
    const g = g0.filter(id => h[id]); // yenidən qoşulanda köhnə yer məlumatı ola bilər
    if (g.length === 2) { if (R.checkPair(g.map(id => h[id]), v.okey)) pairs.push(g); continue; }
    const b = bestSplit(g); sum += b.val; melds.push(...b.groups);
  }
  return { melds, pairs, sum };
}
function rackPoints() {
  const { melds, pairs, sum } = rackMelds();
  return { sum, groups: melds.length, pairs: pairs.length };
}
function renderRackPoints() {
  const v = S.view, box = $('rackPts'); if (!v || v.status !== 'playing') { box.classList.add('hidden'); return; }
  const { sum, groups, pairs } = rackPoints();
  const me = v.players[S.you];
  box.classList.remove('hidden');
  box.innerHTML = `Istakada: <b>${sum}</b> xal` + (groups ? ` <span class="dim">· ${groups} qrup</span>` : '') + (pairs ? ` <span class="dim">· ${pairs} cüt</span>` : '');
  box.classList.toggle('ok', !me.opened && (sum >= v.threshold || pairs >= v.cfg.pairsMin));
}

function stagedInfo(g) {
  const v = S.view, h = handMap();
  const ts = g.map(id => h[id]).filter(Boolean);
  if (ts.length === 2) return R.checkPair(ts, v.okey) ? { ok: true, label: 'cüt' } : { ok: false, label: 'cüt deyil' };
  const r = R.classify(ts, v.okey);
  return r ? { ok: true, label: `${r.kind === 'run' ? 'seriya' : 'per'} · ${r.value}` } : { ok: false, label: 'keçərsiz' };
}

// --- Daş işləmək: seçilmiş daşların uyğun gəldiyi qruplar ---
function selIds() { return [...S.slots].filter(([id]) => S.sel.has(id)).sort((a, b) => a[1] - b[1]).map(([id]) => id); }
function fitMelds(ids = selIds()) {
  const v = S.view; if (!v || !ids.length || !myTurn() || v.phase !== 'play' || !v.players[S.you].opened) return [];
  const h = handMap(), ts = ids.map(id => h[id]); if (ts.some(t => !t)) return [];
  return v.table.filter(m => m.kind !== 'pair' && (R.tryExtend(m, m.tiles, ts, v.okey) || (ts.length > 1 && R.tryExtend(m, m.tiles, ts.slice().reverse(), v.okey))));
}
function addTo(m, ids) {
  const h = handMap(), ts = ids.map(id => h[id]);
  const order = R.tryExtend(m, m.tiles, ts, S.view.okey) ? ids : ids.slice().reverse();
  act({ type: 'add', meldId: m.id, tiles: order });
}
function isle(ids = selIds()) { // ən uyğun qrupa işlə
  if (!ids.length) return toast('Əvvəlcə ıstakadan işləyəcəyiniz daşı seçin');
  const f = fitMelds(ids);
  if (!f.length) return toast('Bu daş heç bir qrupa uyğun gəlmir', true);
  addTo(f[0], ids);
}
$('addBtn').onclick = () => isle();

// --- Hərəkətlər ---
function act(a) { Sfx.init(); send({ t: 'act', a }); if (['discard', 'lay', 'add', 'grab', 'finish'].includes(a.type)) S.sel.clear(); }
function finishWith(id) {
  const v = S.view;
  if (!myTurn() || v.phase !== 'play') return toast('Sıra sizdə deyil və ya əvvəlcə daş götürün', true);
  if (v.hand.length !== 1) return toast('Bitirmək üçün əvvəlcə bütün daşları yerə açın — sonuncu daşı göstəriciyə aparın', true);
  act({ type: 'finish', tile: id });
}
$('drawBtn').onclick = () => act({ type: 'draw' });
$('takeBtn').onclick = () => act({ type: 'take' });
$('returnBtn').onclick = () => act({ type: 'return' });
$('groupBtn').onclick = () => {
  const ids = [...S.slots].filter(([id]) => S.sel.has(id)).sort((a, b) => a[1] - b[1]).map(([id]) => id);
  if (ids.length < 2) return;
  S.staged.push(ids);
  ids.forEach(id => S.slots.delete(id));
  S.sel.clear(); Sfx.lay(ids.length);
  layout(); renderHud();
};
$('layBtn').onclick = () => {
  const v = S.view, me = v.players[S.you];
  if (S.staged.length) { // əl ilə hazırlanmış qruplar
    const pairs = S.staged.every(g => g.length === 2);
    if (!pairs && S.staged.some(g => g.length === 2)) return toast('Cütləri və seriyaları birlikdə qoymaq olmaz', true);
    return act({ type: 'lay', melds: S.staged, pairs });
  }
  // Istakada yan-yana düzülmüş qrupları birbaşa aç / yerə qoy
  const { melds, pairs, sum } = rackMelds();
  const pairMode = me.opened ? me.openType === 'pairs' : (sum < v.threshold && pairs.length >= v.cfg.pairsMin);
  if (pairMode) { if (!pairs.length) return toast('Istakada cüt yoxdur', true); return act({ type: 'lay', melds: pairs, pairs: true }); }
  if (!melds.length) return toast('Istakada keçərli qrup yoxdur — daşları yan-yana düzün (qruplar arasında boşluq)', true);
  if (!me.opened && sum < v.threshold) return toast(`Açmaq üçün ${v.threshold} xal lazımdır, ıstakada ${sum} var`, true);
  act({ type: 'lay', melds, pairs: false });
};
$('discardBtn').onclick = () => { const [id] = [...S.sel]; if (S.view.hand.length === 1) return finishWith(id); act({ type: 'discard', tile: id }); };
// Okeyi arxası üstə çevir (ağ görünür) — yalnız öz ekranında, oyun qaydasına təsir etmir
$('flipBtn').onclick = () => {
  const h = handMap(), selJ = [...S.sel].filter(id => h[id] && isJoker(h[id]));
  if (!selJ.length) S.flip.clear();
  else if (selJ.every(id => S.flip.has(id))) selJ.forEach(id => S.flip.delete(id));
  else selJ.forEach(id => S.flip.add(id));
  S.sel.clear(); Sfx.place(); layout(); renderHud();
};
$('sortRun').onclick = () => sortRack('run');
$('sortSet').onclick = () => sortRack('set');
$('sortPair').onclick = () => sortRack('pair');

function unstage(gi) {
  const g = S.staged.splice(gi, 1)[0];
  for (const id of g) S.slots.set(id, firstFree());
  Sfx.place(); layout(); renderHud();
}

// --- 3D toxunuş / siçan ---
const ray = new THREE.Raycaster();
const ndc = new THREE.Vector2();
const dragPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -3.0);
function setRay(e) {
  const c = W.renderer.domElement, r = c.getBoundingClientRect();
  ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ndc, W.camera);
}
function pickKey(e) { setRay(e); return W.tiles.pick(ray); }
function planePoint(e, y = 3.0) { setRay(e); dragPlane.constant = -y; const p = new THREE.Vector3(); return ray.ray.intersectPlane(dragPlane, p) ? p : null; }

function classify(key) {
  const v = S.view; if (!key || !v) return null;
  if (key[0] === 'p') return { type: 'pile' };
  if (key[0] === 'd') return { type: 'discard', seat: +key.slice(1).split('_')[0] };
  if (key[0] === 'o') return { type: 'opp' };
  const id = +key.slice(1);
  if (S.slots.has(id)) return { type: 'mine', id };
  const sg = stagedBoxes.find(b => b.ids.includes(id)); if (sg) return { type: 'staged', gi: sg.gi };
  const m = v.table.find(m => m.tiles.some(t => t.id === id)); if (m) return { type: 'meld', meld: m };
  if (id === v.indicator.id) return { type: 'indicator' };
  for (let s = 0; s < v.discards.length; s++) if (v.discards[s].top && v.discards[s].top.id === id) return { type: 'discard', seat: s };
  return null;
}

function bindInput(canvas) {
  canvas.addEventListener('pointerdown', e => {
    if (!S.view) return;
    const c = classify(pickKey(e));
    if (!c) return; // kamera fırlanması
    W.controls.enabled = false;
    S.drag = { id: c.type === 'mine' ? c.id : null, c, x: e.clientX, y: e.clientY, moving: false, pid: e.pointerId, pos: new THREE.Vector3() };
    try { canvas.setPointerCapture(e.pointerId); } catch {}
  }, { capture: true });

  canvas.addEventListener('pointermove', e => {
    if (S.drag) {
      const d = S.drag;
      if (d.id != null && !d.moving && Math.hypot(e.clientX - d.x, e.clientY - d.y) > 8) { d.moving = true; Sfx.pick(); }
      if (d.moving) { const p = planePoint(e); if (p) { d.pos.copy(p); layout(); } }
      return;
    }
    if (e.pointerType === 'mouse' && S.view) {
      const c = classify(pickKey(e));
      const h = c && c.type === 'mine' ? c.id : null;
      canvas.style.cursor = c && ['mine', 'staged', 'pile', 'discard', 'meld'].includes(c.type) ? 'pointer' : 'grab';
      if (h !== S.hover) { S.hover = h; layout(); }
    }
  });

  const end = e => {
    const d = S.drag; S.drag = null;
    W.controls.enabled = true;
    if (!d) return;
    const v = S.view;
    if (!d.moving) return tap(d.c);
    // Sürüşdürmə bitdi: hara buraxıldı?
    const p = planePoint(e, 0) || d.pos;
    const dz = Math.hypot(p.x - DISCARD_LOCAL.x, p.z - DISCARD_LOCAL.z);
    const meld = meldBoxes.find(b => p.x > b.x0 && p.x < b.x1 && p.z > b.z0 && p.z < b.z1);
    const di = Math.hypot(p.x - IND_POS.x, p.z - IND_POS.z);
    if (di < 1.5 && v.phase === 'play') finishWith(d.id); // sonuncu daş göstəriciyə — bitir
    else if (dz < 2.2 && myTurn() && v.phase === 'play') { if (v.hand.length === 1) finishWith(d.id); else act({ type: 'discard', tile: d.id }); }
    else if (meld && myTurn() && v.phase === 'play' && v.players[S.you].opened && meld.kind !== 'pair') {
      const ids = [...new Set([...selIds(), d.id])];
      const m = v.table.find(x => x.id === meld.id);
      if (m) addTo(m, ids);
    } else {
      const pr = planePoint(e, 1.6) || p;
      if (pr.z > 9.0 && Math.abs(pr.x) < RACK.L / 2 + 1) {
        const row = pr.z < 11.0 ? 0 : 1;
        const i = Math.max(0, Math.min(RACK.slots - 1, Math.round(pr.x / RACK.gap + (RACK.slots - 1) / 2)));
        moveToSlot(d.id, row * RACK.slots + i);
      }
      Sfx.place();
    }
    S.fresh.delete(d.id);
    layout(); renderHud();
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  canvas.addEventListener('pointerleave', () => { if (S.hover != null && !S.drag) { S.hover = null; layout(); } });
}

let lastTap = { id: null, t: 0 };
function tap(c) {
  const v = S.view, mt = myTurn();
  switch (c.type) {
    case 'mine': {
      const now = performance.now(), dbl = lastTap.id === c.id && now - lastTap.t < 380;
      lastTap = { id: c.id, t: now };
      if (dbl) { // iki dəfə toxun: daşı uyğun qrupa işlə
        S.sel.clear(); S.sel.add(c.id);
        if (fitMelds([c.id]).length) { isle([c.id]); break; }
      } else if (S.sel.has(c.id)) S.sel.delete(c.id); else S.sel.add(c.id);
      S.fresh.delete(c.id); Sfx.pick(); break;
    }
    case 'indicator':
      if (S.sel.size === 1) finishWith([...S.sel][0]);
      else if (myTurn() && v.phase === 'play' && v.hand.length === 1) finishWith(v.hand[0].id);
      break;
    case 'staged': unstage(c.gi); return;
    case 'pile': if (mt && v.phase === 'draw') act({ type: 'draw' }); break;
    case 'discard': {
      const top = v.discards[c.seat] && v.discards[c.seat].top;
      if (c.seat === seatOf(LEFT_REL()) && mt && v.phase === 'draw') act({ type: 'take' });
      // səhvən atılmış okey: atandan başqa hamı götürməyə cəhd edə bilər (vaxtı server yoxlayır)
      else if (top && c.seat !== S.you && isJoker(top)) {
        if (S.sel.size !== 1) toast('Okeyi götürmək üçün əvvəlcə əlinizdən onun yerinə qoyacağınız bir daşı seçin, sonra okeyə toxunun');
        else act({ type: 'grab', tile: [...S.sel][0] });
      }
      break;
    }
    case 'meld': // daş işləmək: istənilən oyunçunun yerdəki qrupuna (öz və ya rəqib)
      if (!mt || v.phase !== 'play') break;
      if (!v.players[S.you].opened) { toast('Daş işləmək üçün əvvəlcə açmalısınız', true); break; }
      if (!S.sel.size) { toast('Əvvəlcə ıstakadan daşı seçin, sonra yerdəki qrupa toxunun (və ya daşı qrupun üstünə sürüşdürün)'); break; }
      addTo(c.meld, selIds());
      break;
  }
  layout(); renderHud();
}

// --- Əl sonu ---
function miniTile(t) {
  const v = S.view;
  if (t.fake) return `<span class="mt fk">★</span>`;
  const o = v.okey, ind = o && t.c === o.c && t.n === (o.n === 1 ? 13 : o.n - 1);
  return `<span class="mt c${t.c}${R.isJoker(t, v.okey) ? ' jk' : ''}${ind ? ' ind' : ''}">${t.n}</span>`;
}
let overlayFor = null;
function renderOverlay() {
  const v = S.view, ov = $('overlay');
  if (v.status === 'playing' || !v.result) { ov.classList.add('hidden'); overlayFor = null; return; }
  const key = v.handNo + v.status;
  if (overlayFor === key) return;
  overlayFor = key;
  setTimeout(() => ov.classList.remove('hidden'), 900); // daşlar otursun
  const r = v.result;
  const type = { normal: 'adi bitirdi', okey: 'okeylə bitirdi (×4)', pairs: 'cütlə bitirdi (×4)', draw: 'yığın bitdi — heç-heçə' }[r.type];
  let html = `<h2>${v.status === 'gameOver' ? 'Oyun bitdi' : v.handNo + '-ci əl bitdi'}</h2>`;
  html += `<p>${r.winner != null ? '<b>' + esc(nameOf(r.winner)) + '</b> ' : ''}${type}</p>`;
  if (r.gameWinner) html += `<p style="font-size:20px">Qalib: <b>${r.gameWinner.map(s => esc(nameOf(s))).join(' və ')}</b></p>`;
  html += '<table class="res-table"><tr><th>Oyunçu</th><th>Əldə qalan</th><th>Hesab</th><th>Xal</th><th>Cəmi</th></tr>';
  for (const row of r.rows) {
    const i = row.seat;
    const hand = i === S.you ? v.hand : (v.players[i].hand || []);
    html += `<tr><td>${esc(nameOf(i))}</td><td><div class="res-hand">${hand.map(miniTile).join('')}</div></td><td>${esc(row.note)}</td><td>+${row.pts}</td><td><b>${v.players[i].total}</b></td></tr>`;
  }
  html += '</table>';
  html += `<details><summary>Əllərin tarixçəsi</summary><table class="res-table"><tr><th>Əl</th>${v.players.map((_, i) => i).map(i => '<th>' + esc(nameOf(i)) + '</th>').join('')}</tr>` +
    v.history.map(hh => `<tr><td>${hh.hand}</td>${hh.rows.map(x => '<td>' + x.pts + '</td>').join('')}</tr>`).join('') + '</table></details>';
  const isHost = S.room && S.you === S.room.host;
  if (v.status === 'handEnd') html += '<p><button class="primary big" id="nextBtn">Növbəti əl</button></p>';
  else html += isHost ? '<p><button class="primary big" id="nextBtn">Yeni oyun</button></p>' : '<p>Otaq sahibi yeni oyun başlada bilər.</p>';
  $('overlayCard').innerHTML = html;
  const nb = $('nextBtn'); if (nb) nb.onclick = () => { ov.classList.add('hidden'); send({ t: 'next' }); };
}

// ---------- Başlanğıc: 3D dünyanı yüklə ----------
async function boot() {
  const setP = (p, txt) => { $('loadFill').style.width = Math.round(p * 100) + '%'; $('loadText').textContent = txt; };
  try {
    W = await createWorld($('gl'), setP);
    W.hooks.onFit = () => layout();
    W.fps.onDrop = q => { renderSettings(); toast('Qrafika avtomatik ' + QUALITY[q].label + ' səviyyəsinə endirildi'); };
    applyQuality();
    bindInput(W.renderer.domElement);
  } catch (e) {
    console.error(e);
    $('loadText').textContent = '3D açılmadı: ' + (e.message || e);
  }
  setP(1, 'Hazırdır');
  $('loading').classList.add('done');
  setTimeout(() => $('loading').remove(), 700);
  if ($('game').classList.contains('hidden') && $('lobby').classList.contains('hidden')) show('home');
  micOnEntry();
  if (S.view) { enterGame(); onState(); }

  addEventListener('resize', () => W && W.resize());
  let last = performance.now();
  const loop = now => {
    requestAnimationFrame(loop);
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    if (!W || $('game').classList.contains('hidden')) return;
    const t = now / 1000;
    W.setBottomInset($('game').querySelector('.hud-bottom').offsetHeight);
    const topH = $('game').querySelector('.hud-top').offsetHeight + 4;
    $('info').style.top = topH + 'px'; $('rackPts').style.top = topH + 'px';
    const inf = $('info'), bTop = (inf.offsetHeight ? topH + inf.offsetHeight : topH) + 6;
    $('board').style.top = bTop + 'px'; $('board').style.maxHeight = `calc(56vh - ${bTop - 40}px)`;
    W.tiles.update(dt);
    const v = S.view, mt = myTurn();
    W.setHint('pile', v && mt && v.phase === 'draw', t);
    for (let rel = 0; rel < 4; rel++) W.setHint('d' + rel, v && mt && ((rel === 0 && v.phase === 'play') || (rel === LEFT_REL() && v.phase === 'draw' && v.discards[seatOf(LEFT_REL())].top)), t);
    W.render(dt);
    updateLabels(t);
  };
  requestAnimationFrame(loop);
}

window.__okey = { S, world: () => W }; // sazlama üçün

// Əvvəlki otağa avtomatik qayıt
if (S.saved && (!params.get('r') || params.get('r') === S.saved.code)) S.pending = { t: 'join', code: S.saved.code, token: S.saved.token, name: S.saved.name };
connect();
boot();
