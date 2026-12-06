// Oyun mühərriki: bütün qaydalar serverdə yoxlanılır.
const R = require('./public/rules.js');
const { CFG } = R;
const TURN_MS = 35000;      // bir növbə (çək + at) ən çox 35 saniyə
const OPEN_BONUS_MS = 15000; // həmin növbədə əl açsa +15 saniyə

function makeDeck() {
  const t = [];
  let id = 0;
  for (let c = 0; c < 4; c++)
    for (let n = 1; n <= 13; n++)
      for (let k = 0; k < 2; k++) t.push({ id: id++, c, n });
  t.push({ id: id++, fake: true });
  t.push({ id: id++, fake: true });
  return t; // 106 daş
}

function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

class Game {
  constructor(mode, target) {
    this.target = [501, 701, 1001].includes(+target) ? +target : CFG.target; // bu xala çatan uduzur
    this.mode = mode; // 'solo' (1-1-1-1), 'team' (2-2: 0+2, 1+3) və ya 'duo' (1v1)
    this.n = mode === 'duo' ? 2 : 4; // oyunçu sayı
    this.T = makeDeck();
    this.totals = new Array(this.n).fill(0);
    this.dealer = Math.floor(Math.random() * this.n) - 1;
    this.handNo = 0;
    this.status = 'waiting';
    this.log = [];
    this.history = [];
  }

  say(msg) { this.log.push(msg); if (this.log.length > 30) this.log.shift(); }

  startHand() {
    this.handNo++;
    this.dealer = (this.dealer + 1 + this.n) % this.n;
    const pile = shuffle(this.T.map(t => t.id));
    const idx = pile.findIndex(id => !this.T[id].fake);
    this.indicator = pile.splice(idx, 1)[0];
    const ind = this.T[this.indicator];
    this.okey = { c: ind.c, n: ind.n % 13 + 1 };
    this.players = this.seats().map(() => ({ hand: [], opened: false, openType: null, openValue: 0 }));
    for (let i = 0; i < this.n; i++) {
      const p = (this.dealer + i) % this.n;
      const cnt = i === 0 ? 15 : 14;
      for (let k = 0; k < cnt; k++) this.players[p].hand.push(pile.pop());
    }
    this.pile = pile;
    this.table = [];
    this.meldSeq = 0;
    this.discards = this.seats().map(() => []);
    this.maxOpen = 0;
    this.bigOpen = false;
    this.turn = this.dealer;
    this.phase = 'play'; // 15 daşlı oyunçu çəkmədən başlayır
    this.pinned = null;
    this.pinnedPairsOnly = false;
    this.laid = false;
    this.okeyGrab = null;
    this.finishTile = null;
    this.result = null;
    this.status = 'playing';
    this.startTurnClock();
    this.say(`${this.handNo}-ci əl başladı. Göstərici: ${R.COLOR_NAMES[ind.c]} ${ind.n}, okey: ${R.COLOR_NAMES[this.okey.c]} ${this.okey.n}`);
  }

  tile(id) { return this.T[id]; }
  tiles(ids) { return ids.map(id => this.T[id]); }
  isJoker(id) { return R.isJoker(this.T[id], this.okey); }
  anyOpened() { return this.players.some(p => p.opened); }
  threshold() { return this.maxOpen > 0 ? this.maxOpen + 1 : CFG.firstOpenMin; }
  seats() { return Array.from({ length: this.n }, (_, i) => i); }
  leftOf(seat) { return (seat + this.n - 1) % this.n; }

  isIndicatorTwin(id) {
    const t = this.T[id], ind = this.T[this.indicator];
    return !t.fake && t.c === ind.c && t.n === ind.n;
  }

  // Atılan daş yerdəki hər hansı qrupa işləyirsə — cərimə.
  isWorkable(id) {
    if (this.isJoker(id)) return false;
    const t = this.T[id];
    return this.table.some(m => R.tryExtend(m, this.tiles(m.tiles), [t], this.okey));
  }

  handSum(seat) {
    return this.players[seat].hand.reduce((s, id) => s + R.tileValue(this.T[id], this.okey), 0);
  }

