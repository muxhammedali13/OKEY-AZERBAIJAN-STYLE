// Prosedur teksturalar: yüklənmə tələb etmir, cihazda yaradılır.
import * as THREE from 'three';

function canvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }

// Sadə dəyər səs-küyü (value noise), təkrarlanan
function makeNoise(size, scale, seed = 1) {
  const g = new Float32Array((scale + 1) * (scale + 1));
  let s = seed * 9301 + 49297;
  const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
  for (let i = 0; i < g.length; i++) g[i] = rnd();
  const at = (x, y) => g[(y % scale) * (scale + 1) + (x % scale)];
  const out = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const fx = x / size * scale, fy = y / size * scale;
    const x0 = Math.floor(fx), y0 = Math.floor(fy);
    const tx = fx - x0, ty = fy - y0;
    const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
    const a = at(x0, y0), b = at(x0 + 1, y0), c = at(x0, y0 + 1), d = at(x0 + 1, y0 + 1);
    out[y * size + x] = a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
  }
  return out;
}

function heightToNormal(h, size, strength) {
  const c = canvas(size, size), ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const l = h[y * size + (x - 1 + size) % size], r = h[y * size + (x + 1) % size];
    const u = h[((y - 1 + size) % size) * size + x], d = h[((y + 1) % size) * size + x];
    let nx = (l - r) * strength, ny = (u - d) * strength, nz = 1;
    const len = Math.hypot(nx, ny, nz); nx /= len; ny /= len; nz /= len;
    const i = (y * size + x) * 4;
    img.data[i] = (nx * 0.5 + 0.5) * 255; img.data[i + 1] = (ny * 0.5 + 0.5) * 255; img.data[i + 2] = (nz * 0.5 + 0.5) * 255; img.data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

function tex(c, repeat = 1, srgb = true) {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

// Yaşıl keçə: rəng + incə lif toxuması (normal map)
export function feltTextures(size = 512) {
  const n1 = makeNoise(size, 64, 3), n2 = makeNoise(size, 256, 7);
  const h = new Float32Array(size * size);
  for (let i = 0; i < h.length; i++) h[i] = n1[i] * 0.4 + n2[i] * 0.6 + (Math.random() - 0.5) * 0.25;
  const c = canvas(size, size), ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  for (let i = 0; i < h.length; i++) {
    const v = 0.88 + h[i] * 0.16;
    img.data[i * 4] = 26 * v; img.data[i * 4 + 1] = 104 * v; img.data[i * 4 + 2] = 66 * v; img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return { map: tex(c, 6), normal: tex(heightToNormal(h, size, 2.2), 6, false) };
}

// Tünd ağac: damarlar
export function woodTextures(size = 512, tone = [92, 52, 24]) {
  const c = canvas(size, size), ctx = c.getContext('2d');
  const n = makeNoise(size, 8, 11), f = makeNoise(size, 128, 5);
  const img = ctx.createImageData(size, size);
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = y * size + x;
    const warp = n[i] * 6;
    const ring = Math.sin((y / size) * 60 + warp * 3 + Math.sin(x / size * 6.28) * 0.6) * 0.5 + 0.5;
    const grain = Math.pow(ring, 3) * 0.35 + f[i] * 0.15;
    h[i] = ring * 0.6 + f[i] * 0.4;
    const k = 0.75 + grain * 0.7 - (1 - ring) * 0.12;
    img.data[i * 4] = tone[0] * k; img.data[i * 4 + 1] = tone[1] * k; img.data[i * 4 + 2] = tone[2] * k; img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  // rougness: damarlarda bir az kobud
  const r = canvas(size, size), rc = r.getContext('2d'), ri = rc.createImageData(size, size);
  for (let i = 0; i < h.length; i++) { const v = 90 + h[i] * 90; ri.data[i * 4] = ri.data[i * 4 + 1] = ri.data[i * 4 + 2] = v; ri.data[i * 4 + 3] = 255; }
  rc.putImageData(ri, 0, 0);
  return { map: tex(c, 1), normal: tex(heightToNormal(h, size, 1.2), 1, false), rough: tex(r, 1, false) };
}

// Kərpic divar (loft fonu)
export function brickTexture() {
  const c = canvas(512, 512), ctx = c.getContext('2d');
  ctx.fillStyle = '#3b2a22'; ctx.fillRect(0, 0, 512, 512);
  const bw = 64, bh = 28;
  for (let row = 0; row < 512 / bh + 1; row++) for (let col = -1; col < 512 / bw + 1; col++) {
    const x = col * bw + (row % 2 ? bw / 2 : 0), y = row * bh;
    const v = 70 + Math.random() * 40;
    ctx.fillStyle = `rgb(${v + 40},${v * 0.55},${v * 0.4})`;
    ctx.fillRect(x + 2, y + 2, bw - 4, bh - 4);
  }
  return tex(c, 4);
}

// Döşəmə taxtası
export function floorTexture() {
  const c = canvas(512, 512), ctx = c.getContext('2d');
  for (let i = 0; i < 8; i++) {
    const v = 50 + Math.random() * 25;
    ctx.fillStyle = `rgb(${v + 30},${v + 12},${v})`;
    ctx.fillRect(0, i * 64, 512, 62);
    ctx.fillStyle = '#0006'; ctx.fillRect(0, i * 64 + 62, 512, 2);
    for (let k = 0; k < 40; k++) { ctx.fillStyle = `rgba(0,0,0,${Math.random() * 0.08})`; ctx.fillRect(Math.random() * 512, i * 64 + Math.random() * 60, 80 + Math.random() * 200, 1); }
  }
  return tex(c, 6);
}

// ---- Daş üzləri atlası ----
// 13 sütun x 10 sıra. 0-51: adi daşlar, 52-103: okey (joker) üzü, 104: saxta okey, 105: boş üz.
export const ATLAS = { cols: 13, rows: 10, cellW: 160, cellH: 216 };
export const CELL_FAKE = 104, CELL_BLANK = 105, CELL_IND = 106; // 106: göstərici (qırmızı ulduzlu), oyun boyu yenidən çəkilir
export const TILE_COLORS = ['#b3000c', '#d27300', '#0a3d9e', '#0d0d10'];

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

function drawFaceBg(ctx, x, y, w, h, tint) {
  const g = ctx.createLinearGradient(0, y, 0, y + h);
  g.addColorStop(0, tint ? '#fff6d8' : '#fbf6e8'); g.addColorStop(1, tint ? '#f3e3b0' : '#efe7d2');
  ctx.fillStyle = g; ctx.fillRect(x, y, w, h);
}

// Dərin (oyma) görünüşlü rəqəm
function engraved(ctx, text, cx, cy, size, color) {
  ctx.font = `900 ${size}px "Arial Black", "Segoe UI Black", Impact, sans-serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(255,255,255,0.95)'; ctx.fillText(text, cx + 3, cy + 3);  // alt işıq kənarı (oyma effekti)
  ctx.fillStyle = 'rgba(0,0,0,0.55)'; ctx.fillText(text, cx - 2, cy - 2);       // yuxarı kölgə
  ctx.fillStyle = color; ctx.fillText(text, cx, cy);
  ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.strokeText(text, cx, cy);
}

function star(ctx, cx, cy, r, color) {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? r * 0.45 : r;
    ctx.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
  }
  ctx.closePath(); ctx.fillStyle = color; ctx.fill();
  ctx.lineWidth = 2; ctx.strokeStyle = '#7a5600'; ctx.stroke();
}

// Adi daş üzü
function drawNumber(ctx, x, y, col, n, dot = true) {
  const { cellW, cellH } = ATLAS;
  const size = n >= 10 ? 112 : 150;
  engraved(ctx, String(n), x + cellW / 2, y + cellH * 0.43, size, TILE_COLORS[col]);
  if (!dot) return;
  ctx.beginPath(); ctx.arc(x + cellW / 2, y + cellH * 0.82, 13, 0, Math.PI * 2);
  ctx.fillStyle = TILE_COLORS[col]; ctx.fill();
  ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.stroke();
}

// Göstərici daşı: adi üz + iri qırmızı ulduz və qırmızı çərçivə (hamı bilsin ki bu göstəricidir)
const AT = { ctx: null, tex: null, key: null };
function drawIndicatorCell(col, n) {
  const { cols, cellW, cellH } = ATLAS, ctx = AT.ctx;
  const x = (CELL_IND % cols) * cellW, y = Math.floor(CELL_IND / cols) * cellH;
  drawFaceBg(ctx, x, y, cellW, cellH, false);
  drawNumber(ctx, x, y, col, n, false);
  ctx.lineWidth = 12; ctx.strokeStyle = '#d0101e';
  roundRect(ctx, x + 9, y + 9, cellW - 18, cellH - 18, 18); ctx.stroke();
  const cx = x + cellW / 2, cy = y + cellH * 0.8, R = 30;
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? R * 0.45 : R;
    ctx.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
  }
  ctx.closePath(); ctx.fillStyle = '#e3121f'; ctx.fill();
  ctx.lineWidth = 3; ctx.strokeStyle = '#6d0010'; ctx.stroke();
}

export function buildAtlas() {
  const { cols, rows, cellW, cellH } = ATLAS;
  const c = canvas(cols * cellW, rows * cellH), ctx = c.getContext('2d');
  const cell = i => [(i % cols) * cellW, Math.floor(i / cols) * cellH];
  for (let i = 0; i < cols * rows; i++) { const [x, y] = cell(i); drawFaceBg(ctx, x, y, cellW, cellH, false); }
  for (let joker = 0; joker < 2; joker++)
    for (let col = 0; col < 4; col++)
      for (let n = 1; n <= 13; n++) {
        const idx = joker * 52 + col * 13 + n - 1;
        const [x, y] = cell(idx);
        drawFaceBg(ctx, x, y, cellW, cellH, !!joker);
        drawNumber(ctx, x, y, col, n);
        if (joker) {
          ctx.lineWidth = 7; ctx.strokeStyle = '#d4a017';
          roundRect(ctx, x + 8, y + 8, cellW - 16, cellH - 16, 16); ctx.stroke();
          star(ctx, x + cellW / 2, y + 26, 16, '#ffcf33');
          ctx.font = '800 20px "Segoe UI", sans-serif'; ctx.fillStyle = '#9a6b00'; ctx.textAlign = 'center';
          ctx.fillText('OKEY', x + cellW / 2, y + cellH - 18);
        }
      }
  // Saxta okey: yaşıl yonca emblemi
  {
    const [x, y] = cell(CELL_FAKE);
    const cx = x + cellW / 2, cy = y + cellH * 0.45;
    ctx.fillStyle = '#1f7a3a';
    for (let k = 0; k < 4; k++) {
      const a = k * Math.PI / 2 + Math.PI / 4;
      ctx.beginPath(); ctx.arc(cx + Math.cos(a) * 22, cy + Math.sin(a) * 22, 22, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillRect(cx - 4, cy + 20, 8, 42);
    star(ctx, cx, cy, 15, '#ffcf33');
    ctx.font = '800 20px "Segoe UI", sans-serif'; ctx.fillStyle = '#1f7a3a'; ctx.textAlign = 'center';
    ctx.fillText('SAXTA', cx, y + cellH - 18);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  AT.ctx = ctx; AT.tex = t; AT.key = null;
  return t;
}

export function cellFor(t, okey) {
  if (!t) return CELL_BLANK;
  if (t.fake) return CELL_FAKE;
  const joker = okey && t.c === okey.c && t.n === okey.n;
  // Göstərici: okeydən bir əvvəlki rəqəm, eyni rəng
  if (okey && AT.ctx && t.c === okey.c && t.n === (okey.n === 1 ? 13 : okey.n - 1)) {
    const key = t.c * 13 + t.n;
    if (AT.key !== key) { AT.key = key; drawIndicatorCell(t.c, t.n); AT.tex.needsUpdate = true; }
    return CELL_IND;
  }
  return (joker ? 52 : 0) + t.c * 13 + t.n - 1;
}
