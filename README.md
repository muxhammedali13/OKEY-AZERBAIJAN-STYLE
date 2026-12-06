# Okey 101 — Online (öz qaydalarımızla)

## İşə salmaq
```
npm install
npm start
```
Sonra brauzerdə: http://localhost:3000

## Dostlarla internetdə oynamaq
Səsli danışıq üçün sayt **https** ilə açılmalıdır. İki yol var:
1. **Öz kompüterindən (tez):** `cloudflared tunnel --url http://localhost:3000` — verilən https linkini dostlara göndər. Kompüter açıq qalmalıdır.
2. **Daimi server:** layihəni Render, Railway və ya Fly.io kimi bir xidmətə yüklə (Node.js, `npm start`, WebSocket dəstəyi lazımdır).

## Rəsmi sayt: Netlify (səhifə) + Render (oyun serveri)
Netlify yalnız statik səhifə saxlayır, daimi WebSocket serveri işlədə bilmir. Ona görə:
- **Render** (pulsuz) — oyun serveri (`server.js`, WebSocket, səs siqnalları)
- **Netlify** (pulsuz) — oyun səhifəsi, məs. `okey101.netlify.app`

1. **GitHub**: layihəni yeni repoya yüklə (`node_modules` və `public/vendor` lazım deyil — `.gitignore` var).
2. **Render** → New → *Blueprint* (və ya *Web Service*) → həmin repo. `render.yaml` hazırdır: `npm install`, `npm start`, plan *free*.
   Verilən ünvanı götür, məs. `https://okey101.onrender.com`.
3. **Netlify** → Add new site → *Import from Git* → həmin repo. `netlify.toml` hazırdır (`npm run build`, qovluq `public`).
   *Site configuration → Environment variables*: `OKEY_SERVER` = `https://okey101.onrender.com` → yenidən deploy et.
4. Sayt adını dəyiş (*Site name*: məs. `okey101`) və linki dostlara göndər.

Qeydlər:
- Render-in pulsuz planı 15 dəqiqə boş qalanda yatır; ilk girişdə server ~30–50 saniyəyə oyanır. Server yenidən başlayanda açıq otaqlar silinir.
- Hamısını yalnız Render-də də saxlamaq olar (3-cü addım lazım deyil): Render ünvanını birbaşa dostlara göndər.
- Səsli danışıq üçün https lazımdır — hər iki xidmət https verir. Saytı açanda mikrofon icazəsi avtomatik soruşulur.
- Bəzi mobil internet/ofis şəbəkələrində səsli danışıq birbaşa qoşulmaya bilər (TURN server lazımdır, `public/voice.js` → `ice`).

## Qaydaları dəyişmək
Əsas rəqəmlər `public/rules.js` faylının başındakı `CFG`-dədir:
`firstOpenMin` (51), `pairsMin` (5), `penalty` (51), `bigOpen` (101), `target` (1001), `winnerScore` (0).

## Rejimlər və əlavə qaydalar
- Rejimlər: **1-1-1-1**, **2-2** və **1v1** (iki nəfər; rəqib qarşıda oturur, "sol" elə rəqibdir).
- Növbə vaxtı: çəkib atmaq üçün **35 saniyə**; həmin növbədə əl açsan **+15 saniyə**. Vaxt bitəndə oyun özü yığından çəkir və cərimə olmayan bir daş atır. (`game.js`: `TURN_MS`, `OPEN_BONUS_MS`)
- Okey səhvən atılsa: atandan başqa hamı **10 saniyə** ərzində atılmış okeyə toxunub götürə bilər. Heç bir xüsusi işarə göstərilmir; vaxt keçəndən sonra heç kim götürə bilməz.
- Okeyi ıstakada seçib **🔄 Okeyi çevir** — arxası üstə (ağ) görünür, yalnız sənin ekranında.
- Sağ yuxarı küncdə **Istakada: X xal** — ıstakada yan-yana düzülmüş keçərli qrupların (məs. 11-12-13, 7-8-9, 11-11-11) cəmi və düzgün cütlərin sayı. Açmağa bəs edəndə yaşıl olur.

## Səs düymələri
- Sol tərəfdə **🔊 Səslər** paneli: basılan səsi otaqdakı hamı eşidir, hər oyunçu **1.2 saniyədən bir** basa bilər.
- Səslər `public/sounds/` qovluğundadır; düymənin adı fayl adıdır (`01-Bayra bled.wav` → "Bayra bled"). Yeni səs əlavə etmək üçün faylı ora qoymaq kifayətdir.
- ⚙️-də: səs düymələrini eşit / səsi.

## 3D və idarəetmə
- Daşa toxun — seç; sürüşdür — ıstakada yerini dəyiş; sağ küncdəki atma yerinə sürüşdür — at; yerdəki qrupa sürüşdür — işlət.
- Kamera: bir barmaq/siçan — fırlat, iki barmaq/təkər — yaxınlaşdır, 🎥 — görünüşü sıfırla.
- Səs: 🎙 düyməsini basıb saxla (kompüterdə **V** və ya **Boşluq**). 🔊 panelində hər oyunçunu ayrıca səssizə almaq və ümumi səs.
- ⚙️: qrafika (Avtomatik/Aşağı/Orta/Yüksək/Ultra), səs effektləri, fon musiqisi.

## Fayllar
- `public/3d/scene.js` — masa, ıstakalar, otaq, işıq, effektlər, keyfiyyət presetləri
- `public/3d/tiles.js` — daşlar (instancing) və animasiyalar
- `public/3d/textures.js` — keçə, ağac, daş üzləri (cihazda yaradılır)
- `public/3d/sfx.js` — səs effektləri və fon musiqisi
- `public/voice.js` — bas-danış səsli danışıq
- `game.js` — oyun qaydaları (açma, işləmə, cərimə, hesab)
- `public/rules.js` — seriya/per/cüt yoxlaması (server və brauzer üçün ortaq)
- `bot.js` — boş yerlər üçün sadə bot
- `server.js` — otaqlar, yerlər, səs siqnalları
- `public/` — oyun ekranı, `voice.js` — səsli danışıq (WebRTC)
- `test/sim.js` — qayda testləri və botlarla minlərlə əl (`npm test`)
