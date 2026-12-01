// Pruebas HTTP de /api/v1 con la BD y Clerk simulados (sin red).
const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { generateVapidKeys } = require("../src/lib/webpush");
const vapid = generateVapidKeys();
Object.assign(process.env, {
  NODE_ENV: "test",
  DATABASE_URL: "postgresql://test:test@localhost/test",
  DIRECT_URL: "postgresql://test:test@localhost/test",
  CLERK_PUBLISHABLE_KEY: "pk_test_dGVzdC5jbGVyay5hY2NvdW50cy5kZXYk",
  CLERK_SECRET_KEY: "sk_test_not_a_real_secret",
  ID_HASH_SECRET: "test-only-secret-that-is-at-least-32-characters",
  VAPID_PUBLIC_KEY: vapid.publicKey,
  VAPID_PRIVATE_KEY: vapid.privateKey,
});

const users = {
  clerk_ana: { id: "u_ana", clerkId: "clerk_ana", firstName: "Ana", lastName: "Ruiz", role: "cliente", provider: null },
  clerk_bob: { id: "u_bob", clerkId: "clerk_bob", firstName: "Bob", lastName: "Paz", role: "cliente", provider: null },
};
const wednesday = { miercoles: [{ from: "09:00", to: "18:00" }] };
const providers = [
  {
    id: "p1", userId: "u_p1", status: "verificado", trades: ["Plomería"], yearsExperience: 5, bio: "Fugas <script>",
    coverage: { city: "Centro", radiusKm: 5 }, rates: { type: "visita", amount: 300 }, availability: wednesday,
    verifiedAt: new Date(), ratingAverage: 4.5, reviewCount: 2, user: { firstName: "Luis", lastName: "Hernández", avatarUrl: null },
  },
  {
    id: "p2", userId: "u_p2", status: "verificado", trades: ["Electricidad"], yearsExperience: 3, bio: "Luz",
    coverage: { city: "Pirámides", radiusKm: 5 }, rates: null, availability: wednesday,
    verifiedAt: new Date(), ratingAverage: 3, reviewCount: 1, user: { firstName: "María", lastName: "López", avatarUrl: null },
  },
];
let appointments, reviews, providerUpdates;
beforeEach(() => {
  appointments = [];
  reviews = [
    { id: "r1", authorId: "u_ana", providerId: "p1", rating: 5 },
    { id: "r2", authorId: "u_bob", providerId: "p1", rating: 3 },
  ];
  providerUpdates = [];
});
const pickSelect = (row, select) =>
  select ? Object.fromEntries(Object.keys(select).filter((k) => k in row).map((k) => [k, row[k]])) : row;

const db = {
  user: { findUnique: async ({ where }) => users[where.clerkId] ?? null },
  providerProfile: {
    findMany: async ({ where }) =>
      providers.filter((p) => !where.ratingAverage || p.ratingAverage >= where.ratingAverage.gte),
    findFirst: async ({ where }) => providers.find((p) => p.id === where.id) ?? null,
    findUnique: async ({ where }) => providers.find((p) => p.id === where.id) ?? null,
    update: async (args) => providerUpdates.push(args),
  },
  appointment: {
    count: async () => 0,
    create: async ({ data }) => {
      const row = { id: `c${appointments.length + 1}`, folio: `OC-${String(101 + appointments.length).padStart(4, "0")}`, status: "pendiente", review: null, ...data };
      appointments.push(row);
      return row;
    },
    findUnique: async ({ where }) => {
      const a = appointments.find((x) => x.id === where.id);
      return a && { ...a, provider: providers.find((p) => p.id === a.providerId) };
    },
    updateMany: async ({ where, data }) => {
      const a = appointments.find((x) => x.id === where.id && x.clientId === where.clientId && x.status === where.status);
      if (a) Object.assign(a, data);
      return { count: a ? 1 : 0 };
    },
  },
  review: {
    findUnique: async ({ where }) => reviews.find((r) => r.id === where.id) ?? null,
    delete: async ({ where }) => (reviews = reviews.filter((r) => r.id !== where.id)),
    aggregate: async ({ where }) => {
      const rs = reviews.filter((r) => r.providerId === where.providerId);
      return { _avg: { rating: rs.length ? rs.reduce((s, r) => s + r.rating, 0) / rs.length : null }, _count: rs.length };
    },
  },
  pushSubscription: { findMany: async () => [] },
  $transaction: async (f) => f(db),
};
const mock = (path, exports) => {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports };
};
mock("../src/lib/db", { db });
mock("@clerk/express", {
  clerkMiddleware: () => (_req, _res, next) => next(),
  getAuth: (req) => ({ userId: req.get("authorization")?.replace(/^Bearer /, "") || null }),
  clerkClient: {},
});
const { app, isAllowedOrigin } = require("../src/app");

