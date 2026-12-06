// Okey qaydaları: həm serverdə, həm brauzerdə istifadə olunur.
// Daş: {id, c (0-3 rəng), n (1-13)} və ya {id, fake:true} (saxta okey).
(function (root) {
  const CFG = {
    firstOpenMin: 51,   // ilk açılış üçün minimum xal
    pairsMin: 5,        // cüt açmaq üçün minimum cüt sayı
    penalty: 51,        // işlək daş atma və açmama cəriməsi
    bigOpen: 101,       // bu xal və yuxarı açılışda açmayanlara 102 yazılır
    target: 1001,       // bu xala çatan uduzur
    winnerScore: 0      // əli bitirənə yazılan xal
  };

  const COLOR_NAMES = ['Qırmızı', 'Sarı', 'Mavi', 'Qara'];

  // Saxta okey okeyin yerini tutur; əsl okey daşları jokerdir.
  function eff(t, okey) { return t.fake ? { c: okey.c, n: okey.n } : { c: t.c, n: t.n }; }
  function isJoker(t, okey) { return !t.fake && t.c === okey.c && t.n === okey.n; }

  // Seriya: eyni rəng, ardıcıl. 1 həm əvvəldə (1-2-3), həm 13-dən sonra (12-13-1) gələ bilər.
  function checkRun(tiles, okey) {
    const len = tiles.length;
    if (len < 3 || len > 13) return null;
    const k = tiles.findIndex(t => !isJoker(t, okey));
    if (k < 0) return null;
    const color = eff(tiles[k], okey).c;
    for (const t of tiles) if (!isJoker(t, okey) && eff(t, okey).c !== color) return null;
    const first = eff(tiles[k], okey).n;
    const cands = first === 1 ? [1, 14] : [first];
    for (const cv of cands) {
      const s = cv - k;
      if (s < 1 || s + len - 1 > 14) continue;
      let ok = true, value = 0;
      for (let i = 0; i < len; i++) {
        const e = s + i;
        const t = tiles[i];
        if (!isJoker(t, okey)) {
          const n = eff(t, okey).n;
          if (!(n === e || (n === 1 && e === 14))) { ok = false; break; }
        }
        value += e === 14 ? 1 : e;
      }
      if (ok) return { kind: 'run', value };
    }
    return null;
  }

  // Per: eyni rəqəm, fərqli rənglər, 3-4 daş.
  function checkSet(tiles, okey) {
    if (tiles.length < 3 || tiles.length > 4) return null;
    const real = tiles.filter(t => !isJoker(t, okey)).map(t => eff(t, okey));
    if (!real.length) return null;
    const n = real[0].n;
    const colors = new Set();
    for (const r of real) {
      if (r.n !== n || colors.has(r.c)) return null;
      colors.add(r.c);
    }
    return { kind: 'set', value: n * tiles.length };
  }

  function checkPair(tiles, okey) {
    if (tiles.length !== 2) return null;
    const [a, b] = tiles;
    if (isJoker(a, okey) || isJoker(b, okey)) return { kind: 'pair', value: 0 };
    const ea = eff(a, okey), eb = eff(b, okey);
    if (ea.c === eb.c && ea.n === eb.n) return { kind: 'pair', value: 0 };
    return null;
  }

  // Qrupu yoxla: ən çox xal verən düzgün növü qaytar.
  function classify(tiles, okey) {
    const s = checkSet(tiles, okey), r = checkRun(tiles, okey);
    if (s && r) return s.value >= r.value ? s : r;
    return s || r;
  }

  function checkKind(kind, tiles, okey) {
    if (kind === 'run') return checkRun(tiles, okey);
    if (kind === 'set') return checkSet(tiles, okey);
    if (kind === 'pair') return checkPair(tiles, okey);
    return null;
  }

  // Yerdəki qrupa daş(lar) əlavə et: sona və ya əvvələ. Uğurlu olarsa yeni sıranı qaytarır.
  function tryExtend(meld, meldTiles, newTiles, okey) {
    if (meld.kind === 'pair') return null;
    if (meld.kind === 'set') {
      const all = meldTiles.concat(newTiles);
      return checkSet(all, okey) ? all : null;
    }
    const end = meldTiles.concat(newTiles);
    if (checkRun(end, okey)) return end;
    const start = newTiles.concat(meldTiles);
    if (checkRun(start, okey)) return start;
    return null;
  }

  function tileValue(t, okey) { return eff(t, okey).n; }

  const api = { CFG, COLOR_NAMES, eff, isJoker, checkRun, checkSet, checkPair, classify, checkKind, tryExtend, tileValue };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.OkeyRules = api;
})(this);
