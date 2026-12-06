const assert = require('assert');
const R = require('../public/rules.js');
const { Game } = require('../game.js');
const bot = require('../bot.js');

const okey = { c: 3, n: 7 }; // qara 7 okeydir
const T = (c, n) => ({ c, n });
const J = { c: 3, n: 7 };
const F = { fake: true };

// --- Qayda testləri ---
assert(R.checkRun([T(0, 12), T(0, 13), T(0, 1)], okey), '12-13-1 keçərli olmalıdır');
assert(!R.checkRun([T(0, 13), T(0, 1), T(0, 2)], okey), '13-1-2 keçərsizdir');
assert(R.checkRun([T(0, 1), T(0, 2), T(0, 3)], okey), '1-2-3 keçərli');
assert(R.checkRun([T(0, 11), J, T(0, 13)], okey), 'okey ortada');
assert.strictEqual(R.checkRun([T(0, 11), T(0, 12), T(0, 13)], okey).value, 36);
assert(R.checkSet([T(0, 5), T(1, 5), T(2, 5)], okey), 'per');
assert(!R.checkSet([T(0, 5), T(0, 5), T(2, 5)], okey), 'eyni rəngli per keçərsiz');
assert(R.checkRun([T(3, 6), F, T(3, 8)], okey), 'saxta okey qara 7 yerinə');
assert(R.checkPair([T(1, 4), T(1, 4)], okey) && !R.checkPair([T(1, 4), T(2, 4)], okey), 'cüt');
// qırmızı 11-12-13 yerdə: qırmızı 1 işləkdir
const meld = { kind: 'run' };
assert(R.tryExtend(meld, [T(0, 11), T(0, 12), T(0, 13)], [T(0, 1)], okey), 'qırmızı 1 işlək');

