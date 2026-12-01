// src/lib/push.js
// Web Push (VAPID). Si faltan las claves, las notificaciones se omiten sin romper la petición.
const { env } = require("../config/env");
const { db } = require("./db");
const { sendNotification } = require("./webpush");

const vapid = { publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY, subject: env.VAPID_SUBJECT };
const enabled = !!(vapid.publicKey && vapid.privateKey);

// Nunca lanza: un fallo de push no debe deshacer una cita ya guardada.
async function notifyUser(userId, payload) {
  if (!enabled || !userId) return 0;
  try {
    const subs = await db.pushSubscription.findMany({ where: { userId } });
    const body = JSON.stringify(payload);
    const results = await Promise.all(
      subs.map(async (s) => {
        try {
          const status = await sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, body, vapid);
          // 404/410: el navegador revocó la suscripción
          if (status === 404 || status === 410)
            await db.pushSubscription.delete({ where: { id: s.id } }).catch(() => {});
          else if (status >= 400) console.error("Push error:", status);
          return status < 300;
        } catch (err) {
          console.error("Push error:", err.name);
          return false;
        }
      }),
    );
    return results.filter(Boolean).length;
  } catch (err) {
    console.error("Push error:", err.name);
    return 0;
  }
}

// El prestador se identifica por ProviderProfile.id; la suscripción, por User.id
async function notifyProvider(providerId, payload) {
  const p = await db.providerProfile
    .findUnique({ where: { id: providerId }, select: { userId: true } })
    .catch(() => null);
  return notifyUser(p?.userId, payload);
}

module.exports = { notifyUser, notifyProvider, pushEnabled: enabled };