let base, server;
before(async () => {
  server = app.listen(0);
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const call = async (path, { user, method = "GET", body } = {}) => {
  const res = await fetch(base + path, {
    method,
    headers: { "content-type": "application/json", ...(user && { authorization: `Bearer ${user}` }) },
    body: body && JSON.stringify(body),
  });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = undefined; }
  return { status: res.status, json, text, type: res.headers.get("content-type") };
};

// Próximo miércoles (hora de Ciudad de México) con al menos 2 días de margen
function nextWednesday() {
  for (let d = 2; ; d++) {
    const local = new Date(Date.now() + d * 86_400_000 - 6 * 3_600_000);
    if (local.getUTCDay() === 3) return local.toISOString().slice(0, 10);
  }
}

test("GET /health", async () => {
  assert.deepEqual((await call("/health")).json, { ok: true });
});

test("GET /api/v1/prestadores filtra por oficio, zona y calificación y pagina", async () => {
  const all = await call("/api/v1/prestadores");
  assert.equal(all.status, 200);
  assert.equal(all.json.total, 2);
  assert.deepEqual(Object.keys(all.json).sort(), ["items", "page", "pageSize", "total"]);
  const r = await call("/api/v1/prestadores?oficio=plomería&zona=centro&calificacion=4");
  assert.deepEqual(r.json.items.map((p) => p.id), ["p1"]);
  assert.equal(r.json.items[0].name, "Luis H.");
  assert.equal(r.json.items[0].city, "Centro");
  assert.equal((await call("/api/v1/prestadores?calificacion=5")).json.total, 0);
  assert.equal((await call("/api/v1/prestadores/p2")).json.ratingAverage, 3);
  assert.equal((await call("/api/v1/prestadores/nope")).status, 404);
});

test("la vista SSR devuelve HTML escapado", async () => {
  const r = await call("/prestadores");
  assert.equal(r.status, 200);
  assert.match(r.type, /text\/html/);
  assert.match(r.text, /Luis H\./);
  assert.match(r.text, /Fugas &lt;script&gt;/);
});

test("POST /api/v1/citas exige sesión, acepta fecha/hora y devuelve folio", async () => {
  const fecha = nextWednesday();
  const body = { prestadorId: "p1", servicio: "Plomería", descripcion: "Fuga bajo el fregadero", direccion: "Calle 5 #10", fecha, hora: "10:00" };
  assert.equal((await call("/api/v1/citas", { method: "POST", body })).status, 401);
  const r = await call("/api/v1/citas", { method: "POST", body, user: "clerk_ana" });
  assert.equal(r.status, 201);
  assert.equal(r.json.folio, "OC-0101");
  assert.equal(r.json.status, "pendiente");
  assert.equal(r.json.reviewId, null);
  assert.equal(appointments[0].scheduledAt.toISOString(), `${fecha}T16:00:00.000Z`);
  const bad = await call("/api/v1/citas", { method: "POST", body: { ...body, hora: "07:00" }, user: "clerk_ana" });
  assert.equal(bad.status, 400);
  const invalid = await call("/api/v1/citas", { method: "POST", body: { prestadorId: "p1" }, user: "clerk_ana" });
  assert.equal(invalid.status, 400);
  assert.ok(invalid.json.details.length);
});

test("PUT /api/v1/citas/:id solo para el dueño y en estado pendiente", async () => {
  const fecha = nextWednesday();
  await call("/api/v1/citas", {
    method: "POST", user: "clerk_ana",
    body: { providerId: "p1", service: "Plomería", description: "Fuga bajo el fregadero", address: "Calle 5 #10", fecha, hora: "10:00" },
  });
  const update = { fecha, hora: "12:00", descripcion: "La fuga ahora también gotea en el piso" };
  assert.equal((await call("/api/v1/citas/c1", { method: "PUT", body: update, user: "clerk_bob" })).status, 404);
  const ok = await call("/api/v1/citas/c1", { method: "PUT", body: update, user: "clerk_ana" });
  assert.equal(ok.status, 200);
  assert.equal(appointments[0].description, update.descripcion);
  assert.equal(appointments[0].scheduledAt.toISOString(), `${fecha}T18:00:00.000Z`);
  assert.equal((await call("/api/v1/citas/c1", { method: "PUT", body: {}, user: "clerk_ana" })).status, 400);
  appointments[0].status = "confirmada";
  assert.equal((await call("/api/v1/citas/c1", { method: "PUT", body: update, user: "clerk_ana" })).status, 409);
});

test("DELETE /api/v1/resenas/:id solo borra reseñas propias y recalcula el promedio", async () => {
  assert.equal((await call("/api/v1/resenas/r2", { method: "DELETE", user: "clerk_ana" })).status, 404);
  assert.equal((await call("/api/v1/resenas/r1", { method: "DELETE", user: "clerk_ana" })).status, 204);
  assert.deepEqual(reviews.map((r) => r.id), ["r2"]);
  assert.deepEqual(providerUpdates[0], { where: { id: "p1" }, data: { ratingAverage: 3, reviewCount: 1 } });
});

test("GET /api/v1/notificaciones/vapid devuelve la clave pública", async () => {
  assert.deepEqual((await call("/api/v1/notificaciones/vapid")).json, { publicKey: vapid.publicKey });
  const bad = await call("/api/v1/notificaciones/suscripcion", { method: "POST", user: "clerk_ana", body: { endpoint: "http://x" } });
  assert.equal(bad.status, 400);
});

test("CORS admite EAS Hosting y localhost", () => {
  assert.ok(isAllowedOrigin("https://oficiocita.expo.app"));
  assert.ok(isAllowedOrigin("https://oficiocita--abc123.expo.app"));
  assert.ok(isAllowedOrigin("http://localhost:8081"));
  assert.ok(isAllowedOrigin(undefined));
  assert.ok(!isAllowedOrigin("https://evil.com"));
  assert.ok(!isAllowedOrigin("https://expo.app.evil.com"));
});

test("ruta desconocida responde 404 JSON", async () => {
  const r = await call("/api/v1/nada");
  assert.equal(r.status, 404);
  assert.equal(r.json.error, "Ruta no encontrada");
});
