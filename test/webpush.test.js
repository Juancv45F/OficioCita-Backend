// El cifrado y la firma se comprueban descifrando como lo haría el navegador.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { generateVapidKeys, vapidHeader, encrypt } = require("../src/lib/webpush");

test("encrypt produce aes128gcm que el agente de usuario puede descifrar", () => {
  const ua = crypto.createECDH("prime256v1");
  const uaPublic = ua.generateKeys();
  const auth = crypto.randomBytes(16);
  const body = encrypt('{"title":"Hola"}', { p256dh: uaPublic.toString("base64url"), auth: auth.toString("base64url") });

  const salt = body.subarray(0, 16);
  assert.equal(body.readUInt32BE(16), 4096);
  const idlen = body[20];
  const asPublic = body.subarray(21, 21 + idlen);
  const data = body.subarray(21 + idlen);
  const ikm = crypto.hkdfSync("sha256", ua.computeSecret(asPublic), auth,
    Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic]), 32);
  const cek = Buffer.from(crypto.hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
  const nonce = Buffer.from(crypto.hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
  const decipher = crypto.createDecipheriv("aes-128-gcm", cek, nonce);
  decipher.setAuthTag(data.subarray(-16));
  const plain = Buffer.concat([decipher.update(data.subarray(0, -16)), decipher.final()]);
  assert.equal(plain.at(-1), 2);
  assert.equal(plain.subarray(0, -1).toString(), '{"title":"Hola"}');
});

test("vapidHeader firma un JWT ES256 verificable con la clave pública", () => {
  const keys = generateVapidKeys();
  const header = vapidHeader("https://fcm.googleapis.com/fcm/send/abc", { ...keys, subject: "mailto:a@b.c" });
  const [, token, k] = header.match(/^vapid t=([^,]+), k=(.+)$/);
  assert.equal(k, keys.publicKey);
  const [h, c, s] = token.split(".");
  const pub = Buffer.from(keys.publicKey, "base64url");
  const key = crypto.createPublicKey({ format: "jwk", key: { kty: "EC", crv: "P-256",
    x: pub.subarray(1, 33).toString("base64url"), y: pub.subarray(33).toString("base64url") } });
  assert.ok(crypto.verify("sha256", Buffer.from(`${h}.${c}`), { key, dsaEncoding: "ieee-p1363" }, Buffer.from(s, "base64url")));
  const claims = JSON.parse(Buffer.from(c, "base64url"));
  assert.equal(claims.aud, "https://fcm.googleapis.com");
  assert.ok(claims.exp > Date.now() / 1000);
});
