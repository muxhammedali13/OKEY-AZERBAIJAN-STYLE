// Statik sayt üçün hazırlıq (Netlify): three.js fayllarını və səs siyahısını public/ içinə qoyur.
// İstifadə: npm run build   (OKEY_SERVER mühit dəyişəni verilsə, config.js-ə yazılır)
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const pub = path.join(root, 'public');
const three = path.join(root, 'node_modules', 'three');

// 1) three.js → public/vendor/three (yalnız lazım olanlar)
const vend = path.join(pub, 'vendor', 'three');
fs.rmSync(vend, { recursive: true, force: true });
fs.mkdirSync(path.join(vend, 'build'), { recursive: true });
fs.copyFileSync(path.join(three, 'build', 'three.module.js'), path.join(vend, 'build', 'three.module.js'));
fs.cpSync(path.join(three, 'examples', 'jsm'), path.join(vend, 'examples', 'jsm'), { recursive: true });

// 2) Səs siyahısı → public/sounds/list.json (server.js-dəki ilə eyni qayda)
const SOUND_EXT = ['.mp3', '.m4a', '.aac', '.ogg', '.opus', '.wav', '.webm', '.mp4', '.mov'];
const sdir = path.join(pub, 'sounds');
const files = fs.existsSync(sdir) ? fs.readdirSync(sdir).filter(f => SOUND_EXT.includes(path.extname(f).toLowerCase())).sort() : [];
const list = files.map((f, i) => ({ id: i, file: '/sounds/' + encodeURIComponent(f), name: path.basename(f, path.extname(f)).replace(/^\d+[-_ .]*/, '').replace(/[_-]+/g, ' ') }));
fs.writeFileSync(path.join(sdir, 'list.json'), JSON.stringify(list));

// 3) Server ünvanı
if (process.env.OKEY_SERVER) {
  fs.writeFileSync(path.join(pub, 'config.js'), `window.OKEY_SERVER = ${JSON.stringify(process.env.OKEY_SERVER)};\n`);
}
console.log(`Hazırdır: three.js köçürüldü, ${list.length} səs, server: ${process.env.OKEY_SERVER || '(eyni sayt)'}`);