// --- Mühərrik: açılış həddi və cərimə ---
function rig(g) { // hamının əlini boşaldıb test üçün daş verir
  g.startHand();
  g.okey = { c: 3, n: 7 };
  return g;
}
function find(g, c, n, skip = []) { return g.T.find(t => !t.fake && t.c === c && t.n === n && !skip.includes(t.id)).id; }
{
  const g = rig(new Game('solo'));
  const s = g.turn;
  const hand = [find(g, 0, 11), find(g, 0, 12), find(g, 0, 13), find(g, 1, 10), find(g, 2, 10), find(g, 0, 10), find(g, 0, 1), find(g, 1, 2)];
  g.players[s].hand = hand.slice();
  // 36 + 30 = 66 >= 51
  let r = g.act(s, { type: 'lay', melds: [hand.slice(0, 3), hand.slice(3, 6)] });
  assert(!r.err, r.err);
  assert.strictEqual(g.maxOpen, 66);
  assert.strictEqual(g.threshold(), 67, 'növbəti açan 66-dan çox açmalıdır');
  const before = g.totals[s];
  r = g.act(s, { type: 'discard', tile: hand[6] }); // qırmızı 1 — işlək
  assert(r.penalty && g.totals[s] === before + 51, 'işlək daş cəriməsi 51');
}
{
  const g = rig(new Game('solo'));
  const s = g.turn;
  g.maxOpen = 70;
  const h = [find(g, 0, 11), find(g, 0, 12), find(g, 0, 13), find(g, 1, 9), find(g, 2, 9), find(g, 0, 9), find(g, 1, 2)];
  g.players[s].hand = h.slice();
  const r = g.act(s, { type: 'lay', melds: [h.slice(0, 3), h.slice(3, 6)] }); // 63 < 71
  assert(r.err, 'həddən aşağı açmaq olmaz');
}
// --- Hesablama: 101+ açılış və açmayanlara 102 ---
{
  const g = rig(new Game('solo'));
  const s = g.turn;
  g.bigOpen = true;
  g.players[s].opened = true; g.players[s].openType = 'set';
  g.players[s].hand = [find(g, 1, 3)];
  const o = (s + 1) % 4;
  g.players[o].hand = [find(g, 2, 5), find(g, 2, 6)]; // 11 xal, açmayıb
  const o2 = (s + 2) % 4;
  g.players[o2].opened = true; g.players[o2].hand = [find(g, 1, 4)];
  const tot = g.totals.slice();
  g.act(s, { type: 'discard', tile: g.players[s].hand[0] });
  assert.strictEqual(g.totals[o] - tot[o], 11 * 2 + 102, 'açmayan: əl×2 + 102');
  assert.strictEqual(g.totals[o2] - tot[o2], 4 * 2, 'açan: əl×2');
}
// Okeylə bitirəndə ×4
{
  const g = rig(new Game('solo'));
  const s = g.turn;
  g.players[s].opened = true; g.players[s].openType = 'set';
  g.players[s].hand = [find(g, 3, 7)];
  const o = (s + 1) % 4;
  g.players[o].hand = [find(g, 2, 5)];
  const tot = g.totals.slice();
  g.act(s, { type: 'discard', tile: g.players[s].hand[0] });
  assert.strictEqual(g.result.type, 'okey');
  assert.strictEqual(g.totals[o] - tot[o], 5 * 4 + 51, 'okeylə bitəndə: əl×4 + 51');
}
// 1v1: 2 oyunçu, biri 15, digəri 14 daş; sol = digər oyunçu
{
  const g = new Game('duo');
  g.startHand();
  assert.strictEqual(g.players.length, 2);
  assert.deepStrictEqual(g.players.map(p => p.hand.length).sort(), [14, 15]);
  assert.strictEqual(g.pile.length, 106 - 1 - 29);
  assert.strictEqual(g.leftOf(0), 1); assert.strictEqual(g.leftOf(1), 0);
  assert.strictEqual(g.view(0).players.length, 2);
}
// Bitirmək: sonuncu daş göstəricinin üstünə
{
  const g = rig(new Game('solo'));
  const s = g.turn, p = g.players[s];
  assert(g.act(s, { type: 'finish', tile: p.hand[0] }).err, 'çox daş varkən bitirmək olmaz');
  const keep = p.hand.find(id => !g.isJoker(id));
  p.hand = [keep];
  const r = g.act(s, { type: 'finish', tile: keep });
  assert(!r.err, 'bir daş qalanda bitirmək olur: ' + r.err);
  assert.strictEqual(g.status === 'handEnd' || g.status === 'gameOver', true);
  assert.strictEqual(g.result.winner, s);
  assert.strictEqual(g.view(s).finishTile.id, keep);
}
// Göstərici ilə bağlamaq: soldan götürülən göstərici son daşdırsa, onunla bitirmək olar
{
  const g = rig(new Game('solo'));
  const s = g.turn, ind = g.T[g.indicator];
  const twin = g.T.findIndex((t, i) => i !== g.indicator && !t.fake && t.c === ind.c && t.n === ind.n);
  assert(twin >= 0 && g.isIndicatorTwin(twin));
  g.players[s].hand = [twin]; g.phase = 'play'; g.pinned = twin; g.pinnedPairsOnly = true;
  const r = g.act(s, { type: 'finish', tile: twin });
  assert(!r.err, 'göstərici ilə bitirmək olur: ' + r.err);
  assert.strictEqual(g.result.winner, s);
}
// Səhvən atılan okey: atandan başqa hamı 10 saniyə götürə bilər
{
  const g = rig(new Game('solo'));
  const s = g.turn, jk = find(g, 3, 7); // okey (rig-də göstərici 3/6)
  for (const p of g.players) { const i = p.hand.indexOf(jk); if (i >= 0) p.hand.splice(i, 1); }
  g.players[s].hand.push(jk);
  g.act(s, { type: 'discard', tile: jk });
  assert(g.act(s, { type: 'grab' }).err, 'atan götürə bilməz');
  const o = (s + 2) % 4, before = g.players[o].hand.length;
  assert(g.act(o, { type: 'grab' }).err, 'daş seçmədən olmaz');
  const put = g.players[o].hand.find(id => !g.isJoker(id));
  assert(!g.act(o, { type: 'grab', tile: put }).err, 'başqası götürə bilər');
  assert.strictEqual(g.players[o].hand.length, before, 'daş sayı dəyişmir');
  assert(g.players[o].hand.includes(jk) && !g.players[o].hand.includes(put), 'okey əldə, verilən daş əldə deyil');
  const dd = g.discards[s]; assert.strictEqual(dd[dd.length - 1], put, 'verilən daş okeyin yerində');
  assert(g.act((s + 3) % 4, { type: 'grab', tile: g.players[(s + 3) % 4].hand[0] }).err, 'ikinci dəfə olmaz');
  // vaxt keçəndə: heç kim, soldan götürən də
  const g2 = rig(new Game('solo')); const s2 = g2.turn, j2 = find(g2, 3, 7);
  for (const p of g2.players) { const i = p.hand.indexOf(j2); if (i >= 0) p.hand.splice(i, 1); }
  g2.players[s2].hand.push(j2);
  g2.act(s2, { type: 'discard', tile: j2 });
  g2.okeyGrab.until = Date.now() - 1;
  assert(g2.act((s2 + 2) % 4, { type: 'grab', tile: g2.players[(s2 + 2) % 4].hand[0] }).err, 'vaxt keçib');
  assert(g2.act(g2.turn, { type: 'take' }).err, 'soldan da götürmək olmaz');
}
// Növbə vaxtı: 35 s, açanda +15 s; vaxt bitəndə avtomatik oyun əli düzgün davam etdirir
{
  const g = new Game('solo'); g.startHand();
  const left = g.deadline - Date.now();
  assert(left > 34000 && left <= 35000, 'növbə 35 saniyə');
  const d0 = g.deadline; g.extendClock(); g.extendClock();
  assert.strictEqual(g.deadline - d0, 15000, 'açanda bir dəfə +15 saniyə');
  for (const mode of ['solo', 'duo']) for (let k = 0; k < 40; k++) {
    const h = new Game(mode); h.startHand();
    let steps = 0;
    while (h.status === 'playing') {
      const t = h.turn; h.autoPlay(t);
      assert(h.status !== 'playing' || h.turn !== t, 'avtomatik oyun növbəni keçirməlidir');
      assert(++steps < 300);
      const all = [h.indicator, ...h.pile, ...h.players.flatMap(p => p.hand), ...h.table.flatMap(m => m.tiles), ...h.discards.flat()];
      assert.strictEqual(new Set(all).size, 106);
    }
  }
}
console.log('Qayda testləri keçdi');

