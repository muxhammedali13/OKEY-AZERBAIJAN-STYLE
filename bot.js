// Sadə bot: boş yerləri doldurmaq üçün.
const R = require('./public/rules.js');

function key(t) { return t.c * 100 + t.n; }

// Əldəki daşlardan (jokersiz) seriya və perləri tapır. İki ardıcıllığı yoxlayıb yaxşısını seçir.
function findGroups(g, ids) {
  const okey = g.okey;
  const real = ids.filter(id => !g.isJoker(id)).map(id => ({ id, ...R.eff(g.tile(id), okey) }));
  const runsFirst = takeSets(g, takeRuns(real));
  const s = takeSets(g, { left: real, groups: [] });
  const setsFirst = takeRuns(s.left, s.groups);
  const score = r => r.groups.reduce((s, gr) => s + (R.classify(g.tiles(gr), okey) || { value: 0 }).value, 0);
  const best = score(runsFirst) >= score(setsFirst) ? runsFirst : setsFirst;
  return best.groups.filter(gr => R.classify(g.tiles(gr), okey));
}

function takeRuns(tiles, groups = []) {
  let left = tiles.slice();
  for (let c = 0; c < 4; c++) {
    const byN = {};
    for (const t of left) if (t.c === c && !byN[t.n]) byN[t.n] = t;
    const used = new Set();
    let n = 1;
    while (n <= 13) {
      if (!byN[n]) { n++; continue; }
      const run = [];
      let m = n;
      while (m <= 13 && byN[m]) run.push(byN[m++]);
      // 12-13-1: 1 artıq istifadə olunmayıbsa sona əlavə et
      if (m === 14 && byN[1] && run[0] !== byN[1]) run.push(byN[1]);
      if (run.length >= 3 && !run.some(t => used.has(t.id))) {
        groups.push(run.map(t => t.id)); run.forEach(t => used.add(t.id));
      }
      n = m;
    }
    left = left.filter(t => !used.has(t.id));
  }
  return { left, groups };
}

function takeSets(g, st) {
  let left = st.left.slice();
  const groups = st.groups.slice();
  for (let n = 1; n <= 13; n++) {
    const pick = [];
    const colors = new Set();
    for (const t of left) if (t.n === n && !colors.has(t.c)) { colors.add(t.c); pick.push(t); }
    if (pick.length >= 3) {
      groups.push(pick.map(t => t.id));
      const ids = new Set(pick.map(t => t.id));
      left = left.filter(t => !ids.has(t.id));
    }
  }
  return { left, groups };
}

function findPairs(g, ids) {
  const seen = {};
  const pairs = [];
  const jokers = ids.filter(id => g.isJoker(id));
  const singles = [];
  for (const id of ids) {
    if (g.isJoker(id)) continue;
    const k = key(R.eff(g.tile(id), g.okey));
    if (seen[k] != null) { pairs.push([seen[k], id]); delete seen[k]; } else seen[k] = id;
  }
  for (const k in seen) singles.push(seen[k]);
  singles.sort((a, b) => R.tileValue(g.tile(b), g.okey) - R.tileValue(g.tile(a), g.okey));
  while (jokers.length && singles.length) pairs.push([singles.shift(), jokers.shift()]);
  return pairs;
}

function sum(g, groups) { return groups.reduce((s, gr) => s + R.classify(g.tiles(gr), g.okey).value, 0); }

function play(g, seat) {
  if (g.status !== 'playing' || g.turn !== seat) return;
  if (g.phase === 'draw') {
    g.act(seat, { type: 'draw' });
    if (g.status !== 'playing') return;
  }
  const p = g.players[seat];
  const keepOne = groups => p.hand.length - groups.flat().length >= 1;

  if (!p.opened) {
    let groups = findGroups(g, p.hand);
    while (groups.length && !keepOne(groups)) groups.pop();
    if (groups.length && sum(g, groups) >= g.threshold()) g.act(seat, { type: 'lay', melds: groups });
    else {
      let pairs = findPairs(g, p.hand);
      while (pairs.length && !keepOne(pairs)) pairs.pop();
      if (pairs.length >= R.CFG.pairsMin) g.act(seat, { type: 'lay', melds: pairs, pairs: true });
    }
  } else {
    if (p.openType === 'pairs') {
      let pairs = findPairs(g, p.hand).filter(pr => !pr.some(id => g.isJoker(id)));
      while (pairs.length && !keepOne(pairs)) pairs.pop();
      if (pairs.length) g.act(seat, { type: 'lay', melds: pairs, pairs: true });
    } else {
      let groups = findGroups(g, p.hand);
      while (groups.length && !keepOne(groups)) groups.pop();
      if (groups.length) g.act(seat, { type: 'lay', melds: groups });
    }
    // Yerdəki qruplara daş işlət
    let changed = true;
    while (changed && p.hand.length > 1) {
      changed = false;
      for (const id of p.hand.slice()) {
        if (g.isJoker(id) || p.hand.length <= 1) continue;
        const m = g.table.find(m => R.tryExtend(m, g.tiles(m.tiles), [g.tile(id)], g.okey));
        if (m && !g.act(seat, { type: 'add', meldId: m.id, tiles: [id] }).err) { changed = true; break; }
      }
    }
  }

  // At: qruplarda olmayan, işlək olmayan, ən böyük daş
  const inGroups = new Set(findGroups(g, p.hand).flat());
  const pairKeep = p.openType === 'pairs' ? new Set(findPairs(g, p.hand).flat()) : new Set();
  const val = id => R.tileValue(g.tile(id), g.okey);
  // Yaxın daşları olan (qrupa yaxın) daşları saxla
  const near = id => {
    const a = R.eff(g.tile(id), g.okey);
    let s = 0;
    for (const o of p.hand) {
      if (o === id || g.isJoker(o)) continue;
      const b = R.eff(g.tile(o), g.okey);
      if (b.c === a.c && Math.abs(b.n - a.n) <= 2 && b.n !== a.n) s += 3 - Math.abs(b.n - a.n);
      if (b.n === a.n && b.c !== a.c) s += 2;
    }
    return s;
  };
  const cands = h => h.slice().sort((a, b) => (near(a) - near(b)) || (val(b) - val(a)));
  const order = [
    p.hand.filter(id => !g.isJoker(id) && !inGroups.has(id) && !pairKeep.has(id) && !g.isWorkable(id)),
    p.hand.filter(id => !g.isJoker(id) && !g.isWorkable(id)),
    p.hand.filter(id => !g.isJoker(id)),
    p.hand
  ];
  let pick = null;
  for (const list of order) if (list.length) { pick = cands(list)[0]; break; }
  // Son daş okeydirsə, okeylə bitir
  if (p.hand.length === 1) pick = p.hand[0];
  const r = g.act(seat, { type: 'discard', tile: pick });
  if (r.err) throw new Error('Bot atma xətası: ' + r.err);
}

module.exports = { play, findGroups, findPairs };
