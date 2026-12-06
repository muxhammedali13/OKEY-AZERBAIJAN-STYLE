// Oyun serverinin ünvanı.
// Boş qalsa, səhifə hansı saytdan açılıbsa o saytın serverinə qoşulur (məs. Render-də hamısı birlikdə).
// Səhifə Netlify-dadırsa, buraya Render serverinin ünvanını yazın, məsələn:
//   window.OKEY_SERVER = 'https://okey101.onrender.com';
// Lokal yoxlamada (localhost) həmişə öz serverinə qoşulur.
window.OKEY_SERVER = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) ? '' : 'https://okey101-ugxk.onrender.com';