// --- Botlarla tam oyunlar ---
let hands = 0, finishes = { normal: 0, okey: 0, pairs: 0, draw: 0 }, opens = 0;
for (const mode of ['solo', 'team', 'duo']) {
  for (let gi = 0; gi < 150; gi++) {
    const g = new Game(mode);
    while (g.status !== 'gameOver') {
      g.startHand();
      hands++;
      let steps = 0;
      while (g.status === 'playing') {
        bot.play(g, g.turn);
        if (++steps > 500) throw new Error('Əl sonsuz dövrəyə düşdü');
        // Daş itməməlidir
        const all = [g.indicator, ...g.pile, ...g.players.flatMap(p => p.hand), ...g.table.flatMap(m => m.tiles), ...g.discards.flat()];
        assert.strictEqual(all.length, 106, 'daş sayı 106 olmalıdır');
        assert.strictEqual(new Set(all).size, 106, 'təkrar daş');
        for (const m of g.table) assert(R.checkKind(m.kind, g.tiles(m.tiles), g.okey), 'yerdə keçərsiz qrup');
      }
      finishes[g.result.type]++;
      opens += g.players.filter(p => p.opened).length;
      if (g.handNo > 400) throw new Error('Oyun bitmir');
    }
  }
}
console.log(`${hands} əl oynanıldı`, finishes, `orta açan: ${(opens / hands).toFixed(2)}`);
