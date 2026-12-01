// Genera un par de claves VAPID para Web Push: node scripts/vapid-keys.js
console.log(JSON.stringify(require("../src/lib/webpush").generateVapidKeys(), null, 2));