  // Növbə vaxtı: çəkib atmaq üçün 35 saniyə; bu növbədə əl açsa +15 saniyə (bir dəfə).
  startTurnClock() { this.deadline = Date.now() + TURN_MS; this.extended = false; }
  extendClock() { if (!this.extended) { this.deadline += OPEN_BONUS_MS; this.extended = true; } }

  // Vaxt bitəndə: yığından çəkir və cərimə olmayan bir daş atır.
  autoPlay(seat) {
    if (this.status !== 'playing' || seat !== this.turn) return {};
    const p = this.players[seat];
    if (this.phase === 'play' && this.pinned != null) {
      if (!this.laid) this.act(seat, { type: 'return' });
      else { this.pinned = null; this.pinnedPairsOnly = false; }
    }
    if (this.phase === 'draw') { this.act(seat, { type: 'draw' }); if (this.status !== 'playing') return {}; }
    const last = p.hand[p.hand.length - 1];
    const safe = p.hand.filter(id => !this.isJoker(id) && !this.isWorkable(id));
    const val = id => R.tileValue(this.T[id], this.okey);
    const pick = safe.includes(last) ? last
      : safe.length ? safe.reduce((a, b) => (val(b) > val(a) ? b : a))
      : (p.hand.find(id => !this.isJoker(id)) ?? last);
    this.say(`${this.name(seat)}: vaxt bitdi — avtomatik oynandı`);
    return this.act(seat, { type: 'discard', tile: pick });
  }

  // Səhvən atılan okey: atandan başqa hamı 10 saniyə ərzində götürə bilər, sonra heç kim.
  grabOpen(now = Date.now()) {
    const g = this.okeyGrab;
    if (!g) return false;
    const d = this.discards[g.from];
    return d.length && d[d.length - 1] === g.id && now < g.until;
  }
  grabExpired(id, now = Date.now()) { const g = this.okeyGrab; return !!g && g.id === id && now >= g.until; }

  // Səhvən atılan okey: götürən onun yerinə əlindən istədiyi daşı qoyur (daş sayı dəyişmir)
  grab(seat, a = {}) {
    if (this.status !== 'playing') return { err: 'Əl bitib' };
    const g = this.okeyGrab;
    if (!g || !this.grabOpen()) return { err: 'Götürüləcək daş yoxdur' };
    if (seat === g.from) return { err: 'Öz atdığınız daşı götürə bilməzsiniz' };
    // Sırası olan və soldan götürə bilən oyunçu üçün bu adi "soldan götür"dür
    if (seat === this.turn && this.phase === 'draw' && this.leftOf(seat) === g.from) return this.act(seat, { type: 'take' });
    const p = this.players[seat], put = a.tile;
    if (put == null || !p.hand.includes(put)) return { err: 'Əvvəlcə əlinizdən okeyin yerinə qoyacağınız daşı seçin, sonra okeyə toxunun' };
    if (this.isJoker(put)) return { err: 'Okeyin yerinə okey qoymaq olmaz' };
    if (seat === this.turn && put === this.pinned) return { err: 'Soldan götürdüyünüz daşı vermək olmaz' };
    const d = this.discards[g.from];
    d[d.length - 1] = put;
    p.hand.splice(p.hand.indexOf(put), 1);
    p.hand.push(g.id);
    this.okeyGrab = null;
    this.say(`${this.name(seat)} atılan okeyi götürdü, yerinə daş qoydu`);
    return { grabbed: g.id, put };
  }

