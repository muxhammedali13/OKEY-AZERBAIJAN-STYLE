// Okey online serveri: statik fayllar + WebSocket (oyun və səs siqnalları).
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const { Game } = require('./game.js');
const bot = require('./bot.js');

const PORT = process.env.PORT || 3000;
const PUB = path.join(__dirname, 'public');
const THREE_DIR = path.join(__dirname, 'node_modules', 'three');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.ogg': 'audio/ogg',
  '.opus': 'audio/ogg', '.wav': 'audio/wav', '.webm': 'audio/webm', '.mp4': 'video/mp4', '.mov': 'video/quicktime'
};

// Səs düymələri (yalnız səsi istifadə olunur — video fayldan da)
const SOUND_DIR = path.join(__dirname, 'public', 'sounds');
const SOUND_COOLDOWN = 60000; // ms — bir oyunçu dəqiqədə bir səs ata bilər
const soundList = () => require('./sounds.js').soundList(SOUND_DIR);

const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/') p = '/index.html';
  if (p === '/sounds/list.json') { // səs düymələri: public/sounds qovluğundakı fayllar
    const list = soundList();
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache' });
    return res.end(JSON.stringify(list));
  }
  let base = PUB, rel = p;
  if (p.startsWith('/vendor/three/')) { base = THREE_DIR; rel = p.slice('/vendor/three/'.length); }
  const file = path.normalize(path.join(base, rel));
  if (!file.startsWith(base)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Tapılmadı'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
});

const wss = new WebSocketServer({ server });
const rooms = new Map();

function code() {
  let c;
  do c = String(Math.floor(1000 + Math.random() * 9000)); while (rooms.has(c));
  return c;
}

function send(ws, msg) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg)); }

function lobby(room) {
  return {
    t: 'room', code: room.code, mode: room.mode, target: room.target, started: !!room.game,
    seats: room.seats.map(s => s ? { name: s.name, bot: !!s.bot, online: !!(s.bot || (s.ws && s.ws.readyState === 1)), voice: !!s.voice } : null),
    host: room.host
  };
}

function broadcast(room) {
  const lb = lobby(room);
  room.seats.forEach((s, i) => {
    if (!s || s.bot) return;
    send(s.ws, { ...lb, you: i });
    if (room.game) send(s.ws, { t: 'state', view: room.game.view(i) });
  });
}

// Növbə vaxtı bitəndə oyunçu üçün avtomatik oynayır (35 s, açanda +15 s)
function scheduleClock(room) {
  clearTimeout(room.clockTimer);
  const g = room.game;
  if (!g || g.status !== 'playing') return;
  const turn = g.turn, deadline = g.deadline;
  room.clockTimer = setTimeout(() => {
    if (room.game !== g || g.status !== 'playing' || g.turn !== turn) return;
    if (g.deadline !== deadline) return scheduleClock(room); // vaxt artırılıb
    try { const r = g.autoPlay(turn); if (r && r.penalty) toastAll(room, `${room.seats[turn].name}: işlək daş atdı, +51 cərimə`); } catch (e) { console.error(e); }
    broadcast(room);
    scheduleBots(room);
  }, Math.max(0, deadline - Date.now()) + 60);
}
function toastAll(room, msg) { for (const s of room.seats) if (s && !s.bot) send(s.ws, { t: 'toast', msg }); }

function scheduleBots(room) {
  clearTimeout(room.botTimer);
  scheduleClock(room);
  const g = room.game;
  if (!g || g.status !== 'playing') return;
  const s = room.seats[g.turn];
  if (!s || !s.bot) return;
  room.botTimer = setTimeout(() => {
    try { bot.play(g, g.turn); } catch (e) { console.error(e); }
    broadcast(room);
    scheduleBots(room);
  }, 900);
}

function startHand(room) {
  const g = room.game;
  g.names = room.seats.map(s => s.name);
  g.startHand();
  broadcast(room);
  scheduleBots(room);
}

