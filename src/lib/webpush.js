// src/lib/webpush.js
// Web Push con node:crypto: firma VAPID (RFC 8292) y cifrado aes128gcm (RFC 8291).
// Sin dependencias: el registro de npm no era accesible al implementarlo y esto son ~50 líneas.
const crypto = require("node:crypto");

const b64u = (buf) => Buffer.from(buf).toString("base64url");
const fromB64u = (s) => Buffer.from(s, "base64url");

function generateVapidKeys() {
  const ecdh = crypto.createECDH("prime256v1");
  ecdh.generateKeys();
  return { publicKey: b64u(ecdh.getPublicKey()), privateKey: b64u(ecdh.getPrivateKey()) };
}

function vapidHeader(endpoint, { publicKey, privateKey, subject }) {
  const pub = fromB64u(publicKey); // 0x04 || x || y
  const key = crypto.createPrivateKey({
    format: "jwk",
    key: { kty: "EC", crv: "P-256", d: privateKey, x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33, 65)) },
  });
  const header = b64u(JSON.stringify({ typ: "JWT", alg: "ES256" }));
  const claims = b64u(
    JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject }),
  );
  const signature = crypto.sign("sha256", Buffer.from(`${header}.${claims}`), { key, dsaEncoding: "ieee-p1363" });
  return `vapid t=${header}.${claims}.${b64u(signature)}, k=${publicKey}`;
}

// Un solo registro (payload < 4 KB)
function encrypt(payload, { p256dh, auth }) {
  const uaPublic = fromB64u(p256dh);
  const ecdh = crypto.createECDH("prime256v1");
  const asPublic = ecdh.generateKeys();
  const ikm = Buffer.from(
    crypto.hkdfSync("sha256", ecdh.computeSecret(uaPublic), fromB64u(auth),
      Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic]), 32),
  );
  const salt = crypto.randomBytes(16);
  const cek = Buffer.from(crypto.hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
  const nonce = Buffer.from(crypto.hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
  const cipher = crypto.createCipheriv("aes-128-gcm", cek, nonce);
  const body = Buffer.concat([cipher.update(Buffer.concat([Buffer.from(payload), Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const rs = Buffer.alloc(4);
  rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([asPublic.length]), asPublic, body]);
}

// Devuelve el código HTTP del servicio push (201 = entregado; 404/410 = suscripción vencida)
async function sendNotification(subscription, payload, vapid, ttl = 3600) {
  const res = await fetch(subscription.endpoint, {
    method: "POST",
    headers: {
      Authorization: vapidHeader(subscription.endpoint, vapid),
      TTL: String(ttl),
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
    },
    body: encrypt(payload, subscription.keys),
    signal: AbortSignal.timeout(8000),
  });
  return res.status;
}

module.exports = { generateVapidKeys, vapidHeader, encrypt, sendNotification };