  act(seat, a) {
    if (this.status !== 'playing') return { err: 'Əl bitib' };
    if (a.type === 'grab') return this.grab(seat, a);
    if (seat !== this.turn) return { err: 'Sıra sizdə deyil' };
    const p = this.players[seat];
    switch (a.type) {
      case 'draw': {
        if (this.phase !== 'draw') return { err: 'Artıq daş götürmüsünüz' };
        if (!this.pile.length) { this.endDraw(); return {}; }
        p.hand.push(this.pile.pop());
        this.phase = 'play'; this.pinned = null; this.laid = false;
        return { drew: p.hand[p.hand.length - 1] };
      }
      case 'take': {
        if (this.phase !== 'draw') return { err: 'Artıq daş götürmüsünüz' };
        const d = this.discards[this.leftOf(seat)];
        if (!d.length) return { err: 'Götürüləcək daş yoxdur' };
        const id = d[d.length - 1];
        if (this.grabExpired(id)) return { err: 'Bu daşı götürmək vaxtı keçib' };
        this.pinnedPairsOnly = false;
        if (this.isIndicatorTwin(id)) {
          if (this.anyOpened()) return { err: 'Masada açan var — göstəricini götürmək olmaz' };
          if (p.opened) return { err: 'Göstərici yalnız cüt açmaq üçün götürülə bilər' };
          this.pinnedPairsOnly = true;
        }
        d.pop();
        if (this.okeyGrab && this.okeyGrab.id === id) this.okeyGrab = null;
        p.hand.push(id);
        this.phase = 'play'; this.pinned = id; this.laid = false;
        return {};
      }
      case 'return': {
        if (this.phase !== 'play' || this.pinned == null) return { err: 'Qaytarılacaq daş yoxdur' };
        if (this.laid) return { err: 'Yerə daş qoymusunuz, artıq qaytarmaq olmaz' };
        p.hand.splice(p.hand.indexOf(this.pinned), 1);
        this.discards[this.leftOf(seat)].push(this.pinned);
        this.pinned = null; this.pinnedPairsOnly = false; this.phase = 'draw';
        return {};
      }
      case 'lay': return this.lay(seat, a);
      case 'add': return this.add(seat, a);
      case 'discard': return this.discard(seat, a);
      case 'finish': { // bitirmək: sonuncu daş göstəricinin üstünə qoyulur
        if (this.phase !== 'play') return { err: 'Əvvəlcə daş götürün' };
        if (p.hand.length !== 1) return { err: 'Bitirmək üçün əvvəlcə bütün daşları yerə açın — sonuncu daşı göstəriciyə aparın' };
        const id = a.tile;
        if (!p.hand.includes(id)) return { err: 'Bu daş əlinizdə deyil' };
        // Soldan götürülən göstərici ilə də bağlamaq (bitirmək) olar
        if (this.pinned != null && !(this.pinnedPairsOnly && this.pinned === id)) return { err: 'Soldan götürdüyünüz daşı istifadə edin və ya geri qaytarın' };
        p.hand.length = 0;
        this.pinned = null; this.pinnedPairsOnly = false;
        this.finishTile = id;
        this.okeyGrab = null;
        this.finish(seat, id);
        return {};
      }
    }
    return { err: 'Naməlum hərəkət' };
  }

  checkOwnership(p, ids) {
    if (!Array.isArray(ids) || !ids.length) return 'Daş seçilməyib';
    const set = new Set(ids);
    if (set.size !== ids.length) return 'Eyni daş iki dəfə seçilib';
    for (const id of ids) if (!p.hand.includes(id)) return 'Bu daş əlinizdə deyil';
    if (p.hand.length - ids.length < 1) return 'Atmaq üçün əlinizdə ən azı bir daş qalmalıdır';
    return null;
  }

  checkPinned(ids) {
    if (this.pinned != null && !ids.includes(this.pinned))
      return 'Soldan götürdüyünüz daşı bu hərəkətdə istifadə etməlisiniz';
    return null;
  }