wss.on('connection', ws => {
  let room = null, seat = -1;

  let vTok = 50, vAt = Date.now(); // səs paketləri üçün sürət həddi
  ws.on('message', (raw, isBinary) => {
    if (isBinary) { // bas-danış səsi: göndərəndən başqa otaqdakı hamıya ötür
      if (!room || seat < 0 || raw.length > 2048 || raw[0] !== 1) return;
      const now = Date.now(); vTok = Math.min(50, vTok + (now - vAt) * 0.04); vAt = now;
      if (vTok < 1) return; vTok--;
      const pkt = Buffer.concat([Buffer.from([seat]), raw]);
      for (const o of room.seats) if (o && !o.bot && o.ws !== ws && o.ws && o.ws.readyState === 1 && o.ws.bufferedAmount < 256000) o.ws.send(pkt, { binary: true });
      return;
    }
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    const err = msg => send(ws, { t: 'err', msg });
    const name = String(m.name || '').trim().slice(0, 16) || 'Oyunçu';

    switch (m.t) {
      case 'create': {
        const c = code();
        const mode = ['team', 'duo'].includes(m.mode) ? m.mode : 'solo';
        const target = [501, 701, 1001].includes(+m.target) ? +m.target : 1001;
        room = { code: c, mode, target, seats: new Array(mode === 'duo' ? 2 : 4).fill(null), game: null, host: 0 };
        rooms.set(c, room);
        seat = 0;
        room.seats[0] = { name, token: crypto.randomUUID(), ws };
        send(ws, { t: 'token', token: room.seats[0].token, code: c });
        broadcast(room);
        break;
      }
      case 'join': {
        const r = rooms.get(String(m.code));
        if (!r) return err('Otaq tapılmadı');
        // Yenidən qoşulma
        const back = r.seats.findIndex(s => s && !s.bot && s.token && s.token === m.token);
        if (back >= 0) {
          room = r; seat = back;
          r.seats[back].ws = ws;
          send(ws, { t: 'token', token: m.token, code: r.code });
          broadcast(r);
          break;
        }
        const free = r.seats.findIndex(s => !s);
        if (free < 0) return err('Otaq doludur');
        room = r; seat = free;
        r.seats[free] = { name, token: crypto.randomUUID(), ws };
        send(ws, { t: 'token', token: r.seats[free].token, code: r.code });
        if (r.game) r.game.names[free] = name;
        broadcast(r);
        break;
      }
      case 'seat': { // boş yerə keç (oyun başlamayıbsa)
        if (!room || room.game) return;
        const to = m.seat | 0;
        if (to < 0 || to >= room.seats.length || room.seats[to]) return;
        room.seats[to] = room.seats[seat]; room.seats[seat] = null;
        if (room.host === seat) room.host = to;
        seat = to;
        broadcast(room);
        break;
      }
      case 'bot': {
        if (!room || seat !== room.host) return err('Yalnız otaq sahibi bot əlavə edə bilər');
        const i = m.seat | 0;
        if (i < 0 || i >= room.seats.length) return;
        if (room.seats[i] && !room.seats[i].bot) return;
        room.seats[i] = room.seats[i] ? null : { name: `Bot ${i + 1}`, bot: true };
        broadcast(room);
        break;
      }
      case 'start': {
        if (!room || seat !== room.host) return err('Yalnız otaq sahibi başlada bilər');
        if (room.seats.some(s => !s)) return err(`${room.seats.length} yer dolu olmalıdır (boş yerə bot qoya bilərsiniz)`);
        if (!room.game) room.game = new Game(room.mode, room.target);
        startHand(room);
        break;
      }
      case 'next': {
        if (!room || !room.game) return;
        if (room.game.status === 'handEnd') startHand(room);
        else if (room.game.status === 'gameOver' && seat === room.host) {
          room.game = new Game(room.mode, room.target);
          startHand(room);
        }
        break;
      }
      case 'act': {
        if (!room || !room.game) return;
        const r = room.game.act(seat, m.a || {});
        if (r.err) return err(r.err);
        if (r.penalty) for (const s of room.seats) if (s && !s.bot) send(s.ws, { t: 'toast', msg: `${room.seats[seat].name}: işlək daş atdı, +51 cərimə` });
        broadcast(room);
        scheduleBots(room);
        break;
      }
      case 'leave': { // otaqdan / oyundan çıx və menyuya qayıt
        const r = room, s = r && seat >= 0 ? r.seats[seat] : null;
        room = null;
        if (s && s.ws === ws) {
          if (!r.game) r.seats[seat] = null; // lobbi: yer boşalır
          else { // oyun: yerinə bot oynayır, digərləri davam edir
            r.seats[seat] = { name: `${s.name} (bot)`, bot: true };
            if (r.game.names) r.game.names[seat] = r.seats[seat].name;
            const g = r.game;
            if (g.status === 'playing' && g.turn === seat) { try { g.autoPlay(seat); } catch (e) { console.error(e); } }
            toastAll(r, `${s.name} oyundan çıxdı — yerinə bot oynayır`);
          }
          if (r.host === seat) { const h = r.seats.findIndex(x => x && !x.bot); r.host = h >= 0 ? h : 0; }
          if (r.seats.some(x => x && !x.bot)) { broadcast(r); scheduleBots(r); }
          else { clearTimeout(r.botTimer); clearTimeout(r.clockTimer); clearTimeout(r.gc); rooms.delete(r.code); }
        }
        seat = -1;
        send(ws, { t: 'left' });
        break;
      }
      case 'voice': { // səs vəziyyəti (qoşuldu / çıxdı)
        if (!room || seat < 0) return;
        room.seats[seat].voice = !!m.on;
        broadcast(room);
        break;
      }
      case 'sb': { // səs düyməsi: hamı eşidir; bir səs gedəndə başqası gözləyir; hər oyunçu dəqiqədə bir
        if (!room || seat < 0) return;
        const s = room.seats[seat], now = Date.now();
        if (now < (room.sbUntil || 0)) return err(`Səs gedir — ${Math.ceil((room.sbUntil - now) / 1000)} saniyə gözləyin`);
        if (now - (s.lastSb || 0) < SOUND_COOLDOWN) return err(`Növbəti səs üçün ${Math.ceil((SOUND_COOLDOWN - (now - s.lastSb)) / 1000)} saniyə gözləyin`);
        const it = soundList()[m.id | 0];
        if (!it) return;
        s.lastSb = now;
        room.sbUntil = now + it.dur * 1000 + 300;
        for (const o of room.seats) if (o && !o.bot) send(o.ws, { t: 'sb', seat, id: it.id, dur: it.dur, cd: SOUND_COOLDOWN });
        break;
      }
      case 'talk': { // bas-danış: kim danışır
        if (!room || seat < 0) return;
        for (const s of room.seats) if (s && !s.bot && s.ws !== ws) send(s.ws, { t: 'talk', seat, on: !!m.on });
        break;
      }
      case 'rtc': { // WebRTC siqnalını digər oyunçuya ötür
        if (!room || seat < 0) return;
        const to = room.seats[m.to | 0];
        if (to && !to.bot) send(to.ws, { t: 'rtc', from: seat, data: m.data });
        break;
      }
      case 'chat': {
        if (!room || seat < 0) return;
        const text = String(m.text || '').slice(0, 200);
        for (const s of room.seats) if (s && !s.bot) send(s.ws, { t: 'chat', from: room.seats[seat].name, text });
        break;
      }
    }
  });

  ws.on('close', () => {
    if (!room || seat < 0 || !room.seats[seat]) return;
    if (room.seats[seat].ws === ws) {
      room.seats[seat].voice = false;
      if (!room.game) room.seats[seat] = null; // oyun başlamayıbsa yeri boşalt
      if (room.host === seat && !room.seats[seat]) {
        const h = room.seats.findIndex(s => s && !s.bot);
        room.host = h >= 0 ? h : 0;
      }
      broadcast(room);
      if (room.seats.every(s => !s || s.bot || !s.ws || s.ws.readyState !== 1)) {
        // hamı çıxıbsa otağı 30 dəqiqə sonra sil
        clearTimeout(room.gc);
        room.gc = setTimeout(() => {
          if (room.seats.every(s => !s || s.bot || !s.ws || s.ws.readyState !== 1)) { clearTimeout(room.botTimer); clearTimeout(room.clockTimer); rooms.delete(room.code); }
        }, 30 * 60 * 1000);
      }
    }
  });
});

server.listen(PORT, () => console.log(`Okey serveri işləyir: http://localhost:${PORT}`));
