const { test, beforeEach, after } = require("node:test");
const assert = require("node:assert/strict");
Object.assign(process.env, {
  NODE_ENV: "test",
  DATABASE_URL: "postgresql://test:test@localhost/test",
  DIRECT_URL: "postgresql://test:test@localhost/test",
  CLERK_PUBLISHABLE_KEY: "pk_test_dGVzdC5jbGVyay5hY2NvdW50cy5kZXYk",
  CLERK_SECRET_KEY: "sk_test_not_a_real_secret",
  ID_HASH_SECRET: "test-only-secret-that-is-at-least-32-characters",
  CLERK_WEBHOOK_SIGNING_SECRET:
    "whsec_" + Buffer.from("test-only-webhook-secret").toString("base64"),
});
let current, existing, upsertArgs, eventIds, deleted, changed;
const db = {
  user: {
    findUnique: async () => existing,
    upsert: async (args) => {
      upsertArgs = args;
      deleted = !!args.update.deletedAt;
      return { ...args.create, provider: null };
    },
    update: async () => {},
  },
  clerkEvent: {
    findUnique: async ({ where }) => eventIds.has(where.id),
    upsert: async ({ where }) => eventIds.add(where.id),
  },
  providerProfile: { updateMany: async () => ({ count: changed }) },
  reviewLog: { create: async () => {} },
  outbox: { create: async () => {} },
  $transaction: async (f) => f(db),
};
const dbPath = require.resolve("../src/lib/db");
require.cache[dbPath] = {
  id: dbPath,
  filename: dbPath,
  loaded: true,
  exports: { db },
};
const clerkPath = require.resolve("@clerk/express");
require.cache[clerkPath] = {
  id: clerkPath,
  filename: clerkPath,
  loaded: true,
  exports: {
    getAuth: (req) => req.auth ?? {},
    clerkClient: { users: { getUser: async () => current } },
  },
};
const { initialRole, syncUser } = require("../src/modules/me/sync.service");
const {
  requireUser,
  requireRole,
  requireAdminMfa,
  requireVerifiedProvider,
} = require("../src/middleware/auth");
const {
  providerDraft,
  providerSubmit,
} = require("../src/modules/providers/providers.schema");
const {
  setProviderStatus,
} = require("../src/modules/providers/status.service");
beforeEach(() => {
  current = {
    firstName: "Prueba",
    lastName: "Local",
    primaryEmailAddressId: "primary",
    emailAddresses: [
      {
        id: "primary",
        emailAddress: "test@example.invalid",
        verification: { status: "verified" },
      },
    ],
    unsafeMetadata: {},
  };
  existing = null;
  upsertArgs = null;
  eventIds = new Set();
  deleted = false;
  changed = 1;
});
test("public registration never grants admin", () => {
  for (const value of ["admin", null, {}, "ADMIN", undefined])
    assert.equal(initialRole(value), "cliente");
  assert.equal(initialRole("prestador"), "prestador");
});
test("sync requires verified primary email", async () => {
  current.emailAddresses[0].verification.status = "unverified";
  await assert.rejects(
    () => syncUser("user_test"),
    (e) => e.status === 403,
  );
  assert.equal(upsertArgs, null);
});
test("sync creates requested provider but never updates authority", async () => {
  current.unsafeMetadata.requestedRole = "prestador";
  await syncUser("user_test");
  assert.equal(upsertArgs.create.role, "prestador");
  assert.deepEqual(upsertArgs.create.provider, { create: {} });
  assert.equal(upsertArgs.update.role, undefined);
  assert.equal(upsertArgs.update.deletedAt, undefined);
});
test("late updates do not revive deleted profiles", async () => {
  existing = { id: "deleted", deletedAt: new Date() };
  assert.equal(await syncUser("user_test"), existing);
  assert.equal(upsertArgs, null);
});
test("unauthenticated and deleted accounts are denied", async () => {
  await assert.rejects(
    () => requireUser({ auth: {} }, {}, () => {}),
    (e) => e.status === 401,
  );
  existing = { deletedAt: new Date() };
  await assert.rejects(
    () => requireUser({ auth: { userId: "user_test" } }, {}, () => {}),
    (e) => e.status === 403,
  );
});
test("DB role wins over forged session metadata", () => {
  const req = {
    dbUser: { role: "cliente" },
    auth: { sessionClaims: { metadata: { role: "admin" } } },
  };
  assert.throws(
    () => requireRole("admin")(req, {}, () => {}),
    (e) => e.status === 403,
  );
});
test("provider service access requires verified status", () => {
  assert.throws(
    () =>
      requireVerifiedProvider(
        { dbUser: { role: "prestador", provider: { status: "en_revision" } } },
        {},
        () => {},
      ),
    (e) => e.status === 403,
  );
  let passed = false;
  requireVerifiedProvider(
    { dbUser: { role: "prestador", provider: { status: "verificado" } } },
    {},
    () => (passed = true),
  );
  assert.ok(passed);
});
test("admin MFA rejects absent, stale and malformed factors", () => {
  for (const fva of [
    undefined,
    [],
    [0, -1],
    [0, 16],
    [0, null],
    [0, "0"],
    [0, NaN],
  ])
    assert.throws(
      () => requireAdminMfa({ auth: { sessionClaims: { fva } } }, {}, () => {}),
      (e) => e.status === 403,
    );
  let passed = false;
  requireAdminMfa(
    { auth: { sessionClaims: { fva: [0, 0] } } },
    {},
    () => (passed = true),
  );
  assert.ok(passed);
});
test("draft cannot change role, status or phone verification", () => {
  assert.deepEqual(
    providerDraft.parse({
      role: "admin",
      status: "verificado",
      phoneVerifiedAt: new Date(),
    }),
    {},
  );
  assert.equal(providerSubmit.safeParse({}).success, false);
});
test("availability rejects backwards hours and invalid days", () => {
  assert.equal(
    providerDraft.safeParse({
      availability: { lunes: [{ from: "18:00", to: "09:00" }] },
    }).success,
    false,
  );
  assert.equal(
    providerDraft.safeParse({
      availability: { invalid: [{ from: "09:00", to: "18:00" }] },
    }).success,
    false,
  );
  assert.equal(
    providerDraft.safeParse({
      availability: { lunes: [{ from: "09:00", to: "18:00" }] },
    }).success,
    true,
  );
});
test("status changes reject stale concurrent requests", async () => {
  changed = 0;
  await assert.rejects(
    () =>
      setProviderStatus({
        providerId: "test",
        clerkId: "user_test",
        status: "verificado",
        action: "aprobado",
      }),
    (e) => e.status === 409,
  );
});