  lay(seat, a) {
    if (this.phase !== 'play') return { err: 'Əvvəlcə daş götürün' };
    const p = this.players[seat];
    const groups = a.melds;
    if (!Array.isArray(groups) || !groups.length) return { err: 'Qrup yoxdur' };
    const ids = groups.flat();
    const e = this.checkOwnership(p, ids) || this.checkPinned(ids);
    if (e) return { err: e };
    const pairs = !!a.pairs;
    if (this.pinnedPairsOnly && !(pairs && !p.opened)) return { err: 'Göstəricini yalnız cüt açmaq üçün götürmək olar' };

    const checked = [];
    for (const g of groups) {
      const ts = this.tiles(g);
      const r = pairs ? R.checkPair(ts, this.okey) : R.classify(ts, this.okey);
      if (!r) return { err: pairs ? 'Düzgün olmayan cüt var' : 'Düzgün olmayan qrup var (seriya və ya per deyil)' };
      checked.push({ g, r });
    }

    if (!p.opened) {
      if (pairs) {
        if (groups.length < CFG.pairsMin) return { err: `Cüt açmaq üçün ən azı ${CFG.pairsMin} cüt lazımdır` };
        p.opened = true; p.openType = 'pairs'; p.openValue = groups.length;
        this.extendClock();
        this.say(`${this.name(seat)} ${groups.length} cütlə açdı`);
      } else {
        const sum = checked.reduce((s, x) => s + x.r.value, 0);
        const thr = this.threshold();
        if (sum < thr) return { err: `Açmaq üçün ən azı ${thr} xal lazımdır (sizdə ${sum})` };
        p.opened = true; p.openType = 'set'; p.openValue = sum;
        this.extendClock();
        this.maxOpen = Math.max(this.maxOpen, sum);
        if (sum >= CFG.bigOpen) this.bigOpen = true;
        this.say(`${this.name(seat)} ${sum} xalla açdı${sum >= CFG.bigOpen ? ' (101+!)' : ''}`);
      }
    } else if (pairs && p.openType !== 'pairs') {
      return { err: 'Cüt yalnız cütlə açan oyunçu qoya bilər' };
    }

    for (const { g, r } of checked) {
      this.table.push({ id: ++this.meldSeq, owner: seat, kind: r.kind, tiles: g.slice() });
      for (const id of g) p.hand.splice(p.hand.indexOf(id), 1);
    }
    this.laid = true;
    if (ids.includes(this.pinned)) { this.pinned = null; this.pinnedPairsOnly = false; }
    return {};
  }

  add(seat, a) {
    if (this.phase !== 'play') return { err: 'Əvvəlcə daş götürün' };
    const p = this.players[seat];
    if (!p.opened) return { err: 'Yerə daş işləmək üçün əvvəlcə açmalısınız' };
    const ids = a.tiles;
    const e = this.checkOwnership(p, ids) || this.checkPinned(ids);
    if (e) return { err: e };
    if (this.pinnedPairsOnly) return { err: 'Göstəricini yalnız cüt açmaq üçün götürmək olar' };
    const m = this.table.find(x => x.id === a.meldId);
    if (!m) return { err: 'Qrup tapılmadı' };
    const res = R.tryExtend(m, this.tiles(m.tiles), this.tiles(ids), this.okey);
    if (!res) return { err: 'Bu daş(lar) həmin qrupa uyğun gəlmir' };
    m.tiles = res.map(t => t.id);
    for (const id of ids) p.hand.splice(p.hand.indexOf(id), 1);
    this.laid = true;
    if (ids.includes(this.pinned)) this.pinned = null;
    return {};
  }

  discard(seat, a) {
    if (this.phase !== 'play') return { err: 'Əvvəlcə daş götürün' };
    const p = this.players[seat];
    const id = a.tile;
    if (!p.hand.includes(id)) return { err: 'Bu daş əlinizdə deyil' };
    if (this.pinned != null) return { err: 'Soldan götürdüyünüz daşı istifadə edin və ya geri qaytarın' };
    let penalty = false;
    if (this.isWorkable(id)) {
      penalty = true;
      this.addScore(seat, CFG.penalty);
      this.say(`${this.name(seat)} işlək daş atdı: +${CFG.penalty} cərimə`);
    }
    p.hand.splice(p.hand.indexOf(id), 1);
    this.discards[seat].push(id);
    // Okey atıldı (son daş deyilsə): 10 saniyəlik götürmə pəncərəsi — heç bir xüsusi işarə yoxdur
    this.okeyGrab = this.isJoker(id) && p.hand.length ? { id, from: seat, until: Date.now() + 10000 } : this.okeyGrab;
    if (!p.hand.length) { this.finish(seat, id); return { penalty }; }
    if (!this.pile.length) { this.endDraw(); return { penalty }; }
    this.turn = (seat + 1) % this.n;
    this.phase = 'draw'; this.pinned = null; this.pinnedPairsOnly = false; this.laid = false;
    this.startTurnClock();
    return { penalty };
  }

