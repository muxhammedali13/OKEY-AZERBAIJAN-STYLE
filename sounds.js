// Səs düymələrinin siyahısı: public/sounds qovluğundakı fayllar (server və statik build üçün ortaq).
const fs = require('fs');
const path = require('path');

const SOUND_EXT = ['.mp3', '.m4a', '.aac', '.ogg', '.opus', '.wav', '.webm', '.mp4', '.mov'];
const cache = new Map(); // fayl -> {mtime, dur}

// WAV faylının uzunluğu (saniyə) başlıqdan; başqa formatlar üçün təxmini 8 s
function duration(file) {
  try {
    const st = fs.statSync(file);
    const c = cache.get(file);
    if (c && c.mtime === st.mtimeMs) return c.dur;
    let dur = 8;
    if (path.extname(file).toLowerCase() === '.wav') {
      const fd = fs.openSync(file, 'r'); const b = Buffer.alloc(4096);
      const n = fs.readSync(fd, b, 0, 4096, 0); fs.closeSync(fd);
      const byteRate = b.readUInt32LE(28);
      let off = 12;
      while (off + 8 <= n) {
        const id = b.toString('ascii', off, off + 4), size = b.readUInt32LE(off + 4);
        if (id === 'data') { dur = Math.min(size, st.size - off - 8) / byteRate; break; }
        off += 8 + size + (size & 1);
      }
    }
    dur = Math.round(dur * 10) / 10;
    cache.set(file, { mtime: st.mtimeMs, dur });
    return dur;
  } catch { return 8; }
}

function soundList(dir) {
  let files = [];
  try { files = fs.readdirSync(dir).filter(f => SOUND_EXT.includes(path.extname(f).toLowerCase())).sort(); } catch {}
  return files.map((f, i) => ({
    id: i, file: '/sounds/' + encodeURIComponent(f), dur: duration(path.join(dir, f)),
    name: path.basename(f, path.extname(f)).replace(/^\d+[-_ .]*/, '').replace(/[_-]+/g, ' ')
  }));
}

module.exports = { soundList, SOUND_EXT };