const express = require("express");
const { Webhook } = require("svix");
const { clerkWebhookRouter } = require("../src/modules/webhooks/clerk.routes");
const app = express();
app.use("/hook", express.raw({ type: "application/json" }), clerkWebhookRouter);
const server = app.listen(0, "127.0.0.1");
after(() => new Promise((resolve) => server.close(resolve)));
test("webhooks reject forged signatures and deduplicate valid deletion", async () => {
  await new Promise((resolve) =>
    server.listening ? resolve() : server.once("listening", resolve),
  );
  const url = "http://127.0.0.1:" + server.address().port + "/hook";
  const payload = JSON.stringify({
    type: "user.deleted",
    data: { id: "user_test" },
  });
  const id = "msg_test";
  const timestamp = new Date();
  assert.equal(
    (
      await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: payload,
      })
    ).status,
    400,
  );
  const signature = new Webhook(process.env.CLERK_WEBHOOK_SIGNING_SECRET).sign(
    id,
    timestamp,
    payload,
  );
  const headers = {
    "Content-Type": "application/json",
    "svix-id": id,
    "svix-timestamp": String(Math.floor(timestamp.getTime() / 1000)),
    "svix-signature": signature,
  };
  assert.equal(
    (await fetch(url, { method: "POST", headers, body: payload })).status,
    200,
  );
  assert.ok(deleted);
  assert.equal(upsertArgs.update.email, null);
  upsertArgs = null;
  assert.equal(
    (await fetch(url, { method: "POST", headers, body: payload })).status,
    200,
  );
  assert.equal(upsertArgs, null);
});