  addScore(seat, pts) { this.totals[seat] += pts; }

  finish(seat, lastId) {
    const p = this.players[seat];
    const type = this.isJoker(lastId) ? 'okey' : (p.openType === 'pairs' ? 'pairs' : 'normal');
    const mult = type === 'normal' ? 2 : 4;
    const rows = [];
    for (let i = 0; i < this.n; i++) {
      let pts, note;
      if (i === seat) { pts = CFG.winnerScore; note = 'bitirdi'; }
      else if (this.mode === 'team' && i % 2 === seat % 2) { pts = 0; note = 'yoldaşı bitirdi'; }
      else {
        const hs = this.handSum(i);
        pts = hs * mult;
        note = `əldə ${hs} × ${mult}`;
        if (!this.players[i].opened) {
          const pen = this.bigOpen ? CFG.penalty * 2 : CFG.penalty;
          pts += pen;
          note += ` + açmadı ${pen}`;
        }
      }
      this.addScore(i, pts);
      rows.push({ seat: i, pts, note });
    }
    const label = { normal: 'adi', okey: 'okeylə', pairs: 'cütlə' }[type];
    this.say(`${this.name(seat)} əli ${label} bitirdi!`);
    this.endHand({ winner: seat, type, rows });
  }

  endDraw() {
    this.say('Yığın bitdi — əl heç-heçə');
    this.endHand({ winner: null, type: 'draw', rows: this.seats().map(i => ({ seat: i, pts: 0, note: 'yığın bitdi' })) });
  }

  standings() {
    if (this.mode === 'team') return [
      { key: 'A', seats: [0, 2], total: this.totals[0] + this.totals[2] },
      { key: 'B', seats: [1, 3], total: this.totals[1] + this.totals[3] }];
    return this.seats().map(i => ({ key: String(i), seats: [i], total: this.totals[i] }));
  }

  endHand(result) {
    this.result = result;
    this.history.push({ hand: this.handNo, rows: result.rows });
    const st = this.standings();
    if (st.some(s => s.total >= this.target)) {
      const best = st.reduce((a, b) => (b.total < a.total ? b : a));
      this.status = 'gameOver';
      this.result.gameWinner = best.seats;
      this.say(`Oyun bitdi! Qalib: ${best.seats.map(s => this.name(s)).join(' və ')}`);
    } else this.status = 'handEnd';
  }

  name(seat) { return this.names ? this.names[seat] : `Oyunçu ${seat + 1}`; }

  view(seat) {
    const tv = id => this.T[id];
    const handVisible = this.status !== 'playing';
    return {
      mode: this.mode, status: this.status, handNo: this.handNo, turn: this.turn, phase: this.phase,
      dealer: this.dealer, you: seat,
      hand: seat >= 0 ? this.players[seat].hand.map(tv) : [],
      players: this.players.map((p, i) => ({
        count: p.hand.length, opened: p.opened, openType: p.openType, openValue: p.openValue,
        total: this.totals[i], hand: handVisible && i !== seat ? p.hand.map(tv) : null
      })),
      table: this.table.map(m => ({ id: m.id, owner: m.owner, kind: m.kind, tiles: m.tiles.map(tv) })),
      discards: this.discards.map(d => ({ top: d.length ? tv(d[d.length - 1]) : null, count: d.length })),
      pileCount: this.pile.length, indicator: tv(this.indicator), okey: this.okey,
      finishTile: this.finishTile != null ? tv(this.finishTile) : null,
      threshold: this.threshold(), maxOpen: this.maxOpen, bigOpen: this.bigOpen,
      pinned: seat === this.turn ? this.pinned : null, laid: this.laid,
      timeLeft: this.status === 'playing' ? Math.max(0, this.deadline - Date.now()) : null,
      result: this.result, standings: this.standings(), history: this.history, log: this.log.slice(-12),
      cfg: CFG, target: this.target
    };
  }
}

module.exports = { Game, makeDeck };
